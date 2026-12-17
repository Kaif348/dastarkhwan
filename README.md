# Dastarkhwan: PostgreSQL version

The branch behind the live demo: the Dastarkhwan food delivery app on PostgreSQL 17, hosted on Neon and Vercel.

**Full documentation (both versions): https://github.com/Kaif348/dastarkhwan#readme**

## Live demo

**https://dastarkhwan-theta.vercel.app**

The login page has one-click buttons for all four roles. The password is always `Demo@123`.

| Role | E-mail |
|---|---|
| Customer | `customer@demo.test` |
| Restaurant owner | `owner@demo.test` |
| Rider | `rider@demo.test` |
| Admin | `admin@demo.test` |

**Video:**

https://github.com/user-attachments/assets/13881f3f-6350-47ab-8ef2-3a6e20159594

## How to run this version locally

You need Node 20 or newer and Python 3.12 or newer. PostgreSQL does not have to be installed; commands are for Windows.

```
git clone -b postgres https://github.com/Kaif348/dastarkhwan.git dastarkhwan-pg
cd dastarkhwan-pg
npm install
npm run pg:install
python -m venv .venv
.venv\Scripts\python -m pip install -r ml/requirements.txt

npm run pg:start        # local PostgreSQL on port 5433; creates server/.env
npm run db:reset        # tables, data, models (about 1 minute)
npm start               # API on http://localhost:3000
npm run dev             # in a second terminal: the app on http://localhost:5173
```

`npm test` runs all tests, and `npm run pg:stop` stops the database.

To put your own copy online for free: [Deploy to Neon and Vercel](docs/DEPLOY_NEON_VERCEL.md).

## Folders

| Folder | Contents |
|---|---|
| [db/postgres/](db/postgres/) | the database and its tests |
| [db/mysql/](db/mysql/) | the original MySQL files, for comparison |
| [server/](server/), [api/](api/) | Express API and its entry point for Vercel |
| [client/](client/) | React app |
| [data/](data/), [ml/](ml/) | data generator, models |
| [scripts/](scripts/), [dev/](dev/) | setup, checks, local PostgreSQL |
| [docs/](docs/) | documentation; files without `_pg` in their name were written for the MySQL version |

## Credits

Food photos: Wikimedia Commons, CC0 and CC BY. [Every photo with its author](docs/CREDITS.md).
