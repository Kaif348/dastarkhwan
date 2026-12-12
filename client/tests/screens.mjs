// Desktop screenshots at 1440 px width and 2x device scale, through Chrome's own
// remote-control protocol (no extra npm package needed).
//   node client/tests/screens.mjs <list.json>
// list.json: [{ "path": "/restaurants", "login": "customer", "cart": {...}, "height": 900,
//               "selector": "main", "scroll": 0, "wait": 2500, "out": "file.png", "width": 1440, "scale": 2 }]
// Needs the API on :3000 and `npm run preview` on :4173.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:4173';
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9300 + Math.floor(Math.random() * 500);
const shots = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(role) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${role}@demo.test`, password: 'Demo@123' }) });
  return r.json();
}

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'shots-'))}`, 'about:blank'], { stdio: 'ignore' });
try {
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { await sleep(200); }
  }
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const problems = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description?.slice(0, 200));
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) problems.push(`${m.params.response.status} ${m.params.response.url}`);
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const run = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');

  for (const s of shots) {
    const width = s.width || 1440;
    await send('Emulation.setDeviceMetricsOverride', { width, height: s.height || 900, deviceScaleFactor: s.scale || 2, mobile: width < 600 });
    await send('Page.navigate', { url: `${BASE}/favicon.svg` });       // same site, so localStorage can be filled
    await sleep(400);
    const user = s.login ? await login(s.login) : null;
    await run(`localStorage.clear();${user ? `localStorage.setItem('token', ${JSON.stringify(user.token)});localStorage.setItem('user', ${JSON.stringify(JSON.stringify(user.user))});` : ''}${s.cart ? `localStorage.setItem('cart', ${JSON.stringify(JSON.stringify(s.cart))});` : ''}`);
    await send('Page.navigate', { url: BASE + s.path });
    await sleep(s.wait || 2500);
    if (s.scroll) { await run(`window.scrollTo(0, ${s.scroll})`); await sleep(900); }
    await run('document.fonts.ready.then(() => true)');
    const broken = await run("[...document.images].filter((i) => i.complete && !i.naturalWidth).map((i) => i.src).join(', ')");
    if (broken) problems.push(`broken image: ${broken}`);
    const overflow = await run('document.documentElement.scrollWidth > window.innerWidth + 1');
    if (overflow) problems.push(`${s.path}: page is wider than the window`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(s.out, Buffer.from(shot.data, 'base64'));
    console.log(`${s.out}${problems.length ? `  PROBLEMS: ${problems.splice(0).join(' | ')}` : '  ok'}`);
  }
  ws.close();
} finally {
  chrome.kill();
}
