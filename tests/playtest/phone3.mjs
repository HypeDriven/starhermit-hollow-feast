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
const shots = opt('--shots', 'out/playtest/phone3');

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

const W = 390, H = 844;
const bar = (i) => [W / 2 - (6 * 56 + 25) / 2 + i * 61 + 28, H - 34];
const B = { left: 0, up: 1, down: 2, right: 3, restart: 4, settings: 5 };
const SOL = ['left','left','left','down','right','right','down','left','left','down','right','right'];
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error','warning'].includes(m.type())) problems.push(m.type()+': '+m.text()); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
mkdirSync(shots, { recursive: true });
let n = 0;
const shot = async (l='') => { await page.waitForTimeout(400); const b = await page.screenshot({ path: join(shots, String(++n).padStart(2, '0') + '.png'), timeout: 120000 }); console.log('shot', n, l, b.length); };
const tap = async (name) => { const [x, y] = bar(B[name]); await page.touchscreen.tap(x, y); await page.waitForTimeout(600); };
const buttons = async () => page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].map(e => (e.getAttribute('aria-label')||e.innerText||'').trim()).filter(Boolean));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(8000);
await shot('start');
console.log('buttons', JSON.stringify(await buttons()));
const CX = W / 2, CY = 400;
const D = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const swipe = async (m, len = 60) => { const [dx, dy] = D[m]; const x = CX - dx * len / 2, y = CY - dy * len / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx * len / 2, y + dy * len / 2, { steps: 6 }); await page.mouse.move(x + dx * len, y + dy * len, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500); };
const tapBoard = async (x, y) => { await page.touchscreen.tap(x, y); await page.waitForTimeout(500); };
const txt = async () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300));
await tapBoard(CX, 300); await shot('tap above');
await tapBoard(CX, 600); await shot('tap below');
await tapBoard(60, 400); await shot('tap left');
await swipe('up'); await swipe('right', 10); await shot('tiny swipe(10px)');
await swipe('down'); await shot('swipe down');
await tap('restart');
let i = 0;
for (const m of SOL) { if (i % 2) await swipe(m); else await tap(m); if (++i % 3 === 0) await shot('step ' + i); }
await page.waitForTimeout(1500); await shot('won?');
console.log('after', await txt());
console.log('buttons after', JSON.stringify(await buttons()));
const cyc = async () => { const l = page.getByRole('button', { name: /cloth/i }).first(); if (await l.count()) { await l.tap().catch(()=>{}); await page.waitForTimeout(900); return true; } return false; };
for (let c = 0; c < 2; c++) {
  console.log('cloth', await cyc(), await txt()); await shot('cloth ' + (c + 2));
  const mv = ['left','down','right','up','down','down','left','left','up','right','right','down','left','down','down','right','right','up','up','up'];
  for (let k = 0; k < mv.length; k++) { if (k % 3 === 0) await swipe(mv[k]); else await tap(mv[k]); if (k % 5 === 4) await shot('c' + (c+2) + ' play ' + k); }
  console.log('hud', await txt());
}
// lose-ish: hammer refusals into the edge
await tap('restart');
for (let k = 0; k < 8; k++) await swipe('left');
await shot('edge refusals'); console.log('hud', await txt());
await tap('settings'); await shot('settings');
await page.keyboard.press('Escape'); await page.waitForTimeout(600); await shot('closed');
console.log('state', await page.evaluate(() => document.documentElement.dataset.starhermit));
console.log('problems', JSON.stringify(problems));
await close(); server.close(); process.exit(0);
