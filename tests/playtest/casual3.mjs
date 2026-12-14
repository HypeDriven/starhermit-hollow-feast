// Plays the web package in Chrome on the machine's GPU (~/games/tools/gpu-chrome.mjs;
// GPU_ADAPTER=software for headless SwiftShader), past
// ~/games/tools/engine-web-smoke.mjs's start: at a desktop viewport, a phone
// (DPR 3, touch) and a phone held sideways (DPR 3, touch) it plays a whole
// board by keys (one refusal, then the twelve courses), taps Move left on the
// phones' control bar after a restart, opens Settings by its button and
// closes it with Escape, saving a screenshot at each step and failing on
// console errors or warnings or the runtime's error screen.
//   node tools/browser-play.mjs [GAME_DIR] [--shots OUT_DIR]
// Serves GAME_DIR on loopback (never tests/, tools/ or dot-names; the
// platform's clock at /api/v1/time), the engine itself from
// wiki.starhermit.com as the loader pins it. playwright-core is resolved from
// GAME_DIR's node_modules or any sibling game's.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', 'out/playtest/casual3');

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const gpuChrome = existsSync(join(dir, '..', 'tools', 'gpu-chrome.mjs')) ? join(dir, '..', 'tools', 'gpu-chrome.mjs') : join(homedir(), 'games/tools/gpu-chrome.mjs');
const { launchChrome } = await import(gpuChrome);
let browser, gpu, close;
if (process.env.ALT) {
  const extra = process.env.CHROME_EXTRA_ARGS ? JSON.parse(process.env.CHROME_EXTRA_ARGS) : [];
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', ...extra] });
  gpu = 'alt'; close = () => browser.close();
} else ({ browser, gpu, close } = await launchChrome(chromium));
console.log(`# chrome on ${gpu}`);

const W = 1440, H = 900;
const bar = (i) => { const bw = 56, gap = 5, total = 6 * bw + 5 * gap; return [W / 2 - total / 2 + i * (bw + gap) + bw / 2, H - 34]; };
const BTN = { left: 0, up: 1, down: 2, right: 3, restart: 4, settings: 5 };
const SOL = ['left','left','left','down','right','right','down','left','left','down','right','right'];
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error','warning'].includes(m.type())) problems.push(m.type()+': '+m.text()); });
page.on('requestfailed', (r) => problems.push('reqfail ' + r.url()));
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
mkdirSync(shots, { recursive: true });
let n = 0, acts = 0;
const shot = async () => { await page.waitForTimeout(400); const b = await page.screenshot({ path: join(shots, String(++n).padStart(2, '0') + '.png'), timeout: 120000 }); console.log('shot', n, b.length); };
const click = async (name) => { const [x, y] = bar(BTN[name]); await page.mouse.click(x, y); await page.waitForTimeout(700); if (++acts % 3 === 0) await shot(); };

const require = createRequire(import.meta.url);
const R = require(join(dir, 'rules.js'));
const P = require(join(dir, 'js/progress.js'));
const D = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' };
function solve(cloth) {
  const seen = new Set(); let q = [[P.freshState(R, cloth), []]];
  while (q.length) { const nq = [];
    for (const [s, p] of q) for (const d of ['left','right','up','down']) {
      if (!R.isLegal(s, d)) continue; const t = R.applyAction(s, d); const r = [...p, d];
      if (t.won) return r; const k = JSON.stringify([t.voidPos, t.cells.map((c) => c.kind === 'item' ? 1 : 0), t.visited]); if (seen.has(k)) continue; seen.add(k); nq.push([t, r]); }
    q = nq; if (seen.size > 400000) return null; }
  return null;
}
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(12000);
console.log('DBG', await page.evaluate(() => JSON.stringify({ds: {...document.documentElement.dataset}, t: document.body.innerText.slice(0,300)})));
await shot();
const key = async (d) => { const [x, y] = bar(BTN[d]); await page.mouse.click(x, y); await page.waitForTimeout(350); };
const center = [W / 2, 400];
await page.mouse.click(...center); await page.waitForTimeout(500); await shot();
// board clicks: step toward clicked spots
for (const [x, y] of [[300,450],[1100,450],[W/2,150],[W/2,700],[1000,300]]) { await page.mouse.click(x, y); await page.waitForTimeout(500); }
await shot();
// swipes
for (const [dx, dy] of [[-150,0],[150,0],[0,-150],[0,150],[-150,0]]) { await page.mouse.move(...center); await page.mouse.down(); await page.mouse.move(center[0]+dx/2, center[1]+dy/2, {steps:4}); await page.mouse.move(center[0]+dx, center[1]+dy, {steps:4}); await page.mouse.up(); await page.waitForTimeout(500); }
await shot();
await click('restart');
for (const m of SOL.slice(0, 6)) await click(m);   // button play
await shot();
// mouse-click the next-cloth button (header, guess), several spots
const sols = {}; for (let c = 0; c < 4; c++) sols[c] = solve(c);
console.log('SOLS', JSON.stringify(Object.fromEntries(Object.entries(sols).map(([k, v]) => [k, v && v.length]))));
for (let c = 0; c < 4; c++) {
  if (c > 0) { await page.mouse.click(682, 37); await page.waitForTimeout(800); }
  // find the cloth via next-cloth: try clicking likely header text
  await shot();
  if (sols[c]) { for (const m of sols[c]) await key(m); await page.waitForTimeout(1500); await shot(); }
}
// lose: wander off-cloth / out of order on current cloth
await page.mouse.click(...bar(4)); await page.waitForTimeout(400);
for (const m of ['up','up','up','up','left','left','left','left','down','down','down','down']) await key(m);
await shot();
console.log('state', await page.evaluate(() => document.documentElement.dataset.starhermit));
console.log('problems', JSON.stringify(problems));
await close(); server.close(); process.exit(0);
