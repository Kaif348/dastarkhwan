# Deploy to Neon and Vercel (free)

About 30 minutes. You need a [Neon](https://neon.com) and a [Vercel](https://vercel.com) account
(both can log in with GitHub; no credit card for the free plans).

**Not tested yet:** everything below was prepared and tested against a local PostgreSQL 17 that is set up
like Neon (no superuser, UTC clock). The steps on the Neon and Vercel websites could not be tried
without your accounts, so a button may have a slightly different name.

Run all commands in `C:\Users\kaifu\Projects\dastarkhwan-pg`. Commands are the same in PowerShell and Git Bash.

## 1. Create the database on Neon
1. Neon console → **New project**.
2. Name `dastarkhwan`, Postgres version **17**, region **AWS Asia Pacific (Singapore)**. Vercel is set to
   Singapore too (`sin1` in `vercel.json`); the two must be close together.
3. Open the project → **Connect**. Copy **two** connection strings:

| | "Connection pooling" | Host contains | Used for |
|---|---|---|---|
| **Direct** | off | `ep-xxx.…` | loading the data from your computer (step 2) |
| **Pooled** | on | `ep-xxx-pooler.…` | the API on Vercel (step 5) |

Treat both like passwords: never paste them into a file that is committed. `server/.env` is git-ignored.

## 2. Load the database
1. Open `server/.env`. Put `#` in front of the local `DATABASE_URL` line and add the **direct** string below it:
   ```
   # DATABASE_URL=postgresql://fooddb_app:...@127.0.0.1:5433/food_delivery
   DATABASE_URL=postgresql://...the direct Neon string...
   ```
2. Run:
   ```
   npm run db:reset
   ```
   This **deletes this project's tables** in that database, then creates everything and loads 100,000 orders.
   Locally it takes about 1 minute; over the internet expect several minutes.
   The first lines print the host. Check that it is the Neon one.

The database is about 150 MB. Neon's free plan allows 1 GB per project. For a smaller one:
`npm run db:reset -- --orders 30000`.

## 3. Check the database
```
npm run db:verify
```
It must end with `DATABASE CHECK: PASS`. It checks the row counts, all functions, triggers, views and roles,
and places a test order that is rolled back.

Afterwards switch `server/.env` back to the local line, so local tests never touch Neon.

## 4. Push the branch
Vercel reads the code from GitHub, so this comes before the import:
```
git push -u origin postgres
```

## 5. Create the Vercel project
1. Vercel → **Add New… → Project** → import the `dastarkhwan` repository.
2. Settings on that page:
   - **Root Directory:** leave it as it is (the top folder, *not* `client`).
   - **Framework Preset, Build and Output Settings:** leave them. `vercel.json` has the right values.
3. **Environment Variables:**

| Name | Value |
|---|---|
| `DATABASE_URL` | the **pooled** Neon string (host with `-pooler`) |
| `JWT_SECRET` | a new random text, from: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `CORS_ORIGIN` | leave it out for now, see step 6 |

4. **Deploy.** Vercel builds the branch `main` first. That is the MySQL version, so this first build **fails
   or shows an error page. That is expected.**
5. Project **Settings → Environments → Production → Branch Tracking**: change `main` to `postgres` and save.
6. **Deployments → ⋯ → Create Deployment**, choose `postgres`. If that button is missing, start one with a push:
   ```
   git commit --allow-empty -m "Start deployment"
   git push
   ```
   From now on every push to `postgres` deploys by itself.

## 6. Set the address
1. Copy the address of the site, e.g. `https://dastarkhwan.vercel.app`.
2. **Settings → Environment Variables**: add `CORS_ORIGIN` with that address (no `/` at the end).
3. **Deployments → ⋯ → Redeploy**, because new variables only count for new deployments.

The site itself works without `CORS_ORIGIN` (page and API have the same address). It stops *other*
websites from calling the API from a browser.

## 7. Check the live site
```
node scripts/verify_deploy.js https://YOUR-APP.vercel.app
node scripts/verify_deploy.js https://YOUR-APP.vercel.app --order
```
Both must end with `DEPLOYMENT CHECK: PASS`. The second one also takes one real order from "placed" to "delivered".

Then click through it yourself (password for all logins: `Demo@123`):
- [ ] **Customer** (`customer@demo.test`): open Iqbal's Tandoor, add two dishes, see "Delivery ~… min (ML model…)" and "People also ordered", place the order
- [ ] **Owner** (`owner@demo.test`, in a private window): Accept → a rider name appears → Preparing → Ready
- [ ] **Rider** (`rider@demo.test`): Picked up → Delivered
- [ ] **Customer:** the tracking page follows every step; write a review
- [ ] **Admin** (`admin@demo.test`): numbers and all charts load

Last: put the address into `README.md` at "Live demo", commit and push.

## If something goes wrong

| What you see | Cause and fix |
|---|---|
| The first page takes a few seconds | Normal. Neon's free database sleeps after 5 minutes without use and wakes up on the next request. |
| `DATABASE_URL is not set` in the Vercel log | The variable is missing for **Production**. Add it, then redeploy. |
| Every API call fails, the pages load | Vercel → project → **Logs**. `password authentication failed`: copy the string again. `relation "…" does not exist`: step 2 ran against another database. |
| Login works, the next click logs you out | `JWT_SECRET` was changed. Log in again. |
| `db:setup` says something "already exists" | It never deletes anything. Use `npm run db:reset`, which does. |
| `db:reset` stops halfway (connection lost) | Run it again; it starts from zero. |
| Page not found on the live site | It still shows the `main` branch: see step 5.5. |

Use a "Role" from the Neon console only for yourself: such roles can read every table. For a login with few
rights, use SQL: `CREATE ROLE x LOGIN PASSWORD '…'; GRANT owner_role TO x;` (see `db/postgres/roles.sql`).

## Optional: FastAPI service
Not needed. The API predicts delivery times with the SQL function `predict_eta()` (4.98 min average error).
The FastAPI service runs the better gradient-boosting model (4.42 min).

1. [Render](https://render.com) → **New → Blueprint** → choose the repository, branch `postgres`. It reads `render.yaml`.
2. When it is live, open `https://YOUR-SERVICE.onrender.com/health`. It must show `"ok": true`.
3. Vercel → Environment Variables: `ETA_SERVICE_URL` = `https://YOUR-SERVICE.onrender.com` → redeploy.

A free Render service sleeps after 15 minutes without traffic and needs about a minute to start. While it
sleeps, the API uses the SQL model, so nothing breaks. To switch it off, delete `ETA_SERVICE_URL` and redeploy.
