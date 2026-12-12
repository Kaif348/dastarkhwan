// Downloads the food photos listed in scripts/photos.json, makes small WebP files
// and writes docs/CREDITS.md, client/public/photo-credits.html (linked in the app's
// footer) and client/src/photoAlts.js (names + alt texts).
//   node scripts/fetch_photos.js            (skips photos that already exist)
//   node scripts/fetch_photos.js --force    (downloads everything again)
// All photos come from Wikimedia Commons under CC0, public domain or CC BY.
// The images are committed, so this only has to run again when the list changes.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const IMG = path.join(ROOT, 'client', 'public', 'img');
const MAX_BYTES = 150 * 1024;
const UA = { 'User-Agent': 'food-photo-fetch/1.0 (one-off script, low volume)' };
const photos = JSON.parse(fs.readFileSync(path.join(__dirname, 'photos.json'), 'utf8'));
const force = process.argv.includes('--force');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Commons serves ready-made 1280 px versions; smaller originals are used as they are.
function sourceUrl(p) {
  if (p.width <= 1280) return p.url;
  const file = p.url.split('/').pop();
  return `${p.url.replace('/commons/', '/commons/thumb/')}/1280px-${file}`;
}

// Lower the quality step by step until the file is below the limit.
async function save(input, width, height, out) {
  for (let quality = 78; quality >= 30; quality -= 8) {
    const buf = await sharp(input).rotate().resize(width, height, { fit: 'cover' }).webp({ quality }).toBuffer();
    if (buf.length <= MAX_BYTES) { fs.writeFileSync(out, buf); return buf.length; }
  }
  throw new Error('still above 150 KB');
}

async function main() {
  for (const d of ['thumb', 'card']) fs.mkdirSync(path.join(IMG, d), { recursive: true });
  let failed = 0;
  for (const p of photos) {
    const thumb = path.join(IMG, 'thumb', `${p.name}.webp`);
    const cover = path.join(IMG, `${p.name}.webp`);
    if (!force && fs.existsSync(thumb) && (!p.cover || fs.existsSync(cover))) continue;
    try {
      const res = await fetch(sourceUrl(p), { headers: UA, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const input = Buffer.from(await res.arrayBuffer());
      const t = await save(input, 224, 224, thumb);
      const c = p.cover ? await save(input, 1200, 675, cover) : 0;                          // restaurant page
      if (p.cover) await save(input, 640, 360, path.join(IMG, 'card', `${p.name}.webp`));   // restaurant cards
      console.log(`${p.name.padEnd(20)} thumb ${Math.round(t / 1024)} KB${c ? `, cover ${Math.round(c / 1024)} KB` : ''}`);
    } catch (e) {
      failed += 1;
      console.log(`${p.name.padEnd(20)} FAILED: ${e.message}`);
    }
    await sleep(700);
  }

  const cell = (s) => String(s).replace(/\|/g, '\\|');
  const rows = photos.map((p) => `| ${p.name}.webp | [${cell(p.title.replace(/^File:/, ''))}](${p.page}) | ${cell(p.author)} | [${p.license}](${p.licenseUrl}) |`);
  fs.writeFileSync(path.join(ROOT, 'docs', 'CREDITS.md'), [
    '# Photo credits', '',
    'All food photos in this app come from [Wikimedia Commons](https://commons.wikimedia.org) under a free licence',
    '(CC0, public domain or CC BY). They were cropped, resized and converted to WebP; nothing else was changed.',
    'The files are in `client/public/img/` (covers, with a smaller copy in `card/`) and `client/public/img/thumb/` (menu thumbnails).',
    'This list is written by `scripts/fetch_photos.js` from `scripts/photos.json`.', '',
    '| File | Original | Photographer | Licence |', '|---|---|---|---|', ...rows, '',
  ].join('\n'));

  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  fs.writeFileSync(path.join(ROOT, 'client', 'public', 'photo-credits.html'), [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Photo credits · Dastarkhwan</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:40px auto;padding:0 16px;color:#2A2420;background:#FBF6EE}a{color:#963511}li{margin:6px 0}</style></head><body>',
    '<h1>Photo credits</h1><p>All food photos come from Wikimedia Commons. They were cropped, resized and converted to WebP.</p><ul>',
    ...photos.map((p) => `<li><a href="${esc(p.page)}">${esc(p.title.replace(/^File:/, ''))}</a>, ${esc(p.author)}, <a href="${esc(p.licenseUrl)}">${esc(p.license)}</a></li>`),
    '</ul><p><a href="/">Back to Dastarkhwan</a></p></body></html>', '',
  ].join('\n'));

  const lines = photos.map((p) => `  '${p.name}': ${JSON.stringify(p.alt)},`);
  fs.writeFileSync(path.join(ROOT, 'client', 'src', 'photoAlts.js'),
    ['// Written by scripts/fetch_photos.js. Alt text of every photo in public/img.', 'export const PHOTO_ALT = {', ...lines, '};', ''].join('\n'));
  console.log(`${photos.length - failed}/${photos.length} photos ready`);
  process.exit(failed ? 1 : 0);
}
main();
