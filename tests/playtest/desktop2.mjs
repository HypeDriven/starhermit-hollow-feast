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
const shots = opt('--shots', 'out/playtest/desktop2');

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

const W = 1440, H = 900;
const R = createRequire(import.meta.url)(join(dir, 'rules.js'));
const P = createRequire(import.meta.url)(join(dir, 'js/progress.js'));
const DIRS = ['left', 'right', 'up', 'down'];
const KEY = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' };
function solve(cloth) {
  const s0 = P.freshState(R, cloth); const seen = new Set(); let q = [[s0, []]]; let cnt = 0;
  while (q.length && cnt < 400000) { const nq = [];
    for (const [s, path] of q) for (const d of DIRS) { let n; try { n = R.applyAction(s, d); } catch { continue; }
      if (!n || n === s || n.tick === s.tick) continue; if (n.invalidActions > s.invalidActions) continue;
      if (n.won) return [...path, d];
      const k = JSON.stringify([n.voidPos, n.cells, n.visited]); if (seen.has(k)) continue; seen.add(k); cnt++; nq.push([n, [...path, d]]); }
    q = nq; }
  return null;
}
const ctx = await browser.newContext({ viewport: { width: W, height: H } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error','warning'].includes(m.type())) problems.push(m.type()+': '+m.text()); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
mkdirSync(shots, { recursive: true });
let n = 0, acts = 0;
const shot = async () => { await page.waitForTimeout(400); const b = await page.screenshot({ path: join(shots, String(++n).padStart(2, '0') + '.png'), timeout: 120000 }); console.log('shot', n, b.length); };
const key = async (k) => { await page.keyboard.down(k); await page.waitForTimeout(60); await page.keyboard.up(k); await page.waitForTimeout(250); if (++acts % 4 === 0) await shot(); };
const txt = async (l) => console.log('TXT', l, (await page.evaluate(() => document.body.innerText)).replace(/\n/g, ' | ').slice(0, 400));
const btn = async (re, l) => { try { await page.getByRole('button', { name: re }).first().click({ timeout: 4000 }); await page.waitForTimeout(700); console.log('clicked', l); return true; } catch (e) { console.log('noclick', l, String(e).slice(0, 80)); return false; } };
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(12000);
console.log('BUTTONS', await page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].map((b) => (b.getAttribute('aria-label') || b.innerText || '').trim()).join(' ; ')));
await txt('start'); await shot();
const sols = [0, 1, 2, 3].map((c) => { const s = solve(c); console.log('solve', c, s ? s.length : null); return s; });
// cloth 0: refusals, then lose a clean run, restart
await key('ArrowUp'); await key('ArrowUp'); await key('ArrowRight'); await txt('after refusals'); await shot();
await key('KeyR'); await page.waitForTimeout(600);
for (const d of sols[0] || []) await key(KEY[d]);
await page.waitForTimeout(1200); await txt('cloth0 won'); await shot();
await btn(/explore/i, 'explore'); for (let i = 0; i < 14; i++) await key(KEY[DIRS[i % 4]]); await txt('explore'); await shot();
await key('Escape'); await key('KeyR');
for (const c of [1, 2, 3]) {
  await btn(/cloth/i, 'next cloth'); await page.waitForTimeout(600); await txt('cloth ' + (c + 1)); await shot();
  await key('ArrowDown'); await key('ArrowLeft'); await key('ArrowUp');  // likely refusals
  await key('KeyR');
  for (const d of sols[c] || []) await key(KEY[d]);
  await page.waitForTimeout(1200); await txt('cloth ' + (c + 1) + ' end'); await shot();
}
await btn(/clean feasts/i, 'feasts'); await page.waitForTimeout(1500); await txt('feasts'); await shot(); await key('Escape');
await btn(/pass.*cloth/i, 'pass'); await txt('pass p1'); await shot();
for (const d of (sols[0] || []).slice(0, 5)) await key(KEY[d]);
await key('KeyR'); await shot();
await btn(/back|solo|return/i, 'solo'); await shot();
await key('KeyR');
await btn(/settings/i, 'settings'); await page.waitForTimeout(800); await txt('settings'); await shot();
await key('Escape'); await shot();
await key('KeyR');
for (const d of sols[0] || []) await key(KEY[d]);
await page.waitForTimeout(1500); await shot();
console.log('state', await page.evaluate(() => document.documentElement.dataset.starhermit));
console.log('problems', JSON.stringify(problems));
await close(); server.close(); process.exit(0);
