# Headless-browser render check of the built client.
# Needs: API running (cd server && npm start) and the build served
#        (cd client && npm run build && npm run preview). Then:
#        python client/tests/render_check.py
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

def render(to, auth=None, cart=None):
    q = {"to": to}
    if auth: q.update(token=auth["token"], user=json.dumps(auth["user"]))
    if cart: q["cart"] = json.dumps(cart)
    url = BASE + "/_seed.html?" + urllib.parse.urlencode(q)
    prof = tempfile.mkdtemp()
    out = subprocess.run([CHROME, "--headless=new", "--disable-gpu", f"--user-data-dir={prof}",
                          "--virtual-time-budget=6000", "--dump-dom", url],
                         capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace").stdout
    body = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", out, flags=re.S)
    text = html.unescape(re.sub(r"<[^>]+>", " ", body))
    return re.sub(r"\s+", " ", text).strip()

cust, owner, rider, admin = (login(f"{r}@demo.test") for r in ("customer", "owner", "rider", "admin"))
rid = owner["user"]["restaurant_id"]
menu = get(f"/api/restaurants/{rid}")["menu"]
m = [x for x in menu if x["is_available"]][:2]
cart = {"restaurant": {"restaurant_id": rid, "name": "x", "min_order": 0},
        "lines": [{"item_id": i["item_id"], "name": i["name"], "price": i["price"], "qty": 1} for i in m]}
last_order = get("/api/orders/mine", cust["token"])[0]["order_id"]

pages = [
    ("guest  /restaurants", "/restaurants", None, None, ["Restaurants", "Open"]),
    ("guest  /login", "/login", None, None, ["Log in", "Demo logins"]),
    ("guest  /owner -> login redirect", "/owner", None, None, ["Log in"]),
    ("cust   /restaurants/:id (cart+ETA)", f"/restaurants/{rid}", cust, cart, ["Your cart", "Delivery ~", "Subtotal", "Rs "]),
    ("cust   /checkout", "/checkout", cust, cart, ["Checkout", "Deliver to", "Home: House", "Place order", "Rs 50 + Rs 15 per km", "JazzCash"]),
    # stale token (expired / old secret): must land on login with a message, not an empty "Deliver to" list
    ("cust   /checkout, stale token -> login", "/checkout", {"token": "stale.token.value", "user": cust["user"]}, cart,
     ["Log in", "Your session has expired"]),
    ("cust   /orders", "/orders", cust, None, ["My orders", "Delivered", "Rs "]),
    ("cust   /orders/:id (tracking)", f"/orders/{last_order}", cust, None, ["Order #", "Picked up", "Your review", "Rs "]),
    ("cust   /owner -> own home", "/owner", cust, None, ["Restaurants"]),
    ("owner  /owner", "/owner", owner, None, ["Incoming orders"]),
    ("owner  /owner/menu", "/owner/menu", owner, None, ["Menu", "Add item", "Price (Rs)"]),
    ("rider  /rider", "/rider", rider, None, ["My jobs", "Recent"]),
    ("admin  /admin", "/admin", admin, None, ["Admin dashboard", "Revenue (delivered)", "Orders by hour", "Rs "]),
    ("admin  /admin/promos", "/admin/promos", admin, None, ["Promotions", "WELCOME10", "FEAST300", "Rs "]),
]
ok_all = True
for name, to, auth, c, expect in pages:
    t = render(to, auth, c)
    missing = [e for e in expect if e not in t]
    ok = not missing and len(t) > 30
    ok_all &= ok
    print(f"{'PASS' if ok else 'FAIL'}  {name:<38} {('missing ' + str(missing)) if missing else ''}")
    print(f"      text: {t[:230]}")
os.remove(os.path.join(DIST, "_seed.html"))
sys.exit(0 if ok_all else 1)
