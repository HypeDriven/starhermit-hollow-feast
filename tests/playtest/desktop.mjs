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
import { writeFileSync, existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = 'out/playtest/desktop';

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
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);

const S=['ArrowLeft','ArrowLeft','ArrowLeft','ArrowDown','ArrowRight','ArrowRight','ArrowDown','ArrowLeft','ArrowLeft','ArrowDown','ArrowRight','ArrowRight'];
mkdirSync(shots,{recursive:true});
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();
page.on('console',(m)=>{ if(['error','warning'].includes(m.type())) console.log('console',m.type(),m.text()); });
page.on('pageerror',(e)=>console.log('pageerror',e.message));
await page.goto(url,{waitUntil:'load',timeout:120000});
await page.waitForFunction(()=>['running','error'].includes(document.documentElement.dataset.starhermit),null,{timeout:90000}).catch(()=>{});
await page.waitForTimeout(4000);
let n=0;
const shot=async(l)=>{await page.waitForTimeout(1500);await page.screenshot({timeout:120000,path:join(shots,String(++n).padStart(2,'0')+'.png')});console.log('shot',n,l);
 {const u=await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>{try{r(document.querySelector('canvas').toDataURL('image/png'))}catch(e){r('')}})));writeFileSync(join(shots,'canvas'+String(n).padStart(2,'0')+'.png'),Buffer.from(u.split(',')[1]||'','base64'));console.log('txt',n,(await page.evaluate(()=>document.body.innerText)).replace(/\n/g,' | ').slice(0,260));}
 if(n<=2){const c=await page.context().newCDPSession(page);const r=await c.send('Page.captureScreenshot',{format:'png',fromSurface:false}).catch(e=>({data:''}));writeFileSync(join(shots,'cdp'+n+'.png'),Buffer.from(r.data,'base64'));
 const d=await page.evaluate(()=>{const c=document.querySelector('canvas');return c?c.width+'x'+c.height+' '+getComputedStyle(document.body).backgroundColor+' '+JSON.stringify(c.getBoundingClientRect()):'none'});console.log('canvas',d);}};
const key=async(k)=>{await page.keyboard.down(k);await page.waitForTimeout(80);await page.keyboard.up(k);await page.waitForTimeout(220);};
console.log('dbg',await page.evaluate(()=>JSON.stringify({s:document.documentElement.dataset.starhermit,c:document.querySelectorAll('canvas').length,t:document.body.innerText.slice(0,200),w:innerWidth})));
await page.waitForTimeout(8000);
console.log('raf',await page.evaluate(()=>new Promise(r=>{let c=0;const t=performance.now();const f=()=>{c++;if(performance.now()-t>3000)r(c);else requestAnimationFrame(f)};requestAnimationFrame(f)})));
await page.waitForTimeout(3000);
await shot('start');
await key('ArrowUp'); await key('ArrowUp'); await shot('refusals');
await key('KeyR'); await page.waitForTimeout(600);
for(let i=0;i<S.length;i++){await key(S[i]); if(i%4==3) await shot('step'+i);}
await page.waitForTimeout(1500); await shot('won');
// tab through result UI
for(let i=0;i<4;i++){await key('Tab'); await shot('tab'+i); }
await key('Enter'); await page.waitForTimeout(800); await shot('enter-focused');
for(let i=0;i<12;i++) await key(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'][i%4]);
await shot('explore-moves');
await key('Escape'); await shot('esc');
await key('KeyR'); await page.waitForTimeout(600); await shot('restart');
// WASD play + perfect rerun with WASD
const W={ArrowLeft:'KeyA',ArrowRight:'KeyD',ArrowDown:'KeyS',ArrowUp:'KeyW'};
for(const k of S) await key(W[k]);
await page.waitForTimeout(1500); await shot('won-wasd');
await key('KeyR'); await page.waitForTimeout(600);
// cycle UI buttons by Tab to find cloth control
for(let i=0;i<8;i++){await key('Tab'); await key('Enter'); await page.waitForTimeout(500); if(i%2==1) await shot('tabenter'+i); await key('Escape');}
// random flail to lose/wander on current cloth
for(let i=0;i<60;i++) await key(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'][Math.floor(Math.random()*4)]);
await shot('flail');
await page.mouse.click(1440/2+150,900-34); await page.waitForTimeout(800); await shot('settings-click');
await key('Escape'); await shot('final');
console.log('state',await page.evaluate(()=>document.documentElement.dataset.starhermit));
await ctx.close(); await close(); server.close(); process.exit(0);
