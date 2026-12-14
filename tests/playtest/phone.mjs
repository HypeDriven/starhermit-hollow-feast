import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';
import * as require_fs from 'node:fs';
const dir = resolve('.');
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const gpuChrome = existsSync(join(dir, '..', 'tools', 'gpu-chrome.mjs')) ? join(dir, '..', 'tools', 'gpu-chrome.mjs') : join(homedir(), 'games/tools/gpu-chrome.mjs');
const { launchChrome } = await import(gpuChrome);
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
const out = 'out/playtest/phone'; mkdirSync(out, { recursive: true });
const W = 390, H = 844;
const ctx = await browser.newContext({ viewport: { width: W, height: H }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
for (let k = 0; k < 3; k++) { const png = await page.screenshot(); const st = await page.evaluate(() => [document.documentElement.dataset.starhermit, document.getElementById('starhermit-status')?.hidden]); console.log('poll', k, png.length, st); if (k < 4) require_fs.writeFileSync(out + '/poll' + k + '.png', png); if (png.length > 40000) break; await page.waitForTimeout(3000); }
await page.waitForTimeout(12000);
console.log('state', await page.evaluate(() => document.documentElement.dataset.starhermit), await page.evaluate(() => document.body.innerText.slice(0, 300)), await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.width + 'x' + c.height + ' ' + getComputedStyle(c).visibility)));
let n = 0;
const txt = async () => (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ');
const shot = async (label = '') => { console.log('  TEXT', label, '::', await txt()); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${String(n++).padStart(2, '0')}.png` }); if (label) console.log(n - 1, label); };
const bar = (i) => [W / 2 - (6 * 56 + 25) / 2 + i * 61 + 28, H - 34];
const B = { left: 0, up: 1, down: 2, right: 3, restart: 4, settings: 5 };
const tap = async (name) => { const [x, y] = bar(B[name]); await page.touchscreen.tap(x, y); await page.waitForTimeout(250); };
const tapAt = async (x, y) => { await page.touchscreen.tap(x, y); await page.waitForTimeout(300); };
const SOL = ['left', 'left', 'left', 'down', 'right', 'right', 'down', 'left', 'left', 'down', 'right', 'right'];
await shot('first view');
// Explore: wrong moves first
await tap('up'); await tap('up'); await shot('refusals');
await tap('down'); await tap('right'); await tap('right'); await shot('more bumping');
await tap('restart'); await shot('restart');
let i = 0;
for (const m of SOL) { await tap(m); if (++i % 3 === 0) await shot('step ' + i); }
await page.waitForTimeout(1500); await shot('win?');
await tapAt(W / 2, H / 2); await shot('tap middle of result');
for (const b of ['Next cloth', 'Cloth', 'Explore']) { const l = page.getByRole('button', { name: new RegExp(b, 'i') }).first(); if (await l.count()) { console.log('found', b); await l.tap(); await shot('after ' + b); } }
// find other cloth control by listing buttons
const btns = await page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].map((b) => [b.textContent.trim(), JSON.stringify(b.getBoundingClientRect())]));
console.log(JSON.stringify(btns));
await tap('settings'); await shot('settings'); 
await page.keyboard.press('Escape'); await shot('closed');
await tap('restart'); await shot('restart2');
// lose-ish: wander into trail tiles
for (const m of ['left', 'left', 'left', 'left', 'up', 'down', 'down', 'right', 'right', 'right', 'right', 'left']) await tap(m);
await shot('wandering');
await page.screenshot({ path: `${out}/${String(n++).padStart(2, '0')}.png` });
await ctx.close(); await close(); server.close();
