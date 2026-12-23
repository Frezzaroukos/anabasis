#!/usr/bin/env python3
"""Οι κορυφογραμμές της εφαρμογής, από πραγματικά υψόμετρα.

Για κάθε βουνό στεκόμαστε σε ένα υπαρκτό σημείο, κοιτάμε προς την κορυφή και κρατάμε
πόσο ψηλά φτάνει το έδαφος σε κάθε κατεύθυνση, χωριστά ανά ζώνη απόστασης. Έτσι κάθε
στρώμα είναι μια αληθινή ράχη. Δεδομένα: Terrain Tiles (Mapzen, AWS Open Data).

    python3 scripts/skylines.py        # γράφει το src/features/ascent/shapes.json

Θέλει numpy και Pillow. Τα πλακίδια μένουν στο $TMPDIR/skyline-tiles.
"""
import json
import math
import os
import sys
import tempfile
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "..", "src", "features", "ascent", "shapes.json")
CACHE = os.path.join(tempfile.gettempdir(), "skyline-tiles")
URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{}/{}/{}.png"
EARTH = 6_371_000.0
SAMPLES = 400
W, H = 1000, 500

# θέση ματιού, κορυφή, άνοιγμα σε μοίρες, zoom, ζώνες απόστασης σε μέτρα (κοντά → μακριά),
# στροφή σε μοίρες, ύψος ματιού από το έδαφος
VIEWS = {
    # από την Πνύκα
    "lycabettus": ((37.9717, 23.7195), (37.9819, 23.7431), 34, 14, (900, 1500, 1900, 3200, 20000), -2, 2),
    # από την παραλία της Νάπολης
    "vesuvius": ((40.8280, 14.2480), (40.8214, 14.4262), 46, 12, (300, 6000, 10500, 22000, 60000), -3, 2),
    # από τη Φορτέτζα του Ρεθύμνου
    "psiloritis": ((35.3720, 24.4750), (35.2263, 24.7706), 30, 11, (500, 9000, 16000, 26000, 60000), -3, 2),
    # από την Παραλία Κατερίνης
    "olympus": ((40.2650, 22.6000), (40.0853, 22.3586), 56, 11, (500, 14000, 21000, 25500, 60000), -3, 2),
    # από τη Σαλάνς
    "montblanc": ((45.9360, 6.6300), (45.8326, 6.8652), 50, 11, (500, 7000, 12500, 18500, 50000), -3, 2),
    # από το Αμποσέλι
    "kilimanjaro": ((-2.6500, 37.2500), (-3.0674, 37.3556), 64, 11, (500, 14000, 28000, 41000, 90000), -5, 2),
    # από το Σέρο Μπονέτε
    "aconcagua": ((-32.6900, -70.0750), (-32.6532, -70.0109), 90, 12, (300, 2600, 4800, 9000, 40000), -6, 30),
    # από το Γκόκιο Ρι
    "everest": ((27.9617, 86.6833), (27.9881, 86.9250), 46, 11, (300, 6000, 12000, 21500, 50000), 0, 2),
}


def tile(z, x, y):
    path = os.path.join(CACHE, f"{z}_{x}_{y}.png")
    if not os.path.exists(path):
        with urllib.request.urlopen(URL.format(z, x, y), timeout=30) as response:
            data = response.read()
        with open(path, "wb") as file:
            file.write(data)
    rgb = np.asarray(Image.open(path).convert("RGB"), dtype=np.float64)
    return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768


def pixel(lat, lon, z):
    size = 2**z * 256
    s = np.sin(np.radians(lat))
    return (lon + 180) / 360 * size, (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * size


def elevation(lat, lon, z):
    """Υψόμετρο σε κάθε σημείο, με διγραμμική παρεμβολή."""
    x, y = pixel(lat, lon, z)
    x0, x1, y0, y1 = (int(v // 256) for v in (x.min(), x.max(), y.min(), y.max()))
    jobs = [(z, i, j) for j in range(y0, y1 + 1) for i in range(x0, x1 + 1)]
    with ThreadPoolExecutor(12) as pool:
        tiles = list(pool.map(lambda job: tile(*job), jobs))
    columns = x1 - x0 + 1
    grid = np.vstack([np.hstack(tiles[r * columns : (r + 1) * columns]) for r in range(y1 - y0 + 1)])
    x = np.clip(x - x0 * 256 - 0.5, 0, grid.shape[1] - 2)
    y = np.clip(y - y0 * 256 - 0.5, 0, grid.shape[0] - 2)
    i, j = x.astype(int), y.astype(int)
    u, v = x - i, y - j
    top = grid[j, i] * (1 - u) + grid[j, i + 1] * u
    bottom = grid[j + 1, i] * (1 - u) + grid[j + 1, i + 1] * u
    return top * (1 - v) + bottom * v


def horizon(eye, top, fov, z, bands, turn, up):
    """Γωνία του ορίζοντα ανά κατεύθυνση, μία γραμμή για κάθε ζώνη απόστασης."""
    la, lo, lb, lp = map(math.radians, (*eye, *top))
    toward = math.atan2(
        math.sin(lp - lo) * math.cos(lb),
        math.cos(la) * math.sin(lb) - math.sin(la) * math.cos(lb) * math.cos(lp - lo),
    )
    azimuth = toward + np.radians(np.linspace(-fov / 2, fov / 2, SAMPLES) + turn)
    distance = np.geomspace(max(150, bands[0]), bands[-1], 1100)
    a, d = np.meshgrid(azimuth, distance)
    q = d / EARTH
    lat = np.arcsin(math.sin(la) * np.cos(q) + math.cos(la) * np.sin(q) * np.cos(a))
    lon = lo + np.arctan2(np.sin(a) * np.sin(q) * math.cos(la), np.cos(q) - math.sin(la) * np.sin(lat))
    points = np.append(np.degrees(lat), eye[0]), np.append(np.degrees(lon), eye[1])
    height = elevation(*points, z)
    ground, height = height[-1], height[:-1].reshape(a.shape)
    # Καμπυλότητα της Γης, με τη συνηθισμένη διόρθωση για τη διάθλαση.
    angle = np.degrees(np.arctan2(height - ground - up - d**2 / (2 * EARTH) * 0.87, d))
    return [
        angle[(distance >= near) & (distance < far)].max(axis=0)
        for near, far in zip(bands, bands[1:])
    ]


def simplify(points, tolerance):
    """Douglas–Peucker."""
    if len(points) < 3:
        return points
    a, b = np.array(points[0]), np.array(points[-1])
    middle, line = np.array(points[1:-1]), b - a
    away = np.abs(line[0] * (middle[:, 1] - a[1]) - line[1] * (middle[:, 0] - a[0]))
    away /= max(np.hypot(*line), 1e-9)
    i = int(away.argmax())
    if away[i] < tolerance:
        return [points[0], points[-1]]
    return simplify(points[: i + 2], tolerance)[:-1] + simplify(points[i + 1 :], tolerance)


def shape(name, layers):
    """Στρώματα από μακριά προς κοντά σε καμβά 1000×500, και η διαδρομή προς την κορυφή."""
    skyline = np.max(layers, axis=0)
    summit, peak = int(skyline.argmax()), float(skyline.max())
    floor = np.percentile(layers[2], 3) if name == "aconcagua" else np.percentile(layers[0], 20)
    if name != "aconcagua":
        floor = min(0.0, max(float(floor), -0.6 * peak))
    floor -= 0.06 * (peak - floor)
    xs = np.linspace(0, W, SAMPLES)
    heights = [np.clip((layer - floor) / (peak - floor), -0.02, 1) for layer in layers]
    paths = []
    for height in reversed(heights):
        line = simplify([(float(x), float(H - y * H)) for x, y in zip(xs, height)], 1.1)
        paths.append(f"M0 {H}L" + "L".join(f"{x:.0f} {y:.0f}" for x, y in line) + f"L{W} {H}Z")

    # route[i] = πού πάνω στη ράχη είναι το i/40 του ύψους. Ακολουθεί την κορυφογραμμή
    # και χαμηλά, όπου εκείνη έχει βγει από το κάδρο, μια ήπια ανηφόρα.
    ridge = np.maximum.accumulate(np.max(heights, axis=0)[: summit + 1])
    route = []
    for i in range(41):
        t = i / 40
        reached = np.nonzero(ridge >= min(t, ridge[-1]) - 1e-9)[0][0]
        on_ridge, slope = xs[reached], 40 + (xs[summit] - 40) * t**0.85
        x = max(on_ridge + 10 * (1 - t), 0.62 * on_ridge + 0.38 * slope) if on_ridge > 0 else 0.8 * slope
        route.append(min(x, xs[summit]))
    return {"layers": paths, "route": [round(float(x)) for x in np.maximum.accumulate(route)]}


def main():
    os.makedirs(CACHE, exist_ok=True)
    shapes = {name: shape(name, horizon(*view)) for name, view in VIEWS.items()}
    with open(OUT, "w") as file:
        json.dump(shapes, file, separators=(",", ":"))
        file.write("\n")
    print(f"{os.path.normpath(OUT)}: {os.path.getsize(OUT)} bytes", file=sys.stderr)


if __name__ == "__main__":
    main()
