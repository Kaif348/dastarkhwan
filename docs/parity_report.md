# Parity report: MySQL and PostgreSQL

**Result: same behaviour.** Every test case of the MySQL version exists in the PostgreSQL version and has the same
outcome. The differences are listed below with their reason.

**How it was compared.** The PostgreSQL tests ran on 2026-12-12 against a local PostgreSQL 17.12. The MySQL side is the
**saved output** of its last test run (2026-11-27), in `docs/*.txt`. The MySQL tests were not run again, because that
project is frozen. Both databases come from the same generator with the same seed (42).

## 1. Test cases

| Test | MySQL | PostgreSQL | Cases only in PostgreSQL |
|---|---|---|---|
| place_order | 20/20 | 22/22 | promo code in lower case; cart line without `item_id` |
| Triggers, order states | 51/51 | 53/53 | history-load bypass on and off |
| Roles | 16/16 | 17/17 | a customer may not assign riders |
| Concurrency, different orders (`SKIP LOCKED`) | PASS | PASS | |
| Concurrency, same order twice | PASS | PASS | |
| Geography | PASS | PASS | output identical |
| API, all endpoints | 110/110 | 118/118 | upper/lower case, wrong types, model in the database |
| End-to-end order | 32/32 | 32/32 | |

No MySQL test case was dropped. Six API cases have a new title, e.g. "(SIGNAL)" became "(RAISE)".
Outputs: [docs/pg/](pg/) and `docs/*_output.txt`.

## 2. Data

| | MySQL | PostgreSQL |
|---|---|---|
| Orders generated | 100,000 | 100,000 |
| Order lines | 277,463 | 277,463 |
| Average subtotal / order total | Rs 2,600 / Rs 2,660 | Rs 2,600 / Rs 2,660 |
| Cancelled | 5.81% | 5.81% |
| Average delivery time | 33.5 min | 33.5 min |
| "People also ordered" rules | 5,879 | 5,879 |

The realism checks and the 12 demo queries give the same rows; only the number format differs. In the saved MySQL
output there is one more order (Rs 1,466), left behind by its end-to-end test.

## 3. Sample API answers

Same request, same status code, same message in both versions:

| Request | Status | Answer |
|---|---|---|
| `POST /api/auth/login`, wrong password | 401 | Wrong email or password |
| `GET /api/me` without login | 401 | Login required |
| `POST /api/auth/register`, e-mail in use | 409 | Email is already registered |
| `GET /api/restaurants?cuisine=Fast%20Food` | 200 | 53 restaurants, first: Hussain's Slice House |
| `GET /api/restaurants/22` | 200 | Iqbal's Tandoor, 13 dishes, open |
| `GET /api/recommendations?items=269` | 200 | 2 suggestions, first: Raita |
| `POST /api/promos/validate`, WELCOME10 | 200 | discount Rs 200 |
| `POST /api/orders` as owner | 403 | Forbidden: requires role customer |
| Accept an order (`assign_rider`) | 200 | accepted, Rider 1 assigned |
| Status accepted to ready | 400 | Illegal status change: accepted -> ready |
| Cancel a card order | 200 | cancelled, payment refunded |
| Review a cancelled order | 400 | Only delivered orders can be reviewed |
| Review an order twice | 409 | This order has already been reviewed |
| Delete a dish that was ordered before | 409 | Item appears in past orders; mark it unavailable instead |
| `GET /api/admin/top-items?limit=3` | 200 | Plain Naan, Garlic Naan, Fries |
| Promo with 150 percent | 400 | Invalid value: Check constraint 'chk_promotions_percent' is violated. |

Of the 103 compared API checks with the same title, 90 have an identical answer text. The others differ only in things that must
differ (ids, dates, number of orders so far, which restaurants are open right now) and in the model values below. Full
response bodies were not saved for MySQL. That the fields are the same is shown by the web app, which reads the same
fields in all 14 checked pages.

## 4. Differences

| What | MySQL | PostgreSQL | Why |
|---|---|---|---|
| Delivery estimate, same order | 42 min | 44 min | Linear model in SQL instead of gradient boosting in Python. |
| Error of the model on the dashboard | 4.42 min | 4.98 min | Same reason. The plain formula: 7.14 min. |
| Wrong type, too long text or unknown reference in a request | partly 500 | 400 | Clearer for the caller. |
| Cart line without `item_id` | 500 | 400 "Every item needs an item_id" | Same. |
| Error code inside the database | `1265`, `3819`, `1142` | `22P02`, `23514`, `42501` | Other database. The API hides these codes. |

## 5. Not compared
- Speed. Both run on the same computer, but no benchmark was made for PostgreSQL.
- The PostgreSQL version on Neon and Vercel: see [DEPLOY_NEON_VERCEL.md](DEPLOY_NEON_VERCEL.md), step 7.
