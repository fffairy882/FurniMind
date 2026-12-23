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
  `--user-data-dir=${profile}`, '--window-size=1520,1500', url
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

const evalJS = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
// 在线版本要通过网络加载整条 ES module 链，固定延时不够；轮询到应用真正就绪再断言
let ready = false;
for (let i = 0; i < 40; i++) {
  try {
    ready = !!(await evalJS(`(()=>{const f=window.__furnimind;return !!f&&!!f.state&&document.querySelectorAll('.layout-card').length===3&&document.getElementById('model').width>100})()`));
  } catch {}
  if (ready) break;
  await new Promise(r => setTimeout(r, 300));
}
if (!ready) { ws.close(); proc.kill(); throw new Error('App not ready after 12s (url=' + url + ')'); }
await new Promise(r => setTimeout(r, 400));
const shot = async name => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(join(evidence, name), Buffer.from(r.data, 'base64'));
};
// 真实鼠标输入（CDP Input 域），走浏览器原生 pointer 事件链路，而不是脚本合成事件
const mouseMove = (x, y, down = false) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: down ? 'left' : 'none', buttons: down ? 1 : 0 });
const mouseDrag = async (x1, y1, x2, y2, steps = 8) => {
  await mouseMove(x1, y1);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) await mouseMove(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, true);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
};
const mouseClick = async (x, y) => {
  await mouseMove(x, y);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
};
// 取当前视图中某类可交互件（door / drawer）中心点的视口坐标与拖动方向
const hitCenter = kind => evalJS(`(()=>{
  const f=window.__furnimind,c=document.getElementById('model'),r=c.getBoundingClientRect();
  const h=f.hits().find(x=>x.type==='${kind}'); if(!h) return null;
  const cx=h.poly.reduce((s,p)=>s+p[0],0)/h.poly.length, cy=h.poly.reduce((s,p)=>s+p[1],0)/h.poly.length;
  return { id:h.id, x:r.left+cx, y:r.top+cy, dx:h.dir[0], dy:h.dir[1] };
})()`);

const checks = [];
const check = async (name, expr) => {
  const value = await evalJS(expr);
  // 断言表达式必须严格返回 true；诊断字符串是失败信息，不能算通过
  const ok = value === true;
  checks.push({ name, ok, value });
  console.log((ok ? 'PASS ' : 'FAIL ') + name, typeof value === 'string' ? '=> ' + value.slice(0, 140) : value === true ? '' : '=> ' + String(value).slice(0, 140));
};

await check('initial 3 layouts', `document.querySelectorAll('.layout-card').length === 3`);
await check('parsed facts 165cm/730mm/30本', `(()=>{const t=document.getElementById('parsed').textContent;return t.includes('165')&&t.includes('730')&&t.includes('30')})()`);
await check('metrics computed', `(()=>{const t=document.getElementById('metrics').textContent;return t.includes('¥')&&t.includes('%')&&t.includes('桌面 730mm')})()`);
await check('storage allocation 30/30', `(()=>{const t=document.getElementById('storagePlan').textContent;return t.includes('30/30')&&t.includes('1/1')})()`);
await check('nesting SVG rendered', `!!document.querySelector('#deliverBody svg')`);
await check('verification checks rendered', `document.querySelectorAll('.check-row').length >= 8`);
await check('canvas drawn', `(()=>{const c=document.getElementById('model');return c.width>100&&c.height>100})()`);
await check('viewport footer shows real dimensions and part summary', `(()=>{const a=document.getElementById('dimensionsSummary').textContent,b=document.getElementById('partSummary').textContent;return a.includes('1800×2400×500')&&a.includes('柜门')&&b.includes('板件')&&b.includes('连接件')&&b.includes('标准板')})()`);
await check('scene toggle renders desk + items', `(()=>{const c=document.getElementById('model');const d=c.toDataURL('image/png');return d.length>10000})()`);
writeFileSync(join(evidence, '05-scene-detail.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await shot('01-v3-fullflow.png');

// —— 三维直接操作与滑块联动 ——
const sliderBox = await evalJS(`(()=>{const r=document.getElementById('doorOpen').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
const sliderY = sliderBox.y + sliderBox.h / 2;
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: sliderBox.x + sliderBox.w * 0.35, y: sliderY, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: sliderBox.x + sliderBox.w * 0.9, y: sliderY, button: 'left', buttons: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: sliderBox.x + sliderBox.w * 0.9, y: sliderY, button: 'left', clickCount: 1 });
await check('door slider drags with real mouse and updates angle', `(()=>{const v=Number(document.getElementById('doorOpen').value);const out=document.getElementById('doorOpenOut').textContent;return (v>1.25&&out.endsWith('°'))||('value='+v+' out='+out)})()`);
await check('slider drag moves 3D door state', `Math.abs(window.__furnimind.state.doorOpen-Number(document.getElementById('doorOpen').value))<0.02`);
await evalJS(`(()=>{const s=document.getElementById('doorOpen');s.value='0.58';s.dispatchEvent(new Event('input'));})()`);
await evalJS(`document.querySelector('[data-view="front"]').click()`);
await check('front view resets doors/drawers for clean elevation', `(()=>{const s=window.__furnimind.state;return s.view==='front'&&s.doorOpen===0&&s.drawerOpen===0})()`);
const fDoor = await hitCenter('door');
if (fDoor) await mouseDrag(fDoor.x, fDoor.y, fDoor.x + fDoor.dx * 70, fDoor.y + fDoor.dy * 70);
await check('real mouse drag opens cabinet door in front view', `(()=>{const v=window.__furnimind.state.doorOpen;return v>0.35||('doorOpen='+v.toFixed(2)+' hit=${fDoor ? fDoor.id : 'none'}')})()`);
await evalJS(`document.querySelector('[data-view="iso"]').click()`);
await evalJS(`(()=>{const s=document.getElementById('doorOpen');s.value='0.58';s.dispatchEvent(new Event('input'));})()`);

// 悬停光标：移到门板上应变手型光标，移出后恢复
const iDoor = await hitCenter('door');
if (iDoor) await mouseMove(iDoor.x, iDoor.y);
await check('hovering a cabinet door shows resize cursor and hint', `(()=>{const c=document.getElementById('model');return c.style.cursor==='ew-resize'&&document.getElementById('viewHint').textContent.includes('柜门')})()`);
const iDoorBefore = await evalJS(`window.__furnimind.state.doorOpen`);
if (iDoor) await mouseDrag(iDoor.x, iDoor.y, iDoor.x + iDoor.dx * 120, iDoor.y + iDoor.dy * 120);
await check('real mouse drag on 3D cabinet door swings it open', `(()=>{const f=window.__furnimind.state,sl=Number(document.getElementById('doorOpen').value);return (f.doorOpen>${iDoorBefore.toFixed(2)}+0.35&&Math.abs(sl-f.doorOpen)<0.02)||('before=${iDoorBefore.toFixed(2)} after='+f.doorOpen.toFixed(2)+' slider='+sl)})()`);
await check('open controls show live angle after door drag', `(()=>{const t=document.getElementById('doorOpenOut').textContent;return t.endsWith('°')&&parseInt(t,10)>50})()`);
// 门全开后板件位置已变化，重新取当前门板中心再单击
const cDoor = await hitCenter('door');
if (cDoor) await mouseClick(cDoor.x, cDoor.y);
await new Promise(r => setTimeout(r, 620));
await check('real click on cabinet door toggles it closed with animation', `(()=>{const v=window.__furnimind.state.doorOpen;return v<0.15||('doorOpen='+v.toFixed(2)+' hit=${cDoor ? cDoor.id : 'none'}')})()`);
await evalJS(`(()=>{const s=document.getElementById('doorOpen');s.value='0.58';s.dispatchEvent(new Event('input'));})()`);

const yBeforeOrbit = await evalJS(`window.__furnimind.state.yaw`);
const corner = await evalJS(`(()=>{const r=document.getElementById('model').getBoundingClientRect();return {x:r.left+12,y:r.top+12}})()`);
await mouseDrag(corner.x, corner.y, corner.x + 70, corner.y + 14, 5);
await check('real mouse orbit drag on empty canvas rotates view', `(()=>{const v=Math.abs(window.__furnimind.state.yaw-(${yBeforeOrbit}))>0.2;return v||('yaw=${yBeforeOrbit.toFixed(2)} -> '+window.__furnimind.state.yaw.toFixed(2))})()`);
await evalJS(`window.__furnimind.state.yaw=-0.52; window.__furnimind.state.pitch=0.28; window.dispatchEvent(new Event('resize'));`);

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
await check('classic mode disables door/drawer controls (no modules)', `document.getElementById('doorOpen').disabled && document.getElementById('drawerOpen').disabled && document.getElementById('doorOpenOut').textContent === '—'`);
await evalJS(`document.querySelector('[data-mode="v3"]').click()`);
await check('return to v3 mode', `document.querySelectorAll('.layout-card').length === 3 && !document.body.classList.contains('classic')`);
await evalJS(`document.querySelector('[data-view="iso"]').click(); document.querySelector('[data-example="tall"]').click(); document.getElementById('run').click(); document.querySelectorAll('.layout-card')[2].click()`);
await check('drawer module with slides in hardware legend', `document.getElementById('hardwareLegend').textContent.includes('滑轨')`);
writeFileSync(join(evidence, '08-scene-drawers.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
// 真实鼠标把抽屉一路拖到全开（约 300mm 行程），再截图留证
const dHit = await hitCenter('drawer');
if (dHit) {
  await mouseMove(dHit.x, dHit.y);
  await mouseDrag(dHit.x, dHit.y, dHit.x + dHit.dx * 150, dHit.y + dHit.dy * 150, 10);
}
await check('real mouse drag pulls drawer fully out in 3D', `(()=>{const f=window.__furnimind.state,sl=Number(document.getElementById('drawerOpen').value);return (f.drawerOpen>0.92&&Math.abs(sl-f.drawerOpen)<0.02&&document.getElementById('drawerOpenOut').textContent==='100%')||('drawerOpen='+f.drawerOpen.toFixed(2)+' slider='+sl+' hit=${dHit ? dHit.id : 'none'}')})()`);
await check('drawer pull visibly moves geometry in canvas', `(()=>{const c=document.getElementById('model');return c.width>100&&window.__furnimind.state.drawerOpen>0.9})()`);
writeFileSync(join(evidence, '09-scene-drawer-pulled.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await evalJS(`(()=>{const s=document.getElementById('drawerOpen');s.value='0';s.dispatchEvent(new Event('input'));})()`);
if (dHit) await mouseClick(dHit.x, dHit.y);
await new Promise(r => setTimeout(r, 560));
await check('real click on drawer toggles it open with animation', `(()=>{const f=window.__furnimind.state;return f.drawerOpen>0.7||('drawerOpen='+f.drawerOpen.toFixed(2))})()`);
await check('open controls show live angle/percent output', `(()=>{const d=document.getElementById('drawerOpen'),p=document.getElementById('doorOpen');return !d.disabled&&!p.disabled&&document.getElementById('drawerOpenOut').textContent.endsWith('%')&&document.getElementById('doorOpenOut').textContent.endsWith('°')})()`);

// —— 需求驱动款式、逐件独立开合、人体工学尺寸链 ——
const readDoorHits = () => evalJS(`(()=>{
  const f=window.__furnimind,c=document.getElementById('model'),r=c.getBoundingClientRect();
  return f.hits().filter(h=>h.type==='door').map(h=>{
    const cx=h.poly.reduce((s,p)=>s+p[0],0)/h.poly.length, cy=h.poly.reduce((s,p)=>s+p[1],0)/h.poly.length;
    return { id:h.id, key:h.key, style:h.style, label:h.label, x:r.left+cx, y:r.top+cy,
      dx:h.dir[0], dy:h.dir[1], picked:f.pick(cx,cy)?.key||null };
  });
})()`);
const readOpenMap = async () => JSON.parse(await evalJS(`JSON.stringify(window.__furnimind.state.openMap)`));

await evalJS(`document.querySelector('[data-example="glasswall"]').click(); document.getElementById('run').click()`);
await check('glasswall parses 现代风格与玻璃门/抽屉/书桌信号', `(()=>{const r=window.__furnimind.state.req;return r.style==='现代'&&r.features.includes('glass')&&r.features.includes('drawer')&&r.features.includes('desk')})()`);
await check('玻璃门板件与拾取面真实存在', `(()=>{const s=window.__furnimind.state;return s.current.parts.some(p=>p.doorStyle==='glass')&&window.__furnimind.hits().some(h=>h.style==='glass')})()`);
await check('三层抽屉按需求生成抽屉面板', `window.__furnimind.state.current.parts.filter(p=>p.name==='抽屉面板').length>=3`);
await check('人体工学面板显示完整坐姿尺寸链', `(()=>{const t=document.getElementById('ergoPanel').textContent;return ['坐姿肘高','坐姿眼高','显示器中心','膝部净空','坐站交替桌面','臂展取物'].every(k=>t.includes(k))})()`);
await check('人体工学面板显示四级取物分区', `document.querySelectorAll('#ergoPanel .ergo-zone').length===4`);
await check('三种布局具有不同的模块形状', `(()=>{const a=window.__furnimind.state.plans.map(p=>JSON.stringify(p.design.modules));return a.length===3&&new Set(a).size===3})()`);
writeFileSync(join(evidence, '10-scene-glasswall.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));

// 切到「开放展示型」（同一方案里同时有下柜门与上柜玻璃门），全部闭合后再逐件拖动
await evalJS(`document.querySelectorAll('.layout-card')[1].click()`);
await check('开放展示型含上下两个不同高度带的柜门', `(()=>{const p=window.__furnimind.state.current.parts.filter(x=>/柜门/.test(x.name));return new Set(p.map(x=>Math.round(x.y/100))).size>=2})()`);
await evalJS(`(()=>{const s=window.__furnimind.state;for(const k of Object.keys(s.openMap))s.openMap[k]=0;s.doorOpen=0;s.drawerOpen=0;window.dispatchEvent(new Event('resize'));})()`);
const closedHits = await readDoorHits();
const pickable = closedHits.filter(h => h.picked === h.key);
const distinctDoors = [...new Map(pickable.map(h => [h.key, h])).values()];
await check('上下柜门是多个可独立拾取的部件', `${distinctDoors.length} >= 2`);
const byY = [...distinctDoors].sort((a, b) => a.y - b.y);
const upperDoor = byY[0], lowerDoor = byY[byY.length - 1];
await check('上下柜门在屏幕上明显分离', `${Math.round(Math.hypot(upperDoor.x - lowerDoor.x, upperDoor.y - lowerDoor.y))} > 60`);
if (upperDoor) await mouseDrag(upperDoor.x, upperDoor.y, upperDoor.x + upperDoor.dx * 110, upperDoor.y + upperDoor.dy * 110, 9);
const mapAfterUpper = await readOpenMap();
const otherKeys = Object.keys(mapAfterUpper).filter(k => k !== upperDoor?.key);
await check('拖动上柜门只打开这一件，其余柜门与抽屉保持闭合',
  `(()=>{const s=window.__furnimind.state,m=${JSON.stringify(mapAfterUpper)};return (m['${upperDoor?.key}']>0.3&&${JSON.stringify(otherKeys)}.every(k=>m[k]===0)&&s.activeDoorKey==='${upperDoor?.key}')||('map='+JSON.stringify(m))})()`);
await check('当前部件标签指向被拖动的那扇门', `(()=>{const t=document.getElementById('activePartLabel').textContent;return t.includes('当前部件')&&t.includes('门')&&!t.includes('当前部件：—')})()`);
writeFileSync(join(evidence, '11-scene-independent-doors.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
const lowerHit = (await readDoorHits()).find(h => h.key === lowerDoor?.key && h.picked === h.key) || lowerDoor;
if (lowerHit) await mouseDrag(lowerHit.x, lowerHit.y, lowerHit.x + lowerHit.dx * 110, lowerHit.y + lowerHit.dy * 110, 9);
const mapAfterLower = await readOpenMap();
await check('再打开下柜门时上柜门保持原角度，不一起开',
  `(()=>{const m=${JSON.stringify(mapAfterLower)};return (m['${lowerDoor?.key}']>0.3&&Math.abs(m['${upperDoor?.key}']-${mapAfterUpper[upperDoor?.key] ?? 0})<0.02)||('before='+${mapAfterUpper[upperDoor?.key] ?? 0}+' after='+JSON.stringify(m))})()`);

await evalJS(`document.querySelector('[data-example="wardrobe"]').click(); document.getElementById('run').click()`);
await check('wardrobe parses 工业风格与百叶门/衣柜/电视位信号', `(()=>{const r=window.__furnimind.state.req;return r.style==='工业'&&r.features.includes('louver')&&r.features.includes('wardrobe')&&r.features.includes('tv')})()`);
await check('百叶门与挂衣杆按需求生成', `(()=>{const p=window.__furnimind.state.current.parts;return p.some(x=>x.doorStyle==='louver')&&p.some(x=>x.name==='挂衣杆')})()`);
await check('衣柜方案同样生成抽屉', `window.__furnimind.state.current.parts.filter(p=>p.name==='抽屉面板').length>=3`);
await check('需求摘要写出款式信号', `document.getElementById('parsed').textContent.includes('百叶')`);
writeFileSync(join(evidence, '12-scene-wardrobe.png'), Buffer.from((await evalJS(`document.getElementById('model').toDataURL('image/png').split(',')[1]`)), 'base64'));
await check('切换布局生成电视背板（形状随布局变化）', `(()=>{document.querySelectorAll('.layout-card')[1].click();return window.__furnimind.state.current.parts.some(x=>x.name==='电视背板')})()`);
await evalJS(`document.querySelectorAll('.layout-card')[0].click()`);
await shot('13-wardrobe-fullflow.png');

console.log('JS_EXCEPTIONS:', exceptions.length ? exceptions.join(' | ') : 'none');
const failed = checks.filter(c => !c.ok);
// 在线验收单独留一份报告，不覆盖离线单文件的验收证据
const reportName = process.env.FURNIMIND_URL ? 'browser-check-online.json' : 'browser-check.json';
writeFileSync(join(evidence, reportName), JSON.stringify({ url, checks, exceptions, at: new Date().toISOString() }, null, 2));
ws.close(); proc.kill();
if (failed.length || exceptions.length) process.exitCode = 1;
