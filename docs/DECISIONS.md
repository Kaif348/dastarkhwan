# Decisions log

Choices made where the brief was ambiguous or the existing code differed from
it. Each entry: **decision**, then **why**.

| # | Slice | Decision | Why |
|---|-------|----------|-----|
| D1 | all | The dataset has **100,000 orders**, not "~50k" as the brief says. | S2 was built and committed with 100k (seed 42). More rows make the index before/after timings clearer. Change with `python data/generate_data.py --orders 50000` if needed. |
| D2 | A | The concurrency demo already existed (commit `de3bebb`) and matches spec A. It was only re-run, with output saved to `docs/concurrency_demo_output.txt`. | Avoid rebuilding working code. Its PASS rule is stricter than the brief's (it also checks DB state). |
| D3 | B | `server/.env` did not exist, so it was generated from `db/local.cnf` by a script and a random `JWT_SECRET` was added. No value was printed. | The brief says credentials live there. Generating the file keeps both files in sync without exposing the password. |
