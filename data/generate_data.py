#!/usr/bin/env python3
"""
Seeded synthetic data generator for the food_delivery database.

Usage:
    python -m pip install -r data/requirements.txt
    python data/generate_data.py            # 100k orders (default)
    python data/generate_data.py --orders 5000

Credentials come from db/local.cnf (git-ignored), the same file the mysql CLI uses.
Same seed -> byte-for-byte the same data on every run.

Realism rules built in (each one is checked by data/realism_checks.sql):
  R1 hour of day     : lunch (12-14h) and dinner (19-21h) peaks, quiet nights
  R2 day of week     : weekends ~40% busier than weekdays, slow upward trend
  R3 popularity      : Zipf-like restaurant popularity -> top 10 get a big share
  R4 cancellations   : ~5-6%, a bit higher at peak hours
  R5 promotions      : ~20% of orders use a valid, applicable promo code
  R6 co-purchase     : each main has a "usual" side and drink (burger + fries)
  R7 distance        : delivery time grows with distance (+ peak-hour kitchen load)
  R8 ratings         : late deliveries get lower ratings

Money: whole Pakistani rupees (PKR), e.g. Chicken Biryani ~Rs 530, delivery fee
Rs 50 + Rs 15/km. Phones: fake block 0300-00000xx. Street lines: local style per area.

Geography: 8 real areas (F-7, F-10, G-9, G-11, I-8, E-11, Blue Area, Saddar (Rawalpindi))
from data/areas.json. Restaurants, addresses and riders are placed near their area's
centre and clamped to lat 33.55-33.75, lng 72.95-73.15 (checked by data/check_areas.py).
"""
import argparse
import configparser
import json
import math
import random
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

import pymysql
import pakistani_names as pk   # data/pakistani_names.py: names, fake mobiles, street lines

SEED = 42
ROOT = Path(__file__).resolve().parent.parent
CNF_PATH = ROOT / "db" / "local.cnf"
DB_NAME = "food_delivery"

N_CUSTOMERS = 8_000
N_RESTAURANTS = 200
N_RIDERS = 350
START = datetime(2026, 5, 29)          # 180 days ending 2026-11-24 23:59
DAYS = 180
BATCH = 5_000

# Delivery areas: 7 Islamabad sectors + Saddar (Rawalpindi), with approximate real
# centres. One shared file, so the API uses exactly the same list (server/src/areas.js).
_AREA_FILE = json.loads((ROOT / "data" / "areas.json").read_text(encoding="utf-8"))
AREA_CENTRE = {a["name"]: (a["lat"], a["lng"]) for a in _AREA_FILE["areas"]}
AREAS = list(AREA_CENTRE)
BOUNDS = _AREA_FILE["bounds"]          # lat 33.55-33.75, lng 72.95-73.15
SPREAD_LAT, SPREAD_LNG = 0.006, 0.007  # 1 sigma ~ 0.65 km; a sector is ~2 km across

# menu_category is a fixed lookup table filled by schema.sql; these ids match it.
CATEGORY_ID = {"main": 1, "side": 2, "drink": 3, "dessert": 4}

# Second cuisine (restaurant_cuisine is M:N), decided by the restaurant's name
# suffix, so it is deterministic and uses no random numbers (the seed-42 data
# stays identical). Suffixes not listed serve only their primary cuisine.
EXTRA_CUISINE = {
    "Burger Co.": "Fast Food", "Smash House": "Fast Food", "Grill & Buns": "Fast Food",
    "Pizzeria": "Italian", "Pizza Kitchen": "Italian", "Slice House": "Fast Food",
    "Tandoor": "BBQ", "Shawarma Spot": "Middle Eastern", "Grill": "BBQ",
    "Bakery": "Bakery", "Noodle Bar": "Fast Food",
}

# Hour-of-day demand curve (R1).
HOUR_WEIGHTS = [0.6, 0.3, 0.15, 0.1, 0.1, 0.15, 0.4, 0.9, 1.5, 1.4, 1.3, 2.5,
                5.5, 6.0, 4.0, 2.2, 2.0, 2.8, 4.5, 7.0, 7.5, 5.5, 3.2, 1.6]
PEAK_HOURS = {12, 13, 19, 20, 21}

# Menu templates. Each main names its usual side and drink (R6).
# (name, base price in whole Pakistani rupees, usual_side, usual_drink).
# Each restaurant varies the base price by -10%..+15%, rounded to Rs 10, so e.g.
# Chicken Biryani costs Rs 480-610, a soft drink Rs 110-140, Mutton Karahi Rs 1,890-2,420.
CUISINES = {
    "Burgers": {
        "weight": 0.22, "suffixes": ["Burger Co.", "Smash House", "Grill & Buns"],
        "main": [("Classic Beef Burger", 650, "Fries", "Cola"),
                 ("Cheeseburger", 700, "Fries", "Cola"),
                 ("Crispy Chicken Burger", 600, "Fries", "Lemonade"),
                 ("Double Smash Burger", 780, "Onion Rings", "Chocolate Milkshake"),
                 ("Veggie Burger", 560, "Sweet Potato Fries", "Lemonade")],
        "side": [("Fries", 290), ("Onion Rings", 320), ("Sweet Potato Fries", 340), ("Coleslaw", 150)],
        "drink": [("Cola", 120), ("Lemonade", 180), ("Chocolate Milkshake", 450)],
        "dessert": [("Brownie", 350)],
    },
    "Pizza": {
        "weight": 0.20, "suffixes": ["Pizzeria", "Pizza Kitchen", "Slice House"],
        "main": [("Margherita Pizza", 1400, "Garlic Bread", "Cola"),
                 ("Pepperoni Pizza", 1700, "Garlic Bread", "Cola"),
                 ("BBQ Chicken Pizza", 1850, "Chicken Wings", "Cola"),
                 ("Veggie Supreme Pizza", 1550, "Garlic Bread", "Iced Tea"),
                 ("Four Cheese Pizza", 2100, "Caesar Salad", "Iced Tea")],
        "side": [("Garlic Bread", 350), ("Chicken Wings", 650), ("Caesar Salad", 550), ("Cheesy Sticks", 450)],
        "drink": [("Cola", 120), ("Iced Tea", 220)],
        "dessert": [("Chocolate Lava Cake", 450)],
    },
    "South Asian": {
        "weight": 0.22, "suffixes": ["Tandoor", "Biryani House", "Dhaba"],
        "main": [("Chicken Biryani", 530, "Raita", "Mint Lemonade"),
                 ("Mutton Karahi", 2100, "Garlic Naan", "Lassi"),
                 ("Chicken Tikka", 650, "Garlic Naan", "Mint Lemonade"),
                 ("Daal Makhani", 450, "Plain Naan", "Lassi"),
                 ("Seekh Kebab Platter", 900, "Plain Naan", "Mint Lemonade")],
        "side": [("Raita", 100), ("Garlic Naan", 80), ("Plain Naan", 40), ("Fresh Salad", 120)],
        "drink": [("Lassi", 200), ("Mint Lemonade", 220)],
        "dessert": [("Gulab Jamun", 250), ("Kheer", 280)],
    },
    "Chinese": {
        "weight": 0.12, "suffixes": ["Wok", "Dragon Kitchen", "Noodle Bar"],
        "main": [("Chicken Chow Mein", 750, "Spring Rolls", "Iced Tea"),
                 ("Kung Pao Chicken", 950, "Egg Fried Rice", "Iced Tea"),
                 ("Beef Chilli Dry", 1100, "Egg Fried Rice", "Cola"),
                 ("Sweet and Sour Chicken", 950, "Egg Fried Rice", "Cola"),
                 ("Vegetable Manchurian", 750, "Spring Rolls", "Iced Tea")],
        "side": [("Spring Rolls", 350), ("Egg Fried Rice", 450), ("Hot and Sour Soup", 400), ("Dumplings", 550)],
        "drink": [("Cola", 120), ("Iced Tea", 220)],
        "dessert": [("Mango Pudding", 350)],
    },
    "Cafe": {
        "weight": 0.12, "suffixes": ["Cafe", "Coffee House", "Bakery"],
        "main": [("Club Sandwich", 750, "Potato Wedges", "Iced Latte"),
                 ("Chicken Pesto Panini", 850, "Side Salad", "Cappuccino"),
                 ("Avocado Toast", 950, "Fruit Cup", "Cappuccino"),
                 ("Breakfast Wrap", 650, "Hash Browns", "Americano"),
                 ("Pasta Alfredo", 1200, "Garlic Bread", "Iced Latte")],
        "side": [("Potato Wedges", 350), ("Side Salad", 300), ("Fruit Cup", 300),
                 ("Hash Browns", 250), ("Garlic Bread", 350)],
        "drink": [("Cappuccino", 550), ("Iced Latte", 650), ("Americano", 450)],
        "dessert": [("Blueberry Muffin", 350), ("Cheesecake Slice", 650)],
    },
    "Grill": {
        "weight": 0.12, "suffixes": ["Grill", "Steakhouse", "Shawarma Spot"],
        "main": [("Grilled Chicken Platter", 1300, "Garlic Mayo Fries", "Cola"),
                 ("Beef Steak", 2800, "Mashed Potatoes", "Cola"),
                 ("Lamb Chops", 2600, "Grilled Vegetables", "Mint Lemonade"),
                 ("Chicken Shawarma", 450, "Garlic Mayo Fries", "Cola"),
                 ("Mixed Grill", 2900, "Grilled Vegetables", "Mint Lemonade")],
        "side": [("Garlic Mayo Fries", 350), ("Mashed Potatoes", 350),
                 ("Grilled Vegetables", 400), ("Hummus", 400)],
        "drink": [("Cola", 120), ("Mint Lemonade", 220)],
        "dessert": [("Baklava", 500)],
    },
}

CANCEL_REASONS = ["Customer changed mind", "Restaurant too busy", "Item out of stock",
                  "Rider unavailable", "Payment failed", "Wrong address entered"]
COMMENTS = {
    1: ["Food arrived cold and very late.", "Never again.", "Order took forever."],
    2: ["Late delivery, food was lukewarm.", "Not worth the wait.", "Missing sauce."],
    3: ["Okay, nothing special.", "Food fine but delivery slow.", "Average."],
    4: ["Good food, arrived on time.", "Tasty, would order again.", "Pretty good."],
    5: ["Excellent! Super fast delivery.", "Best in town.", "Hot and fresh, loved it."],
}


# --------------------------------------------------------------------------- helpers
def read_cnf(path: Path) -> dict:
    """Parse the [client] section of a MySQL option file."""
    if not path.exists():
        sys.exit(f"Missing {path}. Copy credentials into it first (see README).")
    cp = configparser.RawConfigParser(allow_no_value=True)   # Raw: no % interpolation
    cp.read(path, encoding="utf-8-sig")
    c = cp["client"]
    strip = lambda v: v.strip().strip('"').strip("'") if v else v
    return {"host": strip(c.get("host", "127.0.0.1")), "port": int(c.get("port", 3306)),
            "user": strip(c.get("user")), "password": strip(c.get("password", ""))}


def haversine_km(lat1, lng1, lat2, lng2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def is_open(opens_min: int, closes_min: int, t_min: int) -> bool:
    """Same rule as the SQL: equal = 24h, opens > closes = crosses midnight."""
    if opens_min == closes_min:
        return True
    if opens_min < closes_min:
        return opens_min <= t_min < closes_min
    return t_min >= opens_min or t_min < closes_min


def money(rupees: int) -> str:
    """All money is whole Pakistani rupees (PKR). Stored in DECIMAL(10,2) as e.g. '1250.00'."""
    return f"{rupees}.00"


def hm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}:00"


# Both formulas must give EXACTLY what place_order stores. place_order works on
# distance_km as stored (DECIMAL(6,2), i.e. whole hundredths of a km) and MySQL's
# ROUND() rounds halves up. So: use the distance in whole hundredths and integer
# arithmetic (adding half the divisor before // = round half up). Python's round()
# would round halves to even (52.5 -> 52) and disagree with MySQL (53).
def delivery_fee(km: float) -> int:                # Rs 50 + Rs 15 per km
    km_100 = round(km * 100)                       # km is already rounded to 2 decimals: 2.35 -> 235
    return (5000 + 15 * km_100 + 50) // 100


def estimated_minutes(km: float) -> int:           # 18 + 2.6 min per km
    km_100 = round(km * 100)
    return (18000 + 26 * km_100 + 500) // 1000


# --------------------------------------------------------------------------- generate
def generate(n_orders: int):
    rng = random.Random(SEED)
    # Names and street lines come from their OWN random streams (also derived from
    # seed 42). Drawing them never consumes numbers from `rng`, so changing a label
    # never changes the orders, timings, baskets or coordinates.
    people_rng = random.Random(f"{SEED}-people")
    street_rng = random.Random(f"{SEED}-streets")

    def point_in(area):
        """A random point near the area's centre (normal spread), kept inside the
        service bounding box so no point can land outside Islamabad/Rawalpindi."""
        la, ln = AREA_CENTRE[area]
        lat = min(max(la + rng.gauss(0, SPREAD_LAT), BOUNDS["lat_min"]), BOUNDS["lat_max"])
        lng = min(max(ln + rng.gauss(0, SPREAD_LNG), BOUNDS["lng_min"]), BOUNDS["lng_max"])
        return round(lat, 6), round(lng, 6)

    before_start = lambda: START - timedelta(days=rng.randint(30, 400), minutes=rng.randint(0, 1439))

    # ---- customers (users with role 'customer') + addresses
    # The generated customers have no login: password_hash stays NULL. user_id =
    # customer number, so orders.customer_id / addresses.customer_id point at it.
    customers, addresses, cust_addrs = [], [], {}
    cust_weight = []
    aid = 0
    for cid in range(1, N_CUSTOMERS + 1):
        first, last = pk.person(people_rng)
        customers.append((cid, f"{first} {last}", f"{first.lower()}.{last.lower()}{cid}@example.com",
                          pk.fake_mobile(cid), "customer", before_start()))
        cust_weight.append(rng.lognormvariate(0, 1.0))         # a few heavy users
        home = rng.choice(AREAS)
        n_addr = rng.choices([1, 2, 3], [0.6, 0.3, 0.1])[0]
        cust_addrs[cid] = []
        for k in range(n_addr):
            aid += 1
            area = home if k == 0 else rng.choice(AREAS)
            lat, lng = point_in(area)
            addresses.append((aid, cid, ["Home", "Work", "Other"][k], pk.street_line(street_rng, area),
                              area, lat, lng, k == 0))
            cust_addrs[cid].append((aid, lat, lng))
    cust_cw = cum(cust_weight)

    # ---- restaurants + menus
    restaurants, menu_items, restaurant_cuisine = [], [], []
    used_names = set()
    cuisine_ids = {name: i for i, name in enumerate(
        list(CUISINES) + sorted(set(EXTRA_CUISINE.values()) - set(CUISINES)), start=1)}
    rest_info = {}           # rid -> dict(lat, lng, opens, closes, min (Rs), menu)
    cuisine_names = list(CUISINES)
    cuisine_w = [CUISINES[c]["weight"] for c in cuisine_names]
    ranks = list(range(1, N_RESTAURANTS + 1))
    rng.shuffle(ranks)
    iid = 0
    for rid in range(1, N_RESTAURANTS + 1):
        cuisine = rng.choices(cuisine_names, cuisine_w)[0]
        tpl = CUISINES[cuisine]
        area = rng.choice(AREAS)
        lat, lng = point_in(area)
        if cuisine == "Cafe":
            opens, closes = 7 * 60, 20 * 60
        else:
            roll = rng.random()
            if rid <= 8 or roll < 0.05:
                opens, closes = 0, 0                           # 24 hours
            elif roll < 0.15:
                opens, closes = 18 * 60, 2 * 60                # crosses midnight
            elif roll < 0.30:
                opens, closes = 10 * 60, 22 * 60
            else:
                opens, closes = 11 * 60, 23 * 60
        min_rs = rng.choice([300, 400, 500, 600, 800])      # minimum order, Rs
        suffix = rng.choice(tpl['suffixes'])
        name = f"{pk.surname(people_rng)}'s {suffix}"
        while name in used_names:                 # 50 surnames: avoid two "Khan's Tandoor"
            name = f"{pk.surname(people_rng)}'s {suffix}"
        used_names.add(name)
        restaurants.append((rid, name, area,
                            lat, lng, hm(opens), hm(closes), money(min_rs),
                            True, before_start()))
        restaurant_cuisine.append((rid, cuisine_ids[cuisine], True))            # primary
        extra = EXTRA_CUISINE.get(suffix)
        if extra and extra != cuisine:
            restaurant_cuisine.append((rid, cuisine_ids[extra], False))
        menu = {"by_name": {}, "main": [], "side": [], "drink": [], "dessert": [], "mains_tpl": {}}
        for cat in ("main", "side", "drink", "dessert"):
            for entry in tpl[cat]:
                name, price = entry[0], entry[1]
                iid += 1
                rs = int(round(price * rng.uniform(0.9, 1.15) / 10) * 10)     # nearest Rs 10
                menu_items.append([iid, rid, name, CATEGORY_ID[cat], money(rs), True])
                menu["by_name"][name] = (iid, rs)
                menu[cat].append((iid, rs))
                if cat == "main":
                    menu["mains_tpl"][iid] = (entry[2], entry[3])
        rest_info[rid] = {"lat": lat, "lng": lng, "opens": opens, "closes": closes,
                          "min": min_rs, "menu": menu,
                          "pop": 1.0 / ranks[rid - 1] ** 0.85,          # R3 Zipf popularity
                          "quality": rng.gauss(0, 0.3),                 # affects ratings
                          "prep_offset": rng.gauss(0, 3)}               # some kitchens are slower
    # A few restaurants have closed down (history stays).
    R_IS_ACTIVE = 8          # position of is_active in a restaurants row (see the column list below)
    for rid in range(N_RESTAURANTS - 2, N_RESTAURANTS + 1):
        r = list(restaurants[rid - 1]); r[R_IS_ACTIVE] = False; restaurants[rid - 1] = tuple(r)

    open_by_hour = []
    for h in range(24):
        rids = [rid for rid, ri in rest_info.items() if is_open(ri["opens"], ri["closes"], h * 60 + 30)]
        open_by_hour.append((rids, cum([rest_info[r]["pop"] for r in rids])))

    # ---- riders
    riders, rider_w = [], []
    for rid in range(1, N_RIDERS + 1):
        lat, lng = point_in(rng.choice(AREAS))
        first, last = pk.person(people_rng, "m")          # riders: male names (realistic for PK)
        riders.append([rid, f"{first} {last}", pk.fake_mobile(rid),
                       rng.choices(["bike", "scooter", "car"], [0.25, 0.6, 0.15])[0],
                       "available" if rng.random() < 0.85 else "offline", lat, lng, before_start()])
        rider_w.append(rng.lognormvariate(0, 0.5))
    rider_cw = cum(rider_w)
    rider_ids = list(range(1, N_RIDERS + 1))

    # ---- promotions
    end = START + timedelta(days=DAYS)
    # All amounts in whole rupees. percent: value = %, max = cap in Rs; flat: value = Rs off.
    promos = [  # code, restaurant, type, value, max, min order, from, to, limit, active
        ["WELCOME10", None, "percent", 10, 300, 1000, START - timedelta(days=60), datetime(2027, 3, 31), None, True],
        ["SAVE200", None, "flat", 200, None, 2000, datetime(2026, 7, 1), datetime(2026, 9, 30), None, True],
        ["SUMMER15", None, "percent", 15, 400, 1500, datetime(2026, 6, 1), datetime(2026, 8, 31), 3000, True],
        ["AUTUMN20", None, "percent", 20, 500, 1800, datetime(2026, 10, 1), datetime(2026, 12, 31), 2500, True],
        ["FLASH100", None, "flat", 100, None, 800, datetime(2026, 9, 10), datetime(2026, 9, 17), 400, True],
        ["FEAST300", None, "flat", 300, None, 3500, datetime(2026, 11, 1), datetime(2027, 1, 31), 1500, True],
        ["PAUSED25", None, "percent", 25, 600, 2000, datetime(2026, 6, 1), datetime(2027, 1, 1), None, False],
    ]
    for rid in rng.sample(range(1, N_RESTAURANTS + 1), 20):
        frm = START + timedelta(days=rng.randint(0, DAYS - 30))
        promos.append([f"R{rid}DEAL", rid, "percent", 20, 500, 1500, frm,
                       frm + timedelta(days=rng.randint(20, 60)), rng.randint(60, 250), True])
    used = [0] * len(promos)

    # ---- order timestamps (R1 hours, R2 weekend + growth), sorted -> ids follow time
    day_w = []
    for d in range(DAYS):
        dow = (START + timedelta(days=d)).weekday()
        f = 1.4 if dow >= 5 else (1.15 if dow == 4 else 1.0)
        day_w.append(f * (1 + 0.25 * d / DAYS) * rng.gauss(1, 0.05))
    days = rng.choices(range(DAYS), day_w, k=n_orders)
    hours = rng.choices(range(24), HOUR_WEIGHTS, k=n_orders)
    stamps = sorted(START + timedelta(days=d, hours=h, minutes=rng.randint(0, 59), seconds=rng.randint(0, 59))
                    for d, h in zip(days, hours))

    orders, items, history, payments, reviews, redemptions = [], [], [], [], [], []
    for oid, t0 in enumerate(stamps, start=1):
        h = t0.hour
        peak = h in PEAK_HOURS
        weekend = t0.weekday() >= 5

        # customer + address (default address 75% of the time)
        cid = rng.choices(range(1, N_CUSTOMERS + 1), cum_weights=cust_cw)[0]
        alist = cust_addrs[cid]
        aid, alat, alng = alist[0] if (len(alist) == 1 or rng.random() < 0.75) else rng.choice(alist[1:])

        # restaurant: 6 candidates by popularity among those OPEN now, then prefer nearby
        open_rids, open_cw = open_by_hour[h]
        cands = rng.choices(open_rids, cum_weights=open_cw, k=6)
        dists = [haversine_km(alat, alng, rest_info[r]["lat"], rest_info[r]["lng"]) for r in cands]
        near = [(r, d) for r, d in zip(cands, dists) if d <= 10]
        if near:
            rid, km = rng.choices(near, [math.exp(-d / 3) for _, d in near])[0]
        else:
            rid, km = min(zip(cands, dists), key=lambda x: x[1])
        km = round(km, 2)              # exactly the value stored in orders.distance_km
        ri = rest_info[rid]
        menu = ri["menu"]

        # basket (R6: usual side / drink alongside each main)
        basket = {}
        def add(item, qty):
            basket[item[0]] = (basket.get(item[0], (0, item[1]))[0] + qty, item[1])
        n_mains = rng.choices([1, 2, 3], [0.65, 0.25, 0.10])[0]
        for _ in range(n_mains):
            main = rng.choice(menu["main"])
            q = rng.choices([1, 2, 3], [0.8, 0.17, 0.03])[0]
            add(main, q)
            usual_side, usual_drink = menu["mains_tpl"][main[0]]
            if rng.random() < 0.55:
                add(menu["by_name"][usual_side], q)
            elif rng.random() < 0.15:
                add(rng.choice(menu["side"]), 1)
            if rng.random() < 0.35:
                add(menu["by_name"][usual_drink] if rng.random() < 0.7 else rng.choice(menu["drink"]), q)
        if rng.random() < 0.12:
            add(rng.choice(menu["dessert"]), 1)
        subtotal = sum(q * p for q, p in basket.values())
        while subtotal < ri["min"]:                        # respect restaurant minimum
            first = next(iter(basket))
            q, p = basket[first]; basket[first] = (q + 1, p); subtotal += p

        # promo (R5)
        promo_idx, discount = None, 0
        if rng.random() < 0.22:
            ok = [i for i, p in enumerate(promos)
                  if p[9] and p[6] <= t0 < p[7] and (p[1] is None or p[1] == rid)
                  and subtotal >= p[5] and (p[8] is None or used[i] < p[8])]
            if ok:
                specific = [i for i in ok if promos[i][1] is not None]
                promo_idx = rng.choice(specific or ok)
                p = promos[promo_idx]
                discount = (min(round(subtotal * p[3] / 100), p[4]) if p[2] == "percent"
                            else min(p[3], subtotal))
                used[promo_idx] += 1
                redemptions.append((promo_idx + 1, oid, t0))      # promo_id, order_id, redeemed_at
        fee = delivery_fee(km)
        total = subtotal - discount + fee
        est = estimated_minutes(km)

        # lifecycle timings (R7)
        accept_s = rng.randint(40, 240)
        prep_start_s = accept_s + rng.randint(30, 180)
        prep_min = max(6, rng.gauss(14, 4) + ri["prep_offset"] + (6 if peak else 0) + (2 if weekend else 0))
        ready_s = max(prep_start_s + 60, int(prep_min * 60))           # food is ready
        pickup_s = max(ready_s + 30, int((prep_min + max(0, rng.gauss(3, 1.5))) * 60))  # rider collects
        travel_min = max(2, km * 3.0 * rng.gauss(1, 0.15) + rng.gauss(2, 1))
        if rng.random() < 0.05:
            travel_min += rng.expovariate(1 / 15)          # traffic / lost rider tail
        deliver_s = pickup_s + int(travel_min * 60)

        method = rng.choices(["card", "cash", "wallet"], [0.5, 0.35, 0.15])[0]
        p_cancel = 0.045 + (0.025 if peak else 0)
        status_rows = [(oid, None, "placed", t0)]
        rider = None
        if rng.random() < p_cancel:                         # R4
            stage = rng.choices(["placed", "accepted", "preparing"], [0.6, 0.3, 0.1])[0]
            if stage in ("accepted", "preparing"):
                status_rows.append((oid, "placed", "accepted", t0 + timedelta(seconds=accept_s)))
            if stage == "preparing":
                status_rows.append((oid, "accepted", "preparing", t0 + timedelta(seconds=prep_start_s)))
                if rng.random() < 0.5:
                    rider = rng.choices(rider_ids, cum_weights=rider_cw)[0]
            cancelled_at = status_rows[-1][3] + timedelta(seconds=rng.randint(30, 400))
            status_rows.append((oid, stage, "cancelled", cancelled_at))
            orders.append((oid, cid, rid, aid, rider,
                           "cancelled", money(subtotal), money(discount), money(fee), money(total),
                           round(km, 2), est, None, t0, None, cancelled_at, rng.choice(CANCEL_REASONS)))
            payments.append((oid, method, money(total), "void" if method == "cash" else "refunded",
                             None if method == "cash" else t0))
        else:
            rider = rng.choices(rider_ids, cum_weights=rider_cw)[0]
            delivered_at = t0 + timedelta(seconds=deliver_s)
            actual = deliver_s // 60                         # = TIMESTAMPDIFF(MINUTE, ...)
            status_rows += [(oid, "placed", "accepted", t0 + timedelta(seconds=accept_s)),
                            (oid, "accepted", "preparing", t0 + timedelta(seconds=prep_start_s)),
                            (oid, "preparing", "ready", t0 + timedelta(seconds=ready_s)),
                            (oid, "ready", "picked_up", t0 + timedelta(seconds=pickup_s)),
                            (oid, "picked_up", "delivered", delivered_at)]
            orders.append((oid, cid, rid, aid, rider,
                           "delivered", money(subtotal), money(discount), money(fee), money(total),
                           round(km, 2), est, actual, t0, delivered_at, None, None))
            payments.append((oid, method, money(total), "paid", delivered_at if method == "cash" else t0))

            # review (R8): lateness lowers the score; very late orders get reviewed more
            delay = actual - est
            if rng.random() < 0.35 + (0.15 if delay > 15 else 0):
                score = 4.5 - 0.08 * max(0, delay) + (0.2 if delay < -5 else 0) + ri["quality"] + rng.gauss(0, 0.7)
                rating = min(5, max(1, round(score)))
                created = delivered_at + timedelta(minutes=min(4320, rng.expovariate(1 / 90)))
                reviews.append((oid, rating, rng.choice(COMMENTS[rating]) if rng.random() < 0.5 else None, created))
        history.extend(status_rows)
        items.extend((oid, iid_, q, money(p)) for iid_, (q, p) in basket.items())

    # ~3% of menu items are currently switched off (history still references them)
    for mi in rng.sample(menu_items, len(menu_items) * 3 // 100):
        mi[5] = False

    promo_rows = [(i + 1, p[0], p[1], p[2], p[3], None if p[4] is None else money(p[4]), money(p[5]),
                   p[6], p[7], p[8], used[i], p[9]) for i, p in enumerate(promos)]
    return {
        "users": (customers, "user_id, full_name, email, phone, role, created_at"),
        "restaurants": (restaurants, "restaurant_id, name, area, lat, lng, opens_at, closes_at, "
                                     "min_order, is_active, created_at"),
        "cuisine": ([(i, n) for n, i in cuisine_ids.items()], "cuisine_id, name"),
        "restaurant_cuisine": (restaurant_cuisine, "restaurant_id, cuisine_id, is_primary"),
        "addresses": (addresses, "address_id, customer_id, label, line1, area, lat, lng, is_default"),
        "riders": (riders, "rider_id, full_name, phone, vehicle, status, lat, lng, created_at"),
        "menu_items": (menu_items, "item_id, restaurant_id, name, category_id, price, is_available"),
        "promotions": (promo_rows, "promo_id, code, restaurant_id, discount_type, discount_value, max_discount, "
                                   "min_order, valid_from, valid_to, usage_limit, times_used, is_active"),
        "orders": (orders, "order_id, customer_id, restaurant_id, address_id, rider_id, status, "
                           "subtotal, discount, delivery_fee, total, distance_km, estimated_minutes, "
                           "actual_minutes, placed_at, delivered_at, cancelled_at, cancel_reason"),
        "promo_redemption": (redemptions, "promo_id, order_id, redeemed_at"),
        "order_items": (items, "order_id, item_id, quantity, unit_price"),
        "order_status_history": (history, "order_id, old_status, new_status, changed_at"),
        "payments": (payments, "order_id, method, amount, status, paid_at"),
        "reviews": (reviews, "order_id, rating, comment, created_at"),
    }


def cum(weights):
    out, s = [], 0.0
    for w in weights:
        s += w
        out.append(s)
    return out


# --------------------------------------------------------------------------- load
# Parents before children. menu_category is NOT here: it is a fixed lookup table
# filled by schema.sql, so it is neither truncated nor reloaded.
LOAD_ORDER = ["users", "restaurants", "cuisine", "restaurant_cuisine", "addresses", "riders",
              "menu_items", "promotions", "orders", "promo_redemption", "order_items",
              "order_status_history", "payments", "reviews"]


def load(tables: dict):
    conn = pymysql.connect(**read_cnf(CNF_PATH), database=DB_NAME, charset="utf8mb4", autocommit=False)
    try:
        with conn.cursor() as cur:
            # Tell the triggers (S3) this is a historical bulk load: skip transition
            # checks and auto-history, because we insert the real history ourselves.
            cur.execute("SET @loading_history = 1")

            # Empty everything so the script is re-runnable. FK checks are off ONLY
            # for TRUNCATE (MySQL refuses to truncate a referenced table otherwise).
            cur.execute("SET FOREIGN_KEY_CHECKS = 0")
            # users here holds the generated customers; the demo logins (staff +
            # customer@demo.test) are added by server/seed_demo_users.js, and
            # item_association (ML rules) by ml/fbt.py, after a reload.
            for t in ["item_association"] + list(reversed(LOAD_ORDER)):
                cur.execute(f"TRUNCATE TABLE {t}")
            cur.execute("SET FOREIGN_KEY_CHECKS = 1")      # inserts below ARE FK-checked

            for t in LOAD_ORDER:
                rows, cols = tables[t]
                ph = ", ".join(["%s"] * len(cols.split(",")))
                sql = f"INSERT INTO {t} ({cols}) VALUES ({ph})"
                t1 = time.perf_counter()
                for i in range(0, len(rows), BATCH):
                    cur.executemany(sql, rows[i:i + BATCH])
                print(f"  loaded {t:<22} {len(rows):>8,} rows  {time.perf_counter() - t1:6.1f}s")

            # Ratings cache (normally maintained by the reviews trigger).
            cur.execute("""
                UPDATE restaurants r
                JOIN (SELECT o.restaurant_id, ROUND(AVG(v.rating), 2) AS a, COUNT(*) AS c
                        FROM reviews v JOIN orders o ON o.order_id = v.order_id
                       GROUP BY o.restaurant_id) x ON x.restaurant_id = r.restaurant_id
                   SET r.rating_avg = x.a, r.rating_count = x.c""")
            # Typical kitchen time per restaurant = average minutes from placed to ready.
            cur.execute("""
                UPDATE restaurants r
                JOIN (SELECT o.restaurant_id,
                             ROUND(AVG(TIMESTAMPDIFF(SECOND, o.placed_at, h.changed_at)) / 60) AS m
                        FROM orders o
                        JOIN order_status_history h ON h.order_id = o.order_id AND h.new_status = 'ready'
                       GROUP BY o.restaurant_id) x ON x.restaurant_id = r.restaurant_id
                   SET r.avg_prep_minutes = x.m""")
            cur.execute("SET @loading_history = NULL")
        conn.commit()

        with conn.cursor() as cur:
            print("\nRow counts:")
            for t in LOAD_ORDER:
                cur.execute(f"SELECT COUNT(*) FROM {t}")
                print(f"  {t:<22} {cur.fetchone()[0]:>8,}")
            cur.execute("ANALYZE TABLE " + ", ".join(LOAD_ORDER))   # fresh optimizer stats
            cur.fetchall()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--orders", type=int, default=100_000)
    args = ap.parse_args()
    t0 = time.perf_counter()
    print(f"Generating {args.orders:,} orders (seed={SEED}) ...")
    tables = generate(args.orders)
    print(f"  generated in {time.perf_counter() - t0:.1f}s\nLoading into {DB_NAME} ...")
    load(tables)
    print(f"\nDone in {time.perf_counter() - t0:.1f}s")


if __name__ == "__main__":
    main()
