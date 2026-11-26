// Tiny test helpers shared by api_smoke.js and e2e_flow.js.
// The app is started in-process on a random free port, so no server has to be
// running and nothing is left behind when the test ends.
const app = require('../src/app');
const { pool, query } = require('../src/db');

const results = [];
let base = null;
let server = null;

async function start() {
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
}

async function stop() {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
}

// Call the API and record PASS/FAIL against the expected HTTP status.
async function call(label, method, path, { token, body, expect = 200, note } = {}) {
  const resp = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await resp.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const pass = resp.status === expect;
  const detail = typeof note === 'function' ? safe(() => note(data)) : (data?.error ?? '');
  record(pass, `${String(resp.status).padEnd(3)} ${method.padEnd(6)} ${path}`, label, detail);
  return { status: resp.status, data };
}

// Record a plain assertion.
function check(label, cond, detail = '') {
  record(Boolean(cond), 'check', label, detail);
}

function record(pass, what, label, detail) {
  results.push(pass);
  const line = `${pass ? 'PASS' : 'FAIL'}  ${what.padEnd(52)} ${label}${detail ? `  -> ${detail}` : ''}`;
  console.log(line);
}

function safe(fn) { try { return fn(); } catch { return ''; } }

function summary() {
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed, ${results.length - passed} failed`);
  return passed === results.length;
}

module.exports = { start, stop, call, check, summary, query };
