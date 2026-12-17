# Headless-browser render check of the built client.
# Needs: API running (cd server && npm start) and the build served
#        (cd client && npm run build && npm run preview). Then:
#        python client/tests/render_check.py [--screenshots] [--live-order ID]
#   --screenshots    also saves a 1440x1000 PNG of every page to docs/screenshots/
#                    (+ a 390x844 phone PNG of the customer pages, *_mobile.png)
#   --live-order ID  adds the customer tracking page of an order that is still in progress
# Logs in through the API, plants the token in localStorage via a throwaway
# page in client/dist (git-ignored), then dumps each page's final DOM text.
import json, re, subprocess, sys, tempfile, urllib.request, urllib.parse, os, html
sys.stdout.reconfigure(encoding="utf-8")

BASE = "http://localhost:4173"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dist")

seed = """<!doctype html><script>
const p = new URLSearchParams(location.search);
localStorage.clear();
if (p.get('token')) { localStorage.setItem('token', p.get('token')); localStorage.setItem('user', p.get('user')); }
if (p.get('cart')) localStorage.setItem('cart', p.get('cart'));
location.replace(p.get('to'));
</script>"""
open(os.path.join(DIST, "_seed.html"), "w").write(seed)

def login(email):
    req = urllib.request.Request(BASE + "/api/auth/login", data=json.dumps({"email": email, "password": "Demo@123"}).encode(),
                                 headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req))

def get(path, token=None):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {token}"} if token else {})
    return json.load(urllib.request.urlopen(req))

SHOTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "docs", "screenshots")
WANT_SHOTS = "--screenshots" in sys.argv


def render(to, auth=None, cart=None, shot=None, mobile=False, realtime=False):
    """Returns (visible text, DOM title, glued-label problems). Optionally saves a PNG."""
    q = {"to": to}
    if auth: q.update(token=auth["token"], user=json.dumps(auth["user"]))
    if cart: q["cart"] = json.dumps(cart)
    url = BASE + "/_seed.html?" + urllib.parse.urlencode(q)
    flags = ["--headless=new", "--disable-gpu", "--virtual-time-budget=6000", "--hide-scrollbars"]
    if realtime:   # see page_dom.mjs
        cmd = ["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "page_dom.mjs"), url]
        if shot: cmd.append(os.path.join(SHOTS, shot))
        shot = None
    else:
        cmd = [CHROME, *flags, f"--user-data-dir={tempfile.mkdtemp()}", "--dump-dom", url]
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace").stdout
    if shot:
        os.makedirs(SHOTS, exist_ok=True)
        subprocess.run([CHROME, *flags, f"--user-data-dir={tempfile.mkdtemp()}", "--window-size=1440,1000",
                        f"--screenshot={os.path.join(SHOTS, shot)}", url], capture_output=True, timeout=60)
        if mobile:   # real phone viewport via device emulation (see mobile_shot.mjs)
            subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "mobile_shot.mjs"),
                            url, os.path.join(SHOTS, shot.replace('.png', '_mobile.png'))], capture_output=True, timeout=90)
    title = html.unescape((re.findall(r"<title>(.*?)</title>", out, flags=re.S) or [""])[0])
    body = re.sub(r"<(script|style|title)[^>]*>.*?</\1>", " ", out, flags=re.S)
    text = html.unescape(re.sub(r"<[^>]+>", " ", body))
    # The text as copy/paste or a screen reader gets it: tags vanish WITHOUT a space,
    # except table cells. A label glued to a price ("SubtotalRs 1,760") shows up here.
    glued = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<(td|th|text|tspan)\b"," <\\1", body)))
    problems = sorted(set(re.findall(r"\S{0,20}[A-Za-z)]Rs \d[\d,]*", glued)))
    return re.sub(r"\s+", " ", text).strip(), title, problems

cust, owner, rider, admin = (login(f"{r}@demo.test") for r in ("customer", "owner", "rider", "admin"))
rid = owner["user"]["restaurant_id"]
rest = get(f"/api/restaurants/{rid}")
avail = [x for x in rest["menu"] if x["is_available"]]
# a realistic cart: two mains (one x2) and a side
m = [x for x in avail if x["category"] == "main"][:2] + [x for x in avail if x["category"] == "side"][:1]
cart = {"restaurant": {"restaurant_id": rid, "name": rest["name"], "min_order": rest["min_order"]},
        "lines": [{"item_id": i["item_id"], "name": i["name"], "price": i["price"], "qty": 2 if k == 0 else 1} for k, i in enumerate(m)]}
live = sys.argv[sys.argv.index("--live-order") + 1] if "--live-order" in sys.argv else None
MOBILE = {"guest  /restaurants", "cust   /restaurants/:id (cart+ETA)", "cust   /checkout", "cust   /orders/:id (live)", "rider  /rider", "guest  /login"}
last_order = [o for o in get("/api/orders/mine", cust["token"]) if o["status"] == "delivered"][0]["order_id"]

pages = [
    ("guest  /restaurants", "/restaurants", None, None, ["Restaurants", "Open"]),
    ("guest  /login", "/login", None, None, ["Dastarkhwan", "Food delivery, served smart", "Log in", "Demo logins"]),
    ("guest  /owner -> login redirect", "/owner", None, None, ["Log in"]),
    ("cust   /restaurants/:id (cart+ETA)", f"/restaurants/{rid}", cust, cart, ["Your cart", "Delivery ~", "Subtotal", "Rs "]),
    ("cust   /checkout", "/checkout", cust, cart, ["Checkout", "Deliver to", "Home · default", "Order summary", "Subtotal Rs ", "Place order", "Rs 50 + Rs 15 per km", "JazzCash", "Cash on delivery"]),
    # stale token (expired / old secret): must land on login with a message, not an empty "Deliver to" list
    ("cust   /checkout, stale token -> login", "/checkout", {"token": "stale.token.value", "user": cust["user"]}, cart,
     ["Log in", "Your session has expired"]),
    ("cust   /orders", "/orders", cust, None, ["My orders", "Delivered", "Rs "]),
    ("cust   /orders/:id (tracking)", f"/orders/{last_order}", cust, None, ["Order #", "Picked up", "Your review", "Subtotal Rs ", "Total Rs "]),
    *([("cust   /orders/:id (live)", f"/orders/{live}", cust, None, ["Order #", "Estimated arrival", "Your rider", "Receipt", "Total Rs "])] if live else []),
    ("cust   /owner -> own home", "/owner", cust, None, ["Restaurants"]),
    ("owner  /owner", "/owner", owner, None, ["Incoming orders"]),
    ("owner  /owner/menu", "/owner/menu", owner, None, ["Menu", "Add item", "Price (Rs)"]),
    ("rider  /rider", "/rider", rider, None, ["My jobs", "Recent"]),
    ("admin  /admin", "/admin", admin, None, ["Admin dashboard", "Revenue (delivered)", "Orders by hour", "Rs "]),
    ("admin  /admin/promos", "/admin/promos", admin, None, ["Promotions", "WELCOME10", "FEAST300", "Rs "]),
]
ok_all = True
for name, to, auth, c, expect in pages:
    shot = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") + ".png" if WANT_SHOTS else None
    t, title, glued = render(to, auth, c, shot, mobile=name in MOBILE, realtime="stale token" in name)
    missing = [e for e in expect + ["Dastarkhwan"] if e not in t]   # navbar name on every page
    if "Dastarkhwan" not in title:
        missing.append(f"tab title {title!r}")
    ok = not missing and not glued and len(t) > 30
    ok_all &= ok
    why = (f"missing {missing} " if missing else "") + (f"label glued to price {glued}" if glued else "")
    print(f"{'PASS' if ok else 'FAIL'}  {name:<38} tab: {title:<34} {why}")
    print(f"      text: {t[:230]}")
os.remove(os.path.join(DIST, "_seed.html"))
sys.exit(0 if ok_all else 1)
