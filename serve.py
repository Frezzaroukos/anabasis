#!/usr/bin/env python3
"""Στατικός server του Anabasis, πίσω από το Cloudflare Tunnel (:8120).

Διαφέρει από έναν σκέτο http.server σε τρία:
  - στη ρίζα δίνει το landing, στη γλώσσα του browser· μόνο αυτό μπαίνει στις μηχανές αναζήτησης·
  - κάθε διαδρομή της εφαρμογής (/calendar, /skills/<id>) δίνει το index.html·
  - ένα παλιό αρχείο του /assets/ βρίσκεται ακόμα μετά από νέα έκδοση, για όποιον
    έχει την προηγούμενη ανοιχτή στη μέση μιας προπόνησης.
"""

from __future__ import annotations

import gzip
import io
import os
import sys
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent / "dist"
PORT = int(os.environ.get("ANABASIS_PORT", "8120"))
# Στον νοικιασμένο server τον ακούει μόνο το tunnel· στο σπίτι και τα κινητά του δικτύου.
BIND = os.environ.get("ANABASIS_BIND", "0.0.0.0")

# Αυτά αλλάζουν με κάθε έκδοση χωρίς να αλλάζει το όνομά τους.
ALWAYS_FRESH = {".html", ".webmanifest"}
WORKERS = {"sw.js", "registerSW.js"}

# Content-Type ρητά: το mimetypes δεν ξέρει .webmanifest, κι ένα λάθος σπάει το PWA.
COMPRESSIBLE = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".txt": "text/plain; charset=utf-8",
    ".xml": "application/xml",
}

SECURITY_HEADERS = {
    "Content-Security-Policy": "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
    "style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; object-src 'none'; "
    "base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Frame-Options": "DENY",
}


def preferred_language(accept: str) -> str:
    """Ελληνικά μόνο όταν ο browser τα βάζει πριν από τα αγγλικά."""
    weight = {"en": 0.0, "el": 0.0}
    for part in accept.split(","):
        tag, _, quality = part.partition(";q=")
        language = tag.strip()[:2].lower()
        if language in weight:
            try:
                weight[language] = max(weight[language], float(quality or 1))
            except ValueError:
                continue
    return "el" if weight["el"] > weight["en"] else "en"


class Handler(SimpleHTTPRequestHandler):
    # Σύνδεση που δεν στέλνει τίποτα δεν κρατά thread για πάντα.
    timeout = 30
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **COMPRESSIBLE}

    def send_head(self):  # type: ignore[override]
        self.cache_control = "no-cache"
        path = urlsplit(self.path).path
        if path == "/landing.html":
            self.send_response(HTTPStatus.MOVED_PERMANENTLY)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None

        file = self.find(path)
        if file is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        # Από το ίδιο το αρχείο και όχι από τη διεύθυνση: το «/assets/%2e%2e/logo.svg» δεν έχει
        # hash στο όνομα και δεν πρέπει να μείνει για πάντα στο Cloudflare.
        if file.parent.name == "assets":
            self.cache_control = "public, max-age=31536000, immutable"
        elif file.suffix not in ALWAYS_FRESH and file.name not in WORKERS:
            self.cache_control = "public, max-age=3600"
        return self.send_file(file, by_language=path == "/")

    def find(self, path: str) -> Path | None:
        root = Path(self.directory)
        if path == "/":
            language = preferred_language(self.headers.get("Accept-Language", ""))
            # Έκδοση πριν από το landing των δύο γλωσσών (μετά από rollback) έχει μόνο app.
            landing = root / language / "index.html"
            return landing if landing.is_file() else self.app(root)
        file = Path(self.translate_path(path))
        if file.is_dir():
            file /= "index.html"
        if file.is_file():
            return file
        if path.startswith("/assets/"):
            return self.in_older_release(root, file)
        # Όνομα με κατάληξη είναι αρχείο που λείπει· τα υπόλοιπα είναι διαδρομές.
        return None if file.suffix else self.app(root)

    @staticmethod
    def app(root: Path) -> Path | None:
        index = root / "index.html"
        return index if index.is_file() else None

    @staticmethod
    def in_older_release(root: Path, file: Path) -> Path | None:
        """Τα ονόματα έχουν hash του περιεχομένου, άρα το παλιό αρχείο είναι το ίδιο."""
        name = file.relative_to(root)
        releases = root.parent / "releases"
        candidates = (release / name for release in releases.glob("*") if release.is_dir())
        return next((c for c in candidates if c.is_file()), None)

    def send_file(self, file: Path, by_language: bool) -> io.BytesIO | None:
        try:
            body = file.read_bytes()
            modified = file.stat().st_mtime
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        # Στην παραγωγή συμπιέζει και το Cloudflare· έτσι φεύγει ελαφρύτερο και από εδώ.
        compress = file.suffix in COMPRESSIBLE and "gzip" in self.headers.get("Accept-Encoding", "")
        if compress:
            body = gzip.compress(body, 6)
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", self.guess_type(str(file)))
        if compress:
            self.send_header("Content-Encoding", "gzip")
        # Η γλώσσα δηλώνεται ΜΟΝΟ στη ρίζα: με αυτήν παντού, ο service worker δεν βρίσκει
        # κανένα από τα αποθηκευμένα αρχεία του και η εφαρμογή δεν ανοίγει χωρίς δίκτυο.
        vary = "Accept-Encoding, Accept-Language" if by_language else "Accept-Encoding"
        self.send_header("Vary", vary)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Last-Modified", self.date_time_string(int(modified)))
        # Η εφαρμογή δεν έχει τι να δείξει σε αναζήτηση, και ένας σύνδεσμος πρόσκλησης ή ένα
        # προφίλ δεν θέλει να βρεθεί εκεί.
        if file == self.app(Path(self.directory)):
            self.send_header("X-Robots-Tag", "noindex")
        self.end_headers()
        return io.BytesIO(body)

    def end_headers(self) -> None:
        for name, value in SECURITY_HEADERS.items():
            self.send_header(name, value)
        self.send_header("Cache-Control", getattr(self, "cache_control", "no-cache"))
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        # Κρατά το journal καθαρό — μόνο σφάλματα.
        if len(args) > 1 and str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


class Server(ThreadingHTTPServer):
    # Το προεπιλεγμένο 5 απορρίπτει συνδέσεις μόλις ανοίξουν πολλοί μαζί τη σελίδα.
    request_queue_size = 128


def main() -> int:
    if not ROOT.is_dir():
        print(f"dist/ λείπει ({ROOT}) — τρέξε: npm run build", file=sys.stderr)
        return 1
    with Server((BIND, PORT), partial(Handler, directory=str(ROOT))) as srv:
        print(f"Anabasis → http://localhost:{PORT}  (dist: {ROOT})", flush=True)
        srv.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
