// Runs every test against DATABASE_URL, saves each output in docs/pg/ and prints a summary.
//   npm test
// Needs a seeded database (npm run db:reset). The SQL tests roll back; the end-to-end
// test leaves one delivered order behind, like a real customer would.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'pg');
const venv = path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const PY = fs.existsSync(venv) ? venv : 'python';
const NODE = process.execPath;
const VITE = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

// [title, command, arguments, output file, pattern that shows the count, folder]
const STEPS = [
  ['Database check (npm run db:verify)', NODE, ['scripts/verify_db.js'], 'verify_db_output.txt', /DATABASE CHECK: .*/],
  ['place_order (SQL)', NODE, ['scripts/run_sql.js', 'db/postgres/tests/test_place_order.sql'], 'place_order_test_output.txt', /\| (\d+) +\| (\d+) +\| (\d+) +\|\s*\n\+[-+]+\+\s*$/],
  ['Triggers and state machine (SQL)', NODE, ['scripts/run_sql.js', 'db/postgres/tests/test_triggers.sql'], 'triggers_test_output.txt', /\| (\d+) +\| (\d+) +\| (\d+) +\|\s*\n\+[-+]+\+\s*$/],
  ['Database roles', PY, ['db/postgres/tests/test_roles.py'], 'roles_test_output.txt', /\d+\/\d+ passed/],
  ['Concurrency (two sessions)', PY, ['db/postgres/tests/concurrency_demo.py'], 'concurrency_demo_output.txt', /OVERALL: \w+/],
  ['Geography check', PY, ['data/check_areas.py'], 'check_areas_output.txt', /GEOGRAPHY CHECK: \w+/],
  ['API smoke test', NODE, ['server/tests/api_smoke.js'], 'api_smoke_output.txt', /\d+\/\d+ passed/],
  ['End-to-end order', NODE, ['server/tests/e2e_flow.js'], 'e2e_output.txt', /\d+\/\d+ passed/],
  ['Client build', NODE, [VITE, 'build'], 'client_build_output.txt', /built in .*/, 'client'],
];

const summary = [];
for (const [title, command, args, file, pattern, folder = '.'] of STEPS) {
  process.stdout.write(`${title} ... `);
  const r = spawnSync(command, args, { cwd: path.join(ROOT, folder), encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', NO_COLOR: '1' }, maxBuffer: 1 << 26 });
  const output = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.replace(/\r\n/g, '\n').replace(/\x1b\[[0-9;]*m/g, '');
  fs.writeFileSync(path.join(OUT, file), output);
  const m = output.match(pattern);
  const detail = m ? (m[3] ? `${m[1]}/${m[3]} passed` : m[0]) : 'no result line';
  const ok = r.status === 0 && Boolean(m);
  summary.push([ok ? 'PASS' : 'FAIL', title, detail, `docs/pg/${file}`]);
  console.log(`${ok ? 'PASS' : 'FAIL'} (${detail})`);
}

const widths = [0, 1, 2].map((i) => Math.max(...summary.map((r) => r[i].length)));
const text = summary.map((r) => `${r[0].padEnd(widths[0])}  ${r[1].padEnd(widths[1])}  ${r[2].padEnd(widths[2])}  ${r[3]}`).join('\n');
const bad = summary.filter((r) => r[0] === 'FAIL').length;
const verdict = bad ? `${bad} of ${summary.length} test groups FAILED` : `ALL ${summary.length} TEST GROUPS PASSED`;
fs.writeFileSync(path.join(OUT, 'test_summary.txt'), `${text}\n\n${verdict}\n`);
console.log(`\n${text}\n\n${verdict}`);
process.exit(bad ? 1 : 0);
