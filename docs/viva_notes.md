# Viva Notes

Each slice: **what** was built, **why**, **how** (step by step), and one likely
examiner question with an answer.

---

## S0 — Project skeleton and secrets handling

**What:** The folder layout (`db/`, `data/`, `server/`, `client/`, `ml/`,
`docs/`), a `.gitignore`, `server/.env.example`, `db/local.cnf`, a README stub,
and a git repository.

**Why:** Each part of the project has its own folder, so SQL, data generation,
server and ML code stay apart. Passwords must never reach git history: once a
secret is committed, it stays in history even if the file is deleted later.

**How:**
1. Created the folders. Empty ones hold a `.gitkeep` because git does not track empty folders.
2. Wrote `.gitignore` *before* the first commit, so `server/.env`, `db/local.cnf`,
   `node_modules/`, `__pycache__/` and `ml/models/*.joblib` can never be added by accident.
3. Wrote `server/.env.example`, a committed template with placeholder values.
   Anyone cloning the repo copies it to `.env` and fills in real values.
4. Wrote `db/local.cnf`, a MySQL option file read with
   `mysql --defaults-extra-file=db/local.cnf`. The password stays off the command
   line, where it would show up in shell history and the process list.
5. Ran `git init` and checked with `git check-ignore -v` that `local.cnf` is ignored
   and `.env.example` is not.

**Examiner Q:** *Why not just put the password in the connection command, e.g. `mysql -pSecret`?*
**A:** A password typed on the command line ends up in shell history and can be
seen by other users through the process list (MySQL itself warns about this). An
option file that git ignores keeps the password in one local file. Scripts and
the server read it from there, and the repo only holds a placeholder template.
