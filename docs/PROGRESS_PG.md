# Progress: PostgreSQL version

## When you wake up

All eight parts are done and committed on branch `postgres`. Nothing was pushed, no account was used, and the MySQL
version was not touched. **Still to do: put it online** (steps below). Nothing has run on Neon or Vercel yet.

### Next steps
Details for each step: [DEPLOY_NEON_VERCEL.md](DEPLOY_NEON_VERCEL.md).

1. Neon: create a project (Postgres 17, Singapore). Copy the **direct** and the **pooled** connection string.
2. `server/.env`: put the **direct** string in `DATABASE_URL` (keep the local line with a `#` in front).
3. `npm run db:reset`, then `npm run db:verify`. It must end with `DATABASE CHECK: PASS`.
4. Switch `server/.env` back to the local line.
5. `git push -u origin postgres`
6. Vercel: import the repository. Variables: `DATABASE_URL` (the **pooled** string) and a new `JWT_SECRET`.
   The first build uses `main` and fails; that is expected.
7. Vercel: Settings → Environments → Production → Branch Tracking → `postgres`. Deploy that branch.
8. Set `CORS_ORIGIN` to the site's address and redeploy.
9. `node scripts/verify_deploy.js https://YOUR-APP.vercel.app --order`. It must end with `DEPLOYMENT CHECK: PASS`.
10. Put the address into `README.md`, commit, push. For the `main` README: [README_MAIN_VERSIONS_SNIPPET.md](README_MAIN_VERSIONS_SNIPPET.md).

To look at it locally first: `npm run pg:start`, `npm start`, and `npm run dev` in a second terminal.

### Test results (2026-12-12, local PostgreSQL 17.12, freshly built database)

| Test | Result | Output |
|---|---|---|
| `place_order` | 22/22 | [place_order_test_output.txt](pg/place_order_test_output.txt) |
| Triggers and order states | 53/53 | [triggers_test_output.txt](pg/triggers_test_output.txt) |
| Roles | 17/17 | [roles_test_output.txt](pg/roles_test_output.txt) |
| Concurrency: different orders, same order | 2/2 | [concurrency_demo_output.txt](pg/concurrency_demo_output.txt) |
| API, all endpoints | 118/118 | [api_smoke_output.txt](pg/api_smoke_output.txt) |
| End-to-end order | 32/32 | [e2e_output.txt](pg/e2e_output.txt) |
| Pages in Chrome | 14/14 | [ui_render_check.txt](pg/ui_render_check.txt) |
| Geography, database check, client build | PASS | [test_summary.txt](pg/test_summary.txt) |
| Deployment check, run against the **local** site | 32/32 | [verify_deploy_local_output.txt](pg/verify_deploy_local_output.txt) |

### What was reduced or changed
- **Data: nothing reduced.** 100,000 orders, about 150 MB. Neon's free plan allows 1 GB.
- **Delivery times** come from a linear model inside the database: 4.98 min average error. Gradient boosting (4.42 min)
  needs a Python server and is now optional.
- **Duplicates still answer 409**, not 400 as the brief says, because the brief also asks for identical answers (decision P19).
- **Photos:** 83 from Wikimedia Commons (CC0 and CC BY), each one checked by eye. A few show a similar dish, not the exact one.
- **Muted text** was shown too dark because of a change in MUI 9; fixed.
- All decisions: [DECISIONS_PG.md](DECISIONS_PG.md).

### Known issues
1. **Not verified: the Vercel entry point.** I tried to run `api/index.js` locally as Vercel would, and to list the files Vercel would
   bundle. The permission system refused that command, so it was not run. The Express app behind it is fully tested.
   Step 9 is the real test.
2. **Not verified: the optional FastAPI service** (same refused command). The model file was trained and saved, but the service was not
   started, and neither was the switch from it to the SQL model.
3. **Not verified: Neon.** The local database has the same limits (no superuser, UTC clock), but loading over the internet was not tried.
4. The MySQL tests were not run again; the [parity report](parity_report.md) uses their saved output.
5. The generated orders end on 24 Nov 2026. Later orders appear as separate, very low days at the end of the admin charts.
6. `npm run db:reset` rewrites `docs/ml_results_pg.md` and `ml/models/eta_model.joblib`, so git shows them as changed. The numbers stay the same.

## Parts

| Part | Status |
|---|---|
| 0 Local PostgreSQL | done |
| 1 Database port | done |
| 2 Data | done |
| 3 ML | done |
| 4 Backend | done, see known issue 1 |
| 5 Photos and design | done |
| 6 Tests and parity report | done |
| 7 Screenshots and documents | done |
| 8 Deployment guide and checks | done |
