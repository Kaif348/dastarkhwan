# Decisions log: PostgreSQL version

Choices made while porting the project to PostgreSQL / Neon / Vercel, where the
[brief](PG_BRIEF.md) left room. The decisions behind the design itself (D1 to D36) are in
[DECISIONS.md](DECISIONS.md) and still hold.

| # | Part | Decision | Why |
|---|------|----------|-----|
| P1 | 0 | **PostgreSQL 17.12 from the npm package `embedded-postgres`**, in its own `dev/package.json`. Every release of that package is tagged `beta`; the version is pinned. | No PostgreSQL was installed. A separate folder keeps the ~100 MB of server binaries out of the install that Vercel runs. |
| P2 | 0 | `dev/pg_local.js` drives `initdb` / `pg_ctl` directly, not the package's JavaScript class. | The class ties the server to the life of the script. With `pg_ctl` it keeps running in the background until `npm run pg:stop`. |
| P3 | 0 | The local app role is **not a superuser** (only CREATEDB, CREATEROLE), and the cluster clock is UTC. | Neon gives you the same. Anything that needs more rights, or forgets Pakistan time, fails locally first. |
| P4 | 0 | One root `package.json` with npm **workspaces** (`client`, `server`) and one lock file. | One `npm install` for you and for Vercel. |
