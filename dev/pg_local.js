// Local PostgreSQL for development: no installation and no admin rights.
// The server binaries come from the npm package "embedded-postgres" (dev/package.json).
//
//   npm run pg:install     once: download the binaries into dev/node_modules
//   npm run pg:start       start on 127.0.0.1:5433 (first run: create cluster, role, database)
//   npm run pg:stop        stop it
//   npm run pg:status
//
// First start also writes DATABASE_URL and JWT_SECRET to server/.env (git-ignored) if
// they are missing. An existing DATABASE_URL (e.g. your Neon one) is never overwritten.
//
// The app role is NOT a superuser: it can only create databases and roles, like the
// owner role of a Neon project. So a script that works here also works there.
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = 5433;
const APP_ROLE = 'fooddb_app';
const DB_NAME = 'food_delivery';
const DATA = path.join(__dirname, '.pgdata');
const LOG = path.join(__dirname, 'pg_local.log');
const SUPER_PW_FILE = path.join(__dirname, '.pg_superuser');     // git-ignored
const ENV_FILE = path.join(__dirname, '..', 'server', '.env');   // git-ignored

function bin(name) {
  const scope = path.join(__dirname, 'node_modules', '@embedded-postgres');
  const platform = fs.existsSync(scope) && fs.readdirSync(scope)[0];
  if (!platform) {
    console.error('PostgreSQL binaries not found. Run first:  npm run pg:install');
    process.exit(1);
  }
  return path.join(scope, platform, 'native', 'bin', name + (process.platform === 'win32' ? '.exe' : ''));
}

// stdio 'ignore' matters for "start": the server would otherwise inherit our pipes
// and this script would never end.
const run = (name, args, stdio = 'ignore') => spawnSync(bin(name), args, { stdio, windowsHide: true }).status;
const isRunning = () => fs.existsSync(DATA) && run('pg_ctl', ['status', '-D', DATA]) === 0;
const randomPw = () => crypto.randomBytes(18).toString('hex');

function readEnv() {
  return fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
}
function addEnv(key, value, comment) {
  const text = readEnv();
  if (new RegExp(`^${key}=`, 'm').test(text)) return false;
  const sep = text && !text.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(ENV_FILE, `${text}${sep}# ${comment}\n${key}=${value}\n`);
  return true;
}

async function createRoleAndDatabase() {
  const { Client } = require('pg');
  const admin = new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres',
                             password: fs.readFileSync(SUPER_PW_FILE, 'utf8').trim() });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
  if (rowCount === 0) {
    const pw = randomPw();      // hex only, so it is safe inside the SQL text and the URL
    await admin.query(`DROP ROLE IF EXISTS ${APP_ROLE}`);
    await admin.query(`CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER CREATEDB CREATEROLE PASSWORD '${pw}'`);
    await admin.query(`CREATE DATABASE ${DB_NAME} OWNER ${APP_ROLE}`);
    const wrote = addEnv('DATABASE_URL', `postgresql://${APP_ROLE}:${pw}@127.0.0.1:${PORT}/${DB_NAME}`,
      'local PostgreSQL (dev/pg_local.js); replace with the Neon string to work on Neon');
    console.log(wrote ? 'DATABASE_URL written to server/.env'
      : 'server/.env already has a DATABASE_URL: left as it is (it does not point at this new cluster)');
  }
  addEnv('JWT_SECRET', crypto.randomBytes(48).toString('hex'), 'signs the login tokens');
  await admin.end();
}

async function start() {
  if (!fs.existsSync(DATA)) {
    console.log('First start: creating the cluster ...');
    fs.writeFileSync(SUPER_PW_FILE, randomPw());
    // C.UTF-8 ordering and UTF-8 encoding, like Neon
    const code = run('initdb', ['-D', DATA, '-U', 'postgres', '--auth=scram-sha-256', `--pwfile=${SUPER_PW_FILE}`,
      '--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8', '--locale=C'], 'inherit');
    if (code !== 0) process.exit(1);
  }
  if (!isRunning()) {
    const code = run('pg_ctl', ['start', '-w', '-D', DATA, '-l', LOG, '-o', 
      // timezone=UTC like Neon, so a query that forgets Pakistan time fails here too
      `-p ${PORT} -c listen_addresses=127.0.0.1 -c timezone=UTC`]);
    if (code !== 0) {
      console.error(`PostgreSQL did not start; see ${LOG}`);
      process.exit(1);
    }
  }
  await createRoleAndDatabase();
  console.log(`PostgreSQL is running on 127.0.0.1:${PORT}, database ${DB_NAME}`);
}

const command = process.argv[2];
if (command === 'start') {
  start().catch((err) => { console.error(err.message); process.exit(1); });
} else if (command === 'stop') {
  if (isRunning()) run('pg_ctl', ['stop', '-w', '-m', 'fast', '-D', DATA]);
  console.log('PostgreSQL is stopped');
} else if (command === 'status') {
  console.log(isRunning() ? `running on 127.0.0.1:${PORT}` : 'stopped');
} else {
  console.log('usage: node dev/pg_local.js start | stop | status');
}
