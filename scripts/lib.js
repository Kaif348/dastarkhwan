// Shared by the scripts in this folder: one connection from DATABASE_URL, running SQL
// files, and printing result tables. No psql needed.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { connectionConfig } = require('../server/src/db');

const ROOT = path.join(__dirname, '..');

async function connect() {
  const config = connectionConfig();
  const url = new URL(config.connectionString);
  const client = new Client(config);
  client.on('notice', (n) => console.log(`  ${n.severity}: ${n.message}`));
  await client.connect();
  console.log(`Database: ${url.pathname.slice(1)} on ${url.hostname}`);     // never the password
  return client;
}

// Run a whole .sql file in one round trip. Without BEGIN/COMMIT in the file PostgreSQL
// treats it as one transaction: it is applied completely or not at all.
// Returns the list of results (one per statement).
async function runFile(client, file) {
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  // "-- @include other.sql" is replaced by that file (used by the SQL tests)
  const sql = read(file).replace(/^-- @include (\S+)/gm, (_, other) => read(other));
  try {
    const results = await client.query(sql);
    return Array.isArray(results) ? results : [results];
  } catch (err) {
    const line = err.position ? sql.slice(0, Number(err.position)).split('\n').length : '?';
    err.message = `${file}:${line}: ${err.message}`;
    throw err;
  }
}

// Plain text table, like the mysql / psql command line.
function printTable(result) {
  const cols = result.fields.map((f) => f.name);
  const cell = (v) => (v === null ? 'NULL' : String(v));
  const widths = cols.map((c) => Math.max(c.length, ...result.rows.map((r) => cell(r[c]).length)));
  const line = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const row = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  console.log([line, row(cols), line, ...result.rows.map((r) => row(cols.map((c) => cell(r[c])))), line].join('\n'));
}

module.exports = { ROOT, connect, runFile, printTable };
