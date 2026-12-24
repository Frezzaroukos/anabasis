"""python3 -m unittest scripts/test_serve.py"""

import gzip
import sys
import tempfile
import threading
import unittest
from functools import partial
from http.client import HTTPConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from serve import Handler, Server, preferred_language  # noqa: E402

IMMUTABLE = "public, max-age=31536000, immutable"


class ServeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        base = Path(cls.tmp.name)
        new, old = base / "releases" / "2", base / "releases" / "1"
        files = {
            new / "index.html": "app",
            new / "en" / "index.html": "landing in english",
            new / "el" / "index.html": "landing στα ελληνικά",
            new / "sw.js": "worker",
            new / "logo.svg": "<svg/>",
            new / "assets" / "app-NEW.js": "new",
            old / "assets" / "app-OLD.js": "old",
            old / "index.html": "old app",
            base / "secret.txt": "secret",
        }
        for path, text in files.items():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        (base / "dist").symlink_to("releases/2")
        cls.dist = base / "dist"
        cls.server = Server(("127.0.0.1", 0), partial(Handler, directory=str(cls.dist)))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()

    def get(self, path, **headers):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        connection.request("GET", path, headers={k.replace("_", "-"): v for k, v in headers.items()})
        response = connection.getresponse()
        body = response.read()
        if response.getheader("Content-Encoding") == "gzip":
            body = gzip.decompress(body)
        connection.close()
        return response, body.decode()

    def test_only_the_landing_is_for_search_engines(self):
        for path in ("/", "/en/", "/el/", "/logo.svg"):
            self.assertIsNone(self.get(path)[0].getheader("X-Robots-Tag"), path)
        for path in ("/i/pXq3-_9", "/u/niki", "/calendar", "/index.html"):
            self.assertEqual(self.get(path)[0].getheader("X-Robots-Tag"), "noindex", path)

    def test_root_is_the_landing_in_the_browser_language(self):
        self.assertEqual(self.get("/")[1], "landing in english")
        self.assertEqual(self.get("/", Accept_Language="el-GR,el;q=0.9,en;q=0.8")[1], "landing στα ελληνικά")
        self.assertEqual(self.get("/el/", Accept_Language="en")[1], "landing στα ελληνικά")

    def test_only_the_root_depends_on_the_language(self):
        """Αλλιώς ο service worker δεν βρίσκει τα αρχεία του χωρίς δίκτυο."""
        self.assertIn("Accept-Language", self.get("/")[0].getheader("Vary"))
        for path in ("/index.html", "/calendar", "/sw.js", "/assets/app-NEW.js", "/logo.svg"):
            self.assertEqual(self.get(path)[0].getheader("Vary"), "Accept-Encoding", path)

    def test_app_routes_open_the_app(self):
        for path in ("/index.html", "/calendar", "/skills/sk-1?tab=x", "/login?google=done"):
            response, body = self.get(path)
            self.assertEqual((response.status, body), (200, "app"), path)
            self.assertEqual(response.getheader("Cache-Control"), "no-cache")

    def test_a_release_without_a_landing_opens_the_app(self):
        self.dist.unlink()
        self.dist.symlink_to("releases/1")
        try:
            self.assertEqual(self.get("/")[1], "old app")
        finally:
            self.dist.unlink()
            self.dist.symlink_to("releases/2")

    def test_only_hashed_files_are_cached_for_good(self):
        self.assertEqual(self.get("/assets/app-NEW.js")[0].getheader("Cache-Control"), IMMUTABLE)
        self.assertEqual(self.get("/sw.js")[0].getheader("Cache-Control"), "no-cache")
        for path in ("/logo.svg", "/assets/%2e%2e/logo.svg"):
            self.assertEqual(self.get(path)[0].getheader("Cache-Control"), "public, max-age=3600", path)

    def test_an_open_tab_still_finds_the_files_of_the_previous_release(self):
        response, body = self.get("/assets/app-OLD.js")
        self.assertEqual((response.status, body), (200, "old"))
        self.assertEqual(response.getheader("Cache-Control"), IMMUTABLE)

    def test_missing_files_are_404_and_never_cached(self):
        for path in ("/assets/gone.js", "/nope.png", "/assets/", "/assets/../../secret.txt", "/%2e%2e/secret.txt"):
            response, body = self.get(path)
            self.assertEqual(response.status, 404, path)
            self.assertEqual(response.getheader("Cache-Control"), "no-cache", path)
            self.assertNotIn("secret", body)

    def test_old_landing_address_moves_to_the_root(self):
        response, _ = self.get("/landing.html")
        self.assertEqual((response.status, response.getheader("Location")), (301, "/"))

    def test_security_headers_are_on_every_answer(self):
        for path in ("/", "/assets/gone.js", "/landing.html"):
            self.assertEqual(self.get(path)[0].getheader("X-Frame-Options"), "DENY")

    def test_language_order(self):
        for accept, language in (
            ("", "en"),
            ("el", "el"),
            ("en-US,en;q=0.9,el;q=0.8", "en"),
            ("de,el;q=0.7,en;q=0.3", "el"),
            ("el;q=oops,en", "en"),
        ):
            self.assertEqual(preferred_language(accept), language, accept)


if __name__ == "__main__":
    unittest.main()
