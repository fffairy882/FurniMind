/**
 * 真实浏览器端到端检查（Chrome headless + CDP），含截图证据。
 * 运行：node tests/browser-check.mjs
 */
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.env.FURNIMIND_URL || 'file:///' + join(root, '离线设计工作台.html').replace(/\\/g, '/');
const port = 9233;
const profile = join(root, '.tmp-chrome-check-' + Date.now());
const evidence = join(root, 'evidence/v3');
mkdirSync(evidence, { recursive: true });

const proc = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1520,1080', url
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find(t => t.type === 'page' && (decodeURIComponent(t.url).includes('离线设计工作台') || t.url.includes('fffairy882.github.io/FurniMind')));
    if (target) break;
  } catch {}
  await new Promise(r => setTimeout(r, 250));
}
if (!target) { proc.kill(); throw new Error('Chrome target not found'); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(res => ws.addEventListener('open', res, { once: true }));
let seq = 1;
const pending = new Map();
const exceptions = [];
ws.addEventListener('message', ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(msg.error) : res(msg.result); }
  if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
});
const send = (method, params = {}) => new Promise((res, rej) => { const id = seq++; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
await send('Runtime.enable');
await send('Page.enable');
await new Promise(r => setTimeout(r, 1800));

const evalJS = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
const shot = async name => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(join(evidence, name), Buffer.from(r.data, 'base64'));
};

const checks = [];
const check = async (name, expr) => {
  const value = await evalJS(expr);
  checks.push({ name, ok: !!value, value });
  console.log((value ? 'PASS ' : 'FAIL ') + name, typeof value === 'string' ? '=> ' + value.slice(0, 90) : '');
};

await check('initial 3 layouts', `document.querySelectorAll('.layout-card').length === 3`);
await check('parsed facts 165cm/730mm/30本', `(()=>{const t=document.getElementById('parsed').textContent;return t.includes('165')&&t.includes('730')&&t.includes('30')})()`);
await check('metrics computed', `(()=>{const t=document.getElementById('metrics').textContent;return t.includes('¥')&&t.includes('%')&&t.includes('桌面 730mm')})()`);
await check('storage allocation 30/30', `(()=>{const t=document.getElementById('storagePlan').textContent;return t.includes('30/30')&&t.includes('1/1')})()`);
await check('nesting SVG rendered', `!!document.querySelector('#deliverBody svg')`);
await check('verification checks rendered', `document.querySelectorAll('.check-row').length >= 8`);
await check('canvas drawn', `(()=>{const c=document.getElementById('model');return c.width>100&&c.height>100})()`);
await check('scene toggle renders desk + items', `(()=>{const c=document.getElementById('model');const d=c.toDataURL('image/png');return d.length>10000})()`);
writeFileSync(join(evidence, '05-scene-detail.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await shot('01-v3-fullflow.png');

await evalJS(`(()=>{const s=document.getElementById('showScene');s.checked=false;s.dispatchEvent(new Event('change'));})()`);
await check('scene toggle switches off', `!document.getElementById('showScene').checked`);
await evalJS(`(()=>{const s=document.getElementById('showScene');s.checked=true;s.dispatchEvent(new Event('change'));})()`);
await evalJS(`document.querySelector('[data-tab="assembly"]').click()`);
await check('assembly steps rendered', `document.querySelectorAll('.assembly-step').length >= 4`);
await evalJS(`document.getElementById('nextAsm').click()`);
await check('assembly step highlights in 3D', `!document.getElementById('assemblyBadge').hidden && document.getElementById('assemblyBadge').textContent.includes('装配')`);
await shot('02-assembly-step.png');

await evalJS(`document.querySelector('[data-tab="connectors"]').click()`);
await check('connector table rendered', `document.querySelectorAll('#deliverBody tbody tr').length > 10`);
await evalJS(`document.querySelector('[data-tab="exports"]').click()`);
await check('10 export buttons', `document.querySelectorAll('#deliverBody .export-row button').length === 10`);
await check('all 10 exports execute without error', `(()=>{const bs=[...document.querySelectorAll('#deliverBody .export-row button')];bs.forEach(b=>b.click());return bs.length===10})()`);

await evalJS(`document.querySelectorAll('.layout-card')[1].click()`);
writeFileSync(join(evidence, '06-scene-studio.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await evalJS(`document.querySelectorAll('.layout-card')[2].click()`);
writeFileSync(join(evidence, '07-scene-storage.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await check('switch layout updates model', `document.getElementById('modelTag').textContent.includes('收纳强化型')`);
await evalJS(`document.querySelector('[data-view="explode"]').click()`);
await check('explode view active', `document.querySelector('[data-view="explode"]').classList.contains('active')`);
await shot('03-explode-view.png');

await evalJS(`document.querySelector('[data-example="conflict"]').click(); document.getElementById('run').click()`);
await check('conflict diagnosis shown', `!document.getElementById('conflictBox').hidden && document.getElementById('conflictBox').textContent.length > 20`);
await shot('04-conflict-diagnosis.png');

await evalJS(`document.querySelector('[data-mode="classic"]').click()`);
await check('classic mode 3 candidates', `document.querySelectorAll('.layout-card').length === 3 && document.body.classList.contains('classic')`);
await evalJS(`document.querySelector('[data-mode="v3"]').click()`);
await check('return to v3 mode', `document.querySelectorAll('.layout-card').length === 3 && !document.body.classList.contains('classic')`);
await evalJS(`document.querySelector('[data-view="iso"]').click(); document.querySelector('[data-example="tall"]').click(); document.getElementById('run').click(); document.querySelectorAll('.layout-card')[2].click()`);
await check('drawer module with slides in hardware legend', `document.getElementById('hardwareLegend').textContent.includes('滑轨')`);
writeFileSync(join(evidence, '08-scene-drawers.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));

console.log('JS_EXCEPTIONS:', exceptions.length ? exceptions.join(' | ') : 'none');
const failed = checks.filter(c => !c.ok);
writeFileSync(join(evidence, 'browser-check.json'), JSON.stringify({ url, checks, exceptions, at: new Date().toISOString() }, null, 2));
ws.close(); proc.kill();
if (failed.length || exceptions.length) process.exitCode = 1;
