#!/usr/bin/env python3
"""
Geography check: every restaurant, address and rider must be
  1. inside the service box (lat 33.55-33.75, lng 72.95-73.15), and
  2. near its area's centre (within MAX_KM). Riders have no area column, so a rider
     is measured against the NEAREST area centre.
Also checks that restaurants and addresses use only the 8 names in data/areas.json.

    python data/check_areas.py        # exit code 0 = all PASS
"""
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ml"))
from db_util import connect  # noqa: E402  (reads db/local.cnf, never prints it)

MAX_KM = 3.5   # points are spread with sigma ~0.65 km, so 3.5 km is > 5 sigma

cfg = json.loads((ROOT / "data" / "areas.json").read_text(encoding="utf-8"))
B = cfg["bounds"]
CENTRE = {a["name"]: (a["lat"], a["lng"]) for a in cfg["areas"]}


def km(lat1, lng1, lat2, lng2):
    """Haversine distance, the same formula as fn_distance_km in procedures.sql."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def inside(lat, lng):
    return B["lat_min"] <= lat <= B["lat_max"] and B["lng_min"] <= lng <= B["lng_max"]


def main():
    with connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT area, lat, lng FROM restaurants")
        rest = [(a, float(la), float(ln)) for a, la, ln in cur.fetchall()]
        cur.execute("SELECT area, lat, lng FROM addresses")
        addr = [(a, float(la), float(ln)) for a, la, ln in cur.fetchall()]
        cur.execute("SELECT lat, lng FROM riders")
        riders = [(float(la), float(ln)) for la, ln in cur.fetchall()]

    ok = True
    print(f"{'table':<12}{'area':<22}{'rows':>7}{'avg km':>8}{'max km':>8}  centre")
    for table, rows in (("restaurants", rest), ("addresses", addr)):
        unknown = sorted({a for a, _, _ in rows if a not in CENTRE})
        if unknown:
            ok = False
            print(f"FAIL {table}: unknown area names {unknown}")
        for name, (clat, clng) in CENTRE.items():
            d = [km(la, ln, clat, clng) for a, la, ln in rows if a == name]
            if not d:
                ok = False
                print(f"FAIL {table}: no rows in {name}")
                continue
            print(f"{table:<12}{name:<22}{len(d):>7}{sum(d) / len(d):>8.2f}{max(d):>8.2f}  {clat:.4f}, {clng:.4f}")
            ok &= max(d) <= MAX_KM
        out = sum(not inside(la, ln) for _, la, ln in rows)
        ok &= out == 0
        print(f"{table:<12}{'outside the box':<22}{out:>7}")

    nearest = [min(km(la, ln, c[0], c[1]) for c in CENTRE.values()) for la, ln in riders]
    r_out = sum(not inside(la, ln) for la, ln in riders)
    print(f"{'riders':<12}{'(nearest centre)':<22}{len(riders):>7}{sum(nearest) / len(nearest):>8.2f}{max(nearest):>8.2f}")
    print(f"{'riders':<12}{'outside the box':<22}{r_out:>7}")
    ok &= r_out == 0 and max(nearest) <= MAX_KM

    print(f"\nGEOGRAPHY CHECK: {'PASS' if ok else 'FAIL'} (all points inside the box, all within {MAX_KM} km of their centre)")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
