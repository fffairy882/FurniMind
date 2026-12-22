/**
 * FurniMind V3 工作台：真实需求解析 → 三种布局 → 人体工学/物品/结构验证
 * → 标准板排料 / 连接件 / 装配动画 → 工程文件交付。所有数值来自真实板件计算。
 */
import { parseRequirements, describeRequirements, ITEM_CATALOG, STYLE_PRESETS, computeErgonomics, planStorage } from './requirements.js';
import { generateLayouts, evaluateCustom, verifySolution, partsOverlap } from './design-v3.js';
import { buildGeometry, exportSTL, exportBOM, exportSVG } from './geometry.js';
import {
  nestPanels, planConnectors, planAssembly, manufacturingCost,
  exportNestingSVG, exportConnectorCSV, exportAssemblyJSON, exportManufacturingReportHTML,
  exportCutList, exportHardware, exportDrillingSVG
} from './manufacturing.js';
import { parseIntent, evaluate, optimize } from './optimizer.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cn = n => ['一','二','三','四','五','六','七','八','九','十'][n - 1] || String(n);
const fmt = n => Number(n ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 1 });

const EXAMPLES = {
  demo: '我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。',
  tall: '我身高180厘米，想在2米宽、深550毫米的空间里做一个带书桌和大书架的组合家具，放电脑、显示器和40本书，喜欢现代风格，预算2600元。',
  heavy: '我身高170厘米，宽1800毫米高2400毫米深500毫米，预算2200元，要书桌和储物柜，能放80本书、2个收纳盒和一台打印机，喜欢原木色。',
  conflict: '我身高165厘米，宽1800毫米高2400毫米深500毫米，预算300元，要书桌、书架和储物柜，放电脑和30本书。'
};

const FINISHES = {
  '原木': { face: [224, 186, 137], dark: [176, 132, 86], edge: [126, 91, 58], grain: [158, 116, 72], wall: '#f7f4ed', name: '原木饰面' },
  '现代': { face: [236, 234, 228], dark: [202, 199, 190], edge: [148, 147, 141], grain: [205, 203, 196], wall: '#f4f5f6', name: '暖白现代' },
  '工业': { face: [128, 134, 136], dark: [89, 95, 98], edge: [56, 62, 64], grain: [104, 110, 112], wall: '#f0f1f2', name: '深灰工业' }
};

const state = {
  mode: 'v3', req: null, plans: [], selected: 0, current: null,
  classic: { req: null, outcome: null, selected: 0 },
  view: 'iso', finish: '原木', showScene: true, showHardware: true, doorOpen: 0.52, showHuman: true, showDims: true,
  yaw: -0.58, pitch: 0.30, zoom: 1,
  deliverTab: 'nesting', assemblyStep: -1, assemblyTimer: null,
  logs: []
};

function notice(msg) { $('notice').textContent = msg; }
function log(agent, message) { state.logs.push({ agent, message }); renderLogs(); }
function renderLogs() {
  $('logs').innerHTML = state.logs.map(l => `<div class="log-item"><b>${esc(l.agent)}</b><span>${esc(l.message)}</span></div>`).join('');
}

function download(name, content, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function fillForm(req) {
  for (const k of ['width', 'height', 'depth', 'budget', 'userHeight', 'seed']) {
    if (req[k] !== undefined && $(k)) $(k).value = req[k];
  }
  $('desk').checked = !!req.needs?.desk;
  $('storage').checked = !!req.needs?.storage;
  $('display').checked = !!req.needs?.display;
  const style = req.style || '原木';
  document.querySelectorAll('#style button').forEach(b => b.classList.toggle('active', b.dataset.style === style));
  renderItems(req.items || []);
}

function renderItems(items) {
  $('items').innerHTML = items.length ? items.map((it, i) =>
    `<div class="item-row"><span>${esc(it.label)} ×<b>${it.count}</b> <small style="color:var(--muted)">(${it.w}×${it.h}×${it.d}mm)</small></span><button type="button" data-remove="${i}" title="移除">×</button></div>`
  ).join('') : '<div class="item-row" style="color:var(--muted)">尚未指定具体物品</div>';
  $('items').querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
    const items = state.req?.items ? state.req.items.map(i => ({ ...i })) : [];
    items.splice(Number(b.dataset.remove), 1);
    state.req = { ...state.req, items }; renderItems(items);
  });
}

function syncFormToReq() {
  const base = state.req || parseRequirements(EXAMPLES.demo);
  const num = id => Number($(id).value);
  const weights = { storage: num('storageWeight'), cost: num('costWeight'), stability: num('stabilityWeight') };
  const sum = weights.storage + weights.cost + weights.stability || 1;
  Object.keys(weights).forEach(k => weights[k] /= sum);
  const req = {
    ...base,
    width: num('width'), height: num('height'), depth: num('depth'),
    budget: num('budget'), seed: num('seed'),
    userHeight: num('userHeight'), style: $('style').querySelector('.active').dataset.style,
    needs: { desk: $('desk').checked, storage: $('storage').checked, display: $('display').checked },
    weights, items: (base.items || []).map(i => ({ ...i })),
    custom: state.mode === 'v3'
  };
  req.ergonomics = computeErgonomics(req.userHeight);
  return req;
}

function renderParsed(req) {
  const facts = describeRequirements(req);
  $('parsed').classList.add('show');
  $('parsed').innerHTML = `<b>已解析的真实需求（${state.mode === 'v3' ? '全流程 V3' : '经典 1.0'}）</b><ul>${facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`;
}

function doParse() {
  const text = $('intent').value;
  let req;
  try {
    req = state.mode === 'v3' ? parseRequirements(text) : parseIntent(text);
  } catch (e) { notice('解析失败：' + e.message); return; }
  state.req = req;
  fillForm(req);
  renderParsed(req);
  notice('需求已解析，可核对表单后生成方案。');
  log('需求理解 Agent', `解析到 ${req.width}×${req.height}×${req.depth} mm，预算 ¥${req.budget}` +
    (req.custom ? `，身高 ${req.userHeight}cm → 桌面高 ${req.ergonomics.deskHeight}mm，${req.style}风格，${req.items.length} 类物品` : ''));
  return req;
}

function renderLayouts(plans, conflicts) {
  const grid = $('layoutsGrid');
  if (state.mode === 'classic') {
    const out = state.classic.outcome;
    $('layoutCount').textContent = `${out.solutions.filter(s => s.feasible).length} / ${out.solutions.length} 可行`;
    grid.style.gridTemplateColumns = 'repeat(3,minmax(0,1fr))';
    grid.innerHTML = out.solutions.slice(0, 3).map((s, i) => `
      <div class="layout-card ${i === state.classic.selected ? 'active' : ''}" data-sel="${i}">
        <div class="lc-top"><h4>候选 ${String(i + 1).padStart(2, '0')}</h4><span class="tag">${s.feasible ? '可行' : '冲突'}</span></div>
        <p class="desc">${s.design.bays} 格 · ${s.design.deskBay >= 0 ? '桌位在第' + cn(s.design.deskBay + 1) + '格' : '无桌位'} · ${s.design.material} ${s.design.thickness}mm · ${s.design.backPanel ? '有背板' : '无背板'}</p>
        <div class="kpis"><div class="kpi"><span>净料成本</span><b>¥${fmt(s.metrics.cost)}</b></div><div class="kpi"><span>收纳</span><b>${fmt(s.metrics.storage)}</b></div><div class="kpi"><span>结构</span><b>${fmt(s.metrics.stability)}</b></div><div class="kpi"><span>违规</span><b>${s.metrics.violations.length}</b></div></div>
        <div class="score">${fmt(s.score)}</div>
      </div>`).join('');
    grid.querySelectorAll('[data-sel]').forEach(c => c.onclick = () => { state.classic.selected = Number(c.dataset.sel); renderLayouts(); selectClassic(); });
    $('conflictBox').hidden = true;
    return;
  }
  $('layoutCount').textContent = `${plans.filter(p => p.feasible).length} / ${plans.length} 通过验证`;
  grid.style.gridTemplateColumns = 'repeat(3,minmax(0,1fr))';
  grid.innerHTML = plans.map((p, i) => `
    <div class="layout-card ${i === state.selected ? 'active' : ''}" data-sel="${i}">
      <div class="lc-top"><h4>${esc(p.name)}</h4><span class="tag">${esc(p.layout)}</span></div>
      <p class="desc">${esc(p.description || '')}</p>
      <div class="kpis">
        <div class="kpi"><span>净料成本</span><b>¥${fmt(p.metrics.cost)}</b></div>
        <div class="kpi"><span>制造成本</span><b>¥${fmt(p.metrics.manufacturingCost)}</b></div>
        <div class="kpi"><span>板材利用率</span><b>${fmt(p.metrics.materialUtilization)}%</b></div>
        <div class="kpi"><span>人体工学</span><b>${fmt(p.metrics.ergonomics)}</b></div>
        <div class="kpi"><span>物品分配</span><b>${p.storagePlan.placements.reduce((s, x) => s + x.assigned, 0)}/${p.storagePlan.placements.reduce((s, x) => s + x.total, 0)}</b></div>
        <div class="kpi"><span>板件数</span><b>${p.parts.length} 块</b></div>
      </div>
      <div class="score" title="方案综合验证得分">${fmt(p.verification.score)}</div>
    </div>`).join('');
  grid.querySelectorAll('[data-sel]').forEach(c => c.onclick = () => { state.selected = Number(c.dataset.sel); renderLayouts(state.plans, state.plans[0]?.conflicts); selectPlan(); });

  if (conflicts && conflicts.length) {
    $('conflictBox').hidden = false;
    $('conflictBox').innerHTML = `<b>约束冲突诊断（未找到满足全部条件的方案）</b><ul>${conflicts.map(c => `<li>${esc(c)}</li>`).join('')}</ul>`;
  } else $('conflictBox').hidden = true;
}

function computeContext(req, design, parts) {
  const storagePlan = planStorage(req, parts);
  const nesting = nestPanels(parts, req);
  const connectors = planConnectors(parts, design, req);
  const assembly = planAssembly(parts, connectors.connectors, design);
  const mfg = manufacturingCost(req, design, parts, nesting, connectors, assembly);
  const metrics = evaluateCustom(req, design, { parts, storagePlan, nesting, connectors, assembly, mfg });
  const verification = verifySolution(req, design, { parts, storagePlan, metrics, nesting, ergonomics: req.ergonomics });
  return { design, parts, bom: buildGeometry(req, design).bom, storagePlan, nesting, connectors, assembly, mfg, metrics, verification };
}

function renderHardwareLegend() {
  const box = $('hardwareLegend'); if (!box) return;
  const byType = state.current?.connectors?.summary?.byType || {};
  const entries = Object.entries(byType);
  box.hidden = !state.showHardware || !entries.length;
  box.innerHTML = `<b>五金透视</b> ` + entries.map(([k, v]) => `<span>${esc(k)} ×${v}</span>`).join('');
}

function selectClassic() {
  const req = state.classic.req, s = state.classic.outcome.solutions[state.classic.selected];
  const parts = buildGeometry(req, s.design).parts;
  const nesting = nestPanels(parts, req);
  const connectors = planConnectors(parts, s.design, req);
  const assembly = planAssembly(parts, connectors.connectors, s.design);
  const mfg = manufacturingCost(req, s.design, parts, nesting, connectors, assembly);
  state.current = { design: s.design, parts, bom: buildGeometry(req, s.design).bom, metrics: s.metrics, verification: null, storagePlan: null, nesting, connectors, assembly, mfg, classic: true };
  state.assemblyStep = -1;
  $('modelTag').textContent = `候选 ${String(state.classic.selected + 1).padStart(2, '0')}`;
  renderHardwareLegend(); renderVerify(); renderDeliver(); draw();
}

function selectPlan() {
  stopAnimation();
  const p = state.plans[state.selected];
  if (!p) return;
  const req = state.req, design = p.design, parts = buildGeometry(req, design).parts;
  state.current = computeContext(req, design, parts);
  state.finish = design.finish || req.style || '原木';
  document.querySelectorAll('#finishMode button').forEach(b => b.classList.toggle('active', b.dataset.finish === state.finish));
  state.assemblyStep = -1;
  $('modelTag').textContent = `${p.name} · ${parts.length} 块板件`;
  log('集成交付', `选中「${p.name}」：板件 ${parts.length} 块，标准板 ${state.current.nesting.sheetCount} 张，利用率 ${(state.current.nesting.utilization * 100).toFixed(1)}%，装配 ${state.current.assembly.totalSteps} 步`);
  renderHardwareLegend(); renderVerify(); renderDeliver(); draw();
}

function renderVerify() {
  const c = state.current; if (!c) return;
  if (c.classic) {
    $('verifyScore').textContent = `得分 ${fmt(state.classic.outcome.solutions[state.classic.selected].score)}`;
    $('metrics').innerHTML = [
      ['净料成本', '¥' + fmt(c.metrics.cost), `预算 ¥${fmt(state.classic.req.budget)}`, ''],
      ['收纳能力', fmt(c.metrics.storage), '满分 100', 'accent'],
      ['结构合理性', fmt(c.metrics.stability), '满分 100', '']
    ].map(([k, v, s, cls]) => `<div class="metric ${cls}"><small>${k}</small><b>${v}</b><em>${s}</em></div>`).join('');
    $('storagePlan').innerHTML = '<div class="plan-row" style="color:var(--muted)">经典 1.0 模式不执行真实物品装箱，请切换「全流程 V3」体验。</div>';
    $('checks').innerHTML = c.metrics.violations.length
      ? c.metrics.violations.map(v => `<div class="check-row error"><span class="mark">×</span><div>${esc(v)}</div></div>`).join('')
      : '<div class="check-row ok"><span class="mark">✓</span><div>全部 1.0 约束检查通过</div></div>';
    return;
  }
  const m = c.metrics, v = c.verification;
  $('verifyScore').textContent = `验证分 ${fmt(v.score)} · ${v.pass ? '通过' : '存在错误'}`;
  const desk = c.parts.find(p => p.name === '桌板');
  $('metrics').innerHTML = [
    ['板件净料成本', '¥' + fmt(m.cost), `预算 ¥${fmt(state.req.budget)}`, m.cost <= state.req.budget ? 'accent' : 'warn'],
    ['全流程制造成本', '¥' + fmt(m.manufacturingCost), `${c.nesting.sheetCount} 张整板 + 封边五金工时`, m.manufacturingCost > state.req.budget ? 'warn' : 'accent'],
    ['标准板利用率', fmt(m.materialUtilization) + '%', '2440×1220 / 4mm 锯缝', ''],
    ['人体工学评分', fmt(m.ergonomics), desk ? `桌面 ${fmt(desk.y + desk.h / 2)}mm` : '无桌板', 'accent'],
    ['结构评分', fmt(m.structuralScore), '挠度 / 跨度 / 抗倾覆', ''],
    ['收纳与物品', fmt(m.storage), `${c.storagePlan.placements.reduce((s, x) => s + x.assigned, 0)}/${c.storagePlan.placements.reduce((s, x) => s + x.total, 0)} 件已落位`, c.storagePlan.feasible ? 'accent' : 'warn']
  ].map(([k, val, sub, cls]) => `<div class="metric ${cls}"><small>${k}</small><b>${val}</b><em>${esc(sub)}</em></div>`).join('');

  $('storagePlan').innerHTML = c.storagePlan.placements.map(p => {
    const pct = p.total ? Math.round(100 * p.assigned / p.total) : 100;
    return `<div class="plan-row"><span style="min-width:96px">${esc(p.label)} ${p.assigned}/${p.total}</span><div class="bar"><i style="width:${pct}%"></i></div><span class="state ${p.ok ? '' : 'bad'}">${p.ok ? '已规划' : '空间不足'}</span></div>${p.reason && !p.ok ? `<div style="font-size:10px;color:var(--err);padding-left:4px">${esc(p.reason)}</div>` : ''}`;
  }).join('') || '<div class="plan-row" style="color:var(--muted)">未指定具体收纳物品</div>';

  $('checks').innerHTML = v.items.map(i => `<div class="check-row ${i.severity}"><span class="mark">${i.ok ? '✓' : i.severity === 'warning' ? '!' : '×'}</span><div><b>${esc(i.name)}</b><span class="detail">${esc(i.detail)}</span></div></div>`).join('');
}

function tableHTML(head, rows) {
  return `<div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderDeliver() {
  const c = state.current; if (!c) return;
  const n = c.nesting, con = c.connectors, asm = c.assembly, mfg = c.mfg;
  $('deliverSummary').innerHTML = [
    ['标准板', `<b>${n.sheetCount}</b> 张`],
    ['利用率', `<b>${(n.utilization * 100).toFixed(1)}%</b>`],
    ['连接件', `<b>${con.total}</b> 个`],
    ['装配', `<b>${asm.totalSteps}</b> 步 · ${fmt(asm.totalMinutes)} 分钟`],
    ['板材采购', `<b>¥${fmt(mfg.sheetCost)}</b>`],
    ['封边', `<b>¥${fmt(mfg.edgeBandingCost)}</b>`],
    ['五金', `<b>¥${fmt(mfg.connectorCost)}</b>`],
    ['人工', `<b>¥${fmt(mfg.laborCost)}</b>`],
    ['制造合计', `<b>¥${fmt(mfg.total)}</b>`]
  ].map(([k, v]) => `<span class="stat-chip">${k} ${v}</span>`).join('');

  const body = $('deliverBody');
  if (state.deliverTab === 'nesting') {
    const sheets = n.sheets.map(s => `<div class="sheet-row"><span>${esc(s.id)} · ${s.thickness}mm ${esc(s.material)}</span><b>${(s.utilization * 100).toFixed(1)}%</b></div>`).join('');
    body.innerHTML = `<div class="nesting-wrap"><div class="svg-frame">${exportNestingSVG(n, state.req || state.classic.req)}</div><div><div class="mini-title">逐张板材利用率</div><div class="sheet-list">${sheets}</div><p class="disclaimer">按 2440×1220mm 标准板、4mm 锯缝，同厚度同材料分组排料；利用率与制造成本实时联动。</p></div></div>`;
  } else if (state.deliverTab === 'assembly') {
    const controls = `<div class="assembly-controls">
      <button type="button" id="playAsm">▶ 播放装配动画</button>
      <button type="button" id="prevAsm">← 上一步</button>
      <button type="button" id="nextAsm">下一步 →</button>
      <button type="button" id="resetAsm">显示全部</button>
      <span class="stat-chip" id="asmStatus">第 0 / ${asm.totalSteps} 步</span>
    </div>`;
    const steps = asm.steps.map((s, i) => `<div class="assembly-step ${i === state.assemblyStep ? 'active' : ''}" data-step="${i}">
      <span class="num">${s.step}</span><div><b>${esc(s.title)}</b> <small>· ${esc(s.tool || '')} · ${fmt(s.durationMin)} 分钟 · 板件 ${s.parts.length} 块 / 连接件 ${s.connectors.length} 个</small><small>${esc(s.instruction)}</small></div></div>`).join('');
    body.innerHTML = controls + `<div class="assembly-steps">${steps}</div>`;
    $('playAsm').onclick = toggleAnimation;
    $('prevAsm').onclick = () => setAssemblyStep(state.assemblyStep - 1);
    $('nextAsm').onclick = () => setAssemblyStep(state.assemblyStep + 1);
    $('resetAsm').onclick = () => { stopAnimation(); setAssemblyStep(-1); };
    body.querySelectorAll('[data-step]').forEach(r => r.onclick = () => { stopAnimation(); setAssemblyStep(Number(r.dataset.step)); });
  } else if (state.deliverTab === 'connectors') {
    const rows = con.connectors.map(x => [x.id, x.type, x.partA, x.partB, fmt(x.x), fmt(x.y), fmt(x.z), x.spec]).slice(0, 120);
    const summary = Object.entries(con.summary || {}).filter(([, v]) => typeof v === 'number' && v > 0).map(([k, v]) => `<span class="stat-chip">${esc(k)} <b>${v}</b></span>`).join('');
    body.innerHTML = `<div class="deliver-summary">${summary}</div>` + tableHTML(['编号', '类型', '板件 A', '板件 B', 'X(mm)', 'Y(mm)', 'Z(mm)', '规格'], rows) +
      `<p class="disclaimer">依据真实板件相邻关系与 32mm 系统孔位规则生成；共 ${con.total} 个连接件，表中显示前 120 条，完整清单可下载 CSV。</p>`;
  } else {
    body.innerHTML = `<div class="export-row">
      <button type="button" class="secondary" id="dlStl">↓ STL 三维模型</button>
      <button type="button" class="secondary" id="dlBom">↓ BOM 板件 CSV</button>
      <button type="button" class="secondary" id="dlCut">↓ 切割清单 CSV</button>
      <button type="button" class="secondary" id="dlNest">↓ 排料图 SVG</button>
      <button type="button" class="secondary" id="dlConn">↓ 连接件孔位 CSV</button>
      <button type="button" class="secondary" id="dlAsm">↓ 装配步骤 JSON</button>
      <button type="button" class="secondary" id="dlDrill">↓ 32mm 孔位图 SVG</button>
      <button type="button" class="secondary" id="dlDim">↓ 正侧视尺寸图 SVG</button>
      <button type="button" class="secondary" id="dlReport">↓ 制造说明书 HTML</button>
      <button type="button" class="primary" id="dlArchive">↓ 设计档案 JSON</button>
    </div>
    <div class="mini-title">板件明细（当前选中方案真实几何）</div>
    ${tableHTML(['板件名称', '宽 × 高 × 深（mm）', '材料', '数量', '展开面积(m²)'],
      c.bom.map(p => [p.name, `${fmt(p.w)} × ${fmt(p.h)} × ${fmt(p.d)}`, p.material, p.quantity, (p.w * p.h / 1e6 * p.quantity).toFixed(3)]))}
    <p class="disclaimer">所有文件均从当前方案的真实板件几何、排料与装配结果生成；价格、挠度与工时为课程概念设计代理模型，制造前需工程复核。</p>`;
    const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
    const req = state.req || state.classic.req;
    on('dlStl', () => download('FurniMind-模型.stl', exportSTL(c.parts), 'model/stl'));
    on('dlBom', () => download('FurniMind-BOM.csv', exportBOM(c.bom), 'text/csv;charset=utf-8'));
    on('dlCut', () => download('FurniMind-切割清单.csv', exportCutList(c.bom, req, c.design), 'text/csv;charset=utf-8'));
    on('dlNest', () => download('FurniMind-排料图.svg', exportNestingSVG(n, req), 'image/svg+xml'));
    on('dlConn', () => download('FurniMind-连接件孔位.csv', exportConnectorCSV(con), 'text/csv;charset=utf-8'));
    on('dlAsm', () => download('FurniMind-装配步骤.json', exportAssemblyJSON(asm), 'application/json'));
    on('dlDrill', () => download('FurniMind-32mm孔位图.svg', exportDrillingSVG(c.parts, req, c.design), 'image/svg+xml'));
    on('dlDim', () => download('FurniMind-尺寸图.svg', exportSVG(c.parts, req), 'image/svg+xml'));
    on('dlReport', () => download('FurniMind-制造说明书.html', exportManufacturingReportHTML(req, c.design,
      { metrics: c.metrics, verification: c.verification, parts: c.parts, nesting: n, connectors: con, assembly: asm, mfg }), 'text/html;charset=utf-8'));
    on('dlArchive', () => download('FurniMind-设计档案.json', projectArchive(), 'application/json'));
  }
  updateAssemblyBadge();
}

function projectArchive() {
  const req = state.mode === 'v3' ? state.req : state.classic.req;
  return JSON.stringify({
    version: '3.0', generatedAt: new Date().toISOString(), mode: state.mode, request: req,
    selected: state.mode === 'v3' ? state.plans[state.selected]?.name : `候选 ${state.classic.selected + 1}`,
    designs: state.mode === 'v3' ? state.plans.map(p => ({ name: p.name, layout: p.layout, design: p.design, metrics: p.metrics, verification: p.verification })) : state.classic.outcome.solutions,
    manufacturing: state.current ? {
      parts: state.current.parts, bom: state.current.bom,
      nesting: state.current.nesting, connectors: state.current.connectors,
      assembly: state.current.assembly, cost: state.current.mfg
    } : null,
    logs: state.logs
  }, null, 2);
}

/* ---------- 装配动画 ---------- */
function setAssemblyStep(step) {
  const asm = state.current?.assembly; if (!asm) return;
  state.assemblyStep = step >= asm.steps.length ? -1 : step;
  document.querySelectorAll('.assembly-step').forEach((r, i) => r.classList.toggle('active', i === state.assemblyStep));
  const st = $('asmStatus'); if (st) st.textContent = `第 ${Math.max(0, state.assemblyStep + 1)} / ${asm.totalSteps} 步`;
  updateAssemblyBadge(); draw();
}
function updateAssemblyBadge() {
  const b = $('assemblyBadge'), asm = state.current?.assembly;
  if (!asm || state.assemblyStep < 0 || !asm.steps[state.assemblyStep]) { if (b) b.hidden = true; return; }
  const s = asm.steps[state.assemblyStep];
  b.hidden = false;
  b.textContent = `装配 ${s.step}/${asm.totalSteps} · ${s.title}（本步高亮 ${s.parts.length} 块板件）`;
}
function toggleAnimation() {
  if (state.assemblyTimer) { stopAnimation(); return; }
  if (!state.current?.assembly?.steps.length) return;
  $('deliverTabs').querySelector('[data-tab="assembly"]').click();
  setAssemblyStep(0);
  state.assemblyTimer = setInterval(() => {
    const next = state.assemblyStep + 1;
    if (next >= state.current.assembly.steps.length) { stopAnimation(); return; }
    setAssemblyStep(next);
  }, 1100);
  $('playAsm').textContent = '⏸ 暂停动画';
}
function stopAnimation() {
  if (state.assemblyTimer) { clearInterval(state.assemblyTimer); state.assemblyTimer = null; }
  const b = $('playAsm'); if (b) b.textContent = '▶ 播放装配动画';
}

/* ---------- 三维渲染 ---------- */
function initCanvas() {
  const c = $('model');
  let drag = false, lx = 0, ly = 0;
  c.addEventListener('pointerdown', e => { drag = true; lx = e.clientX; ly = e.clientY; c.setPointerCapture(e.pointerId); });
  c.addEventListener('pointermove', e => {
    if (!drag) return;
    state.yaw += (e.clientX - lx) * 0.008;
    state.pitch = Math.max(-0.25, Math.min(1.15, state.pitch + (e.clientY - ly) * 0.006));
    lx = e.clientX; ly = e.clientY; draw();
  });
  c.addEventListener('pointerup', () => drag = false);
  c.addEventListener('wheel', e => { e.preventDefault(); state.zoom = Math.max(0.55, Math.min(2.2, state.zoom * (e.deltaY > 0 ? 0.92 : 1.08))); draw(); }, { passive: false });
  window.addEventListener('resize', draw);
}

function draw() {
  const c = $('model'); if (!c) return;
  const rect = c.getBoundingClientRect(); if (!rect.width) return;
  const dpr = window.devicePixelRatio || 1;
  c.width = rect.width * dpr; c.height = rect.height * dpr;
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width, h = rect.height;
  ctx.clearRect(0, 0, w, h);
  const pal = FINISHES[state.finish] || FINISHES['原木'];
  ctx.fillStyle = pal.wall; ctx.fillRect(0, 0, w, h);
  const cur = state.current, req = state.mode === 'v3' ? state.req : state.classic.req;
  if (!cur || !req) return;

  const W = req.width, H = req.height, D = req.depth;
  const scale = Math.min(w / (W * 1.55), h / (H * 1.42)) * state.zoom;
  const cx = w / 2, cy = h * 0.56;
  const yaw = state.view === 'front' ? 0 : state.yaw;
  const pitch = state.view === 'front' ? 0.02 : state.pitch;
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw), cosP = Math.cos(pitch), sinP = Math.sin(pitch);
  const P = (x, y, z) => {
    const x1 = x * cosY - z * sinY, z1 = x * sinY + z * cosY;
    const y2 = y * cosP - z1 * sinP, z2 = y * sinP + z1 * cosP;
    const persp = 1 + z2 / 9000;
    return [cx + x1 * scale * persp, cy - y2 * scale * persp, z2];
  };

  // 背景墙面与地面的柔和渐变 + 柜体背后的环境遮蔽与落地投影
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, 'rgba(255,255,255,.62)'); bgGrad.addColorStop(1, 'rgba(232,226,214,.28)');
  const wall = [P(-W * .82, 0, -D / 2 - 6), P(W * .82, 0, -D / 2 - 6), P(W * .82, H * 1.08, -D / 2 - 6), P(-W * .82, H * 1.08, -D / 2 - 6)];
  ctx.fillStyle = bgGrad; ctx.strokeStyle = 'rgba(205,198,184,.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); wall.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke();
  const floor = [P(-W * .82, 0, -D / 2 - 6), P(W * .82, 0, -D / 2 - 6), P(W * .82, 0, D * 1.5), P(-W * .82, 0, D * 1.5)];
  const flGrad = ctx.createLinearGradient(0, P(0, 0, -D / 2)[1], 0, P(0, 0, D * 1.5)[1]);
  flGrad.addColorStop(0, 'rgba(206,198,184,.30)'); flGrad.addColorStop(1, 'rgba(206,198,184,.04)');
  ctx.fillStyle = flGrad;
  ctx.beginPath(); floor.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill();
  const wallShadow = P(0, H * .48, -D / 2 - 5), oc = ctx.createRadialGradient(wallShadow[0], wallShadow[1], 10, wallShadow[0], wallShadow[1], W * scale * .72);
  oc.addColorStop(0, 'rgba(80,68,52,.16)'); oc.addColorStop(1, 'rgba(80,68,52,0)');
  ctx.fillStyle = oc; ctx.beginPath(); ctx.arc(wallShadow[0], wallShadow[1], W * scale * .72, 0, Math.PI * 2); ctx.fill();
  const sh0 = P(0, 1, D * .35), shR = Math.max(24, W * scale * .62);
  ctx.save(); ctx.translate(sh0[0], sh0[1]); ctx.scale(1, 0.34);
  const shadow = ctx.createRadialGradient(0, 0, 6, 0, 0, shR);
  shadow.addColorStop(0, 'rgba(56,48,36,.26)'); shadow.addColorStop(.55, 'rgba(56,48,36,.10)'); shadow.addColorStop(1, 'rgba(56,48,36,0)');
  ctx.fillStyle = shadow; ctx.beginPath(); ctx.arc(0, 0, shR, 0, Math.PI * 2); ctx.fill(); ctx.restore();

  if (state.showHuman) {
    const hh = state.mode === 'v3' ? (state.req.userHeight || 170) * 10 : 1700;
    const hx = -W / 2 - 220, hz = D / 2 + 120;
    const base = P(hx, 0, hz), head = P(hx, hh, hz), shoulder = P(hx, hh * 0.82, hz), hip = P(hx, hh * 0.53, hz);
    ctx.strokeStyle = '#9aa9a1'; ctx.lineWidth = 1.4; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(head[0], head[1]); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(head[0], head[1] + 55 * scale * state.zoom, 52 * scale * state.zoom, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#7c8e84'; ctx.font = '10px sans-serif';
    ctx.fillText(`${hh / 10} cm`, head[0] - 22, head[1] - 4);
    ctx.fillStyle = 'rgba(160,175,166,.22)'; ctx.strokeStyle = 'rgba(120,140,130,.45)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(shoulder[0] - 110 * scale * state.zoom, shoulder[1]); ctx.lineTo(shoulder[0] + 110 * scale * state.zoom, shoulder[1]);
    ctx.lineTo(hip[0] + 75 * scale * state.zoom, hip[1]); ctx.lineTo(hip[0] - 75 * scale * state.zoom, hip[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
    if (state.mode === 'v3' && state.req.ergonomics) {
      const lo = P(hx - 60, state.req.ergonomics.comfortableShelfMin, hz), hi = P(hx - 60, state.req.ergonomics.comfortableShelfMax, hz);
      ctx.strokeStyle = '#8bb89e'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(lo[0], lo[1]); ctx.lineTo(hi[0], hi[1]); ctx.stroke();
      ctx.fillStyle = '#4f826a'; ctx.font = '9.5px sans-serif';
      ctx.fillText('舒适取物区', Math.min(lo[0], hi[0]) - 52, (lo[1] + hi[1]) / 2);
    }
  }

  let allowed = null, highlight = null;
  const asm = cur.assembly;
  if (state.assemblyStep >= 0 && asm?.steps[state.assemblyStep]) {
    allowed = new Set();
    for (let i = 0; i <= state.assemblyStep; i++) asm.steps[i].parts.forEach(id => allowed.add(id));
    highlight = new Set(asm.steps[state.assemblyStep].parts);
  }

  const design = cur.design;
  const bays = Math.max(1, design?.bays || 1);
  const t = design?.thickness || 18;
  const clear = (W - (bays + 1) * t) / bays;
  const bayCenter = i => -W / 2 + t + clear / 2 + i * (clear + t);
  const deskPart = cur.parts.find(p => p.name === '桌板');
  const deskBay = deskPart ? Math.round((deskPart.x - (-W / 2 + t + clear / 2)) / (clear + t)) : -1;
  const deskY = deskPart ? deskPart.y + deskPart.h / 2 : null;
  const sceneActive = state.showScene && state.assemblyStep < 0 && state.view !== 'explode';

  const parts = cur.parts.filter(p => !allowed || allowed.has(p.id));
  const faces = [];
  const shade = (rgb, k) => `rgb(${rgb.map(v => Math.round(Math.min(255, Math.max(0, v * k)))).join(',')})`;
  const hash = s => { let v = 0; for (const ch of String(s || '')) v = (v * 31 + ch.charCodeAt(0)) | 0; return Math.abs(v); };
  // 方向光（左上前方）+ 辅助补光，计算每个面的真实明暗
  const LIGHT = [-0.45, 0.92, 0.72], FILL = [0.72, 0.18, 0.35];
  const FACE_NORMALS = { front: [0, 0, 1], top: [0, 1, 0], right: [1, 0, 0], left: [-1, 0, 0], bottom: [0, -1, 0] };
  const lightK = dir => {
    const n = FACE_NORMALS[dir] || FACE_NORMALS.front;
    const dl = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
    const df = n[0] * FILL[0] + n[1] * FILL[1] + n[2] * FILL[2];
    return Math.max(0.62, Math.min(1.14, 0.60 + 0.42 * Math.max(0, dl) + 0.10 * Math.max(0, df)));
  };
  const pushBox = (x, y, z, bw, bh, bd, rgb, opts = {}) => {
    const x0 = x - bw / 2, x1 = x + bw / 2, y0 = y - bh / 2, y1 = y + bh / 2, z0 = z - bd / 2, z1 = z + bd / 2;
    let rot = null;
    if (opts.rotY) {
      const a = opts.rotY.angle, ca = Math.cos(a), sa = Math.sin(a), px = opts.rotY.px, pz = opts.rotY.pz;
      rot = q => { const dx = q[0] - px, dz = q[2] - pz; return [px + dx * ca - dz * sa, q[1], pz + dx * sa + dz * ca]; };
    }
    const T = rot || (q => q);
    const faceList = [
      { pts: [[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]], dir: 'front' },
      { pts: [[x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]], dir: 'top' },
      { pts: [[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1]], dir: 'right' },
      { pts: [[x0,y0,z0],[x0,y1,z0],[x0,y1,z1],[x0,y0,z1]], dir: 'left' },
      { pts: [[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]], dir: 'bottom' }
    ];
    for (const f of faceList) {
      if (state.view === 'front' && f.dir !== 'front') continue;
      const pr = f.pts.map(q => P(...T(q)));
      faces.push({ pr, depth: pr.reduce((s, q) => s + q[2], 0) / 4,
        fill: shade(rgb, lightK(f.dir)), p: opts.p || null, dir: f.dir,
        hl: !!opts.hl, item: !!opts.item, stroke: opts.stroke, detail: opts.detail || '' });
    }
  };
  for (const p of parts) {
    let x = p.x, y = p.y, z = p.z;
    if (state.view === 'explode') {
      const bay = Math.round((x + W / 2) / (W / Math.max(1, cur.design.bays || 2)));
      x += (bay - (cur.design.bays - 1) / 2) * 130;
      z += (y / H) * 160;
    }
    const isDesk = p.name === '桌板', isDoor = p.name === '柜门' || p.name === '衣柜门';
    const isDrawer = p.name === '抽屉面板';
    const base = isDesk ? [pal.dark[0] * .80, pal.dark[1] * .74, pal.dark[2] * .68] :
      isDoor || isDrawer ? [pal.face[0] * .95, pal.face[1] * .95, pal.face[2] * .94] :
      p.name === '背板' ? [pal.dark[0] * .92, pal.dark[1] * .92, pal.dark[2] * .92] :
      p.name === '挂衣杆' ? [172, 178, 182] : pal.face;
    let rotY = null;
    if (isDoor && state.doorOpen && state.view !== 'explode' && state.assemblyStep < 0) {
      const hingeLeft = hash(p.id) % 2 === 0;
      rotY = { angle: hingeLeft ? state.doorOpen : -state.doorOpen,
        px: hingeLeft ? x - p.w / 2 : x + p.w / 2, pz: D / 2 };
    }
    pushBox(x, y, z, p.w, p.h, p.d, base, {
      p, hl: highlight?.has(p.id), rotY,
      stroke: isDesk ? 'rgba(88,60,32,.65)' : null,
      detail: isDoor || isDrawer ? 'panel' : ''
    });
  }

  if (sceneActive && deskPart && deskBay >= 0) {
    const bx = bayCenter(deskBay), left = bx - clear / 2, right = bx + clear / 2;
    const knee = [P(left + 24, 0, -D / 2 + 8), P(right - 24, 0, -D / 2 + 8),
      P(right - 24, deskY - deskPart.h, -D / 2 + 8), P(left + 24, deskY - deskPart.h, -D / 2 + 8)];
    ctx.fillStyle = 'rgba(74,150,112,.08)'; ctx.strokeStyle = 'rgba(74,150,112,.65)';
    ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
    ctx.beginPath(); knee.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    const kp = P(bx, Math.min(300, deskY * .42), -D / 2 + 10);
    ctx.fillStyle = '#4c8067'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('腿部活动空间', kp[0], kp[1]); ctx.textAlign = 'left';

    const chairZ = D / 2 + 255, seatY = Math.max(420, Math.round(deskY * .6));
    const chairRgb = [128, 140, 146], legRgb = [92, 100, 106];
    pushBox(bx, seatY, chairZ, 400, 40, 380, chairRgb, { item: true });
    pushBox(bx, seatY + 165, chairZ + 170, 380, 290, 34, chairRgb, { item: true });
    for (const dx of [-180, 180]) for (const dz of [-165, 165])
      pushBox(bx + dx, seatY / 2 - 10, chairZ + dz, 36, Math.max(100, seatY - 20), 36, legRgb, { item: true });
  }

  const ITEM_RGB = {
    book: [176, 86, 72], laptop: [68, 78, 90], monitor: [56, 64, 74], desktop: [80, 86, 92],
    box: [194, 168, 130], printer: [222, 222, 216], plant: [88, 146, 96], file: [96, 124, 142],
    figure: [206, 138, 120], keyboard: [88, 94, 102]
  };
  const BOOK_COLORS = [[176,86,72],[96,126,148],[196,152,88],[104,138,112],[142,108,140]];
  if (sceneActive && cur.storagePlan?.placements?.length) {
    const zFront = D / 2 - (design?.backPanel ? 6 : 0);
    const occupied = new Map();
    for (const place of cur.storagePlan.placements) {
      const slots = place.slots?.length ? place.slots :
        (place.ok ? [{ bay: place.bay, shelfY: place.shelfY, count: place.assigned }] : []);
      for (const slot of slots) {
        if (!place.ok || slot.count <= 0) continue;
        const key = `${slot.bay}/${Math.round(slot.shelfY)}`;
        let x = occupied.get(key) ?? (bayCenter(slot.bay) - clear / 2 + 28);
        const limitX = bayCenter(slot.bay) + clear / 2 - 24;
        const spec = ITEM_CATALOG[place.kind] || { w: 200, h: 200, d: 180 };
        const rgb = ITEM_RGB[place.kind] || [150, 150, 150];
        const baseY = slot.shelfY;
        if (place.kind === 'book') {
          const unitW = Math.max(22, Math.min(spec.w, spec.d));
          const fit = Math.max(0, Math.min(slot.count, Math.floor((limitX - x) / (unitW + 1))));
          for (let k = 0; k < fit; k++) {
            pushBox(x + unitW / 2, baseY + spec.h / 2, zFront - 92, unitW, spec.h, 150, BOOK_COLORS[k % BOOK_COLORS.length], { item: true });
            x += unitW + 1;
          }
        } else {
          const span = Math.min(spec.w, clear - 56);
          if (span < 60) continue;
          const z = zFront - 25 - Math.min(spec.d, 320) / 2;
          const fit = Math.max(0, Math.min(slot.count, Math.max(1, Math.floor((limitX - x) / (span + 20)))));
          for (let k = 0; k < fit; k++) {
            const cx = x + span / 2;
            if (place.kind === 'laptop') {
              pushBox(cx, baseY + 9, z + 40, 360, 18, 240, rgb, { item: true });
              pushBox(cx, baseY + 125, z - 80, 360, 230, 12, rgb, { item: true, stroke: 'rgba(210,225,235,.55)' });
            } else if (place.kind === 'monitor') {
              pushBox(cx, baseY + 55, z - 60, 70, 110, 60, rgb, { item: true });
              pushBox(cx, baseY + 290, z - 60, Math.min(610, span), 360, 24, rgb, { item: true, stroke: 'rgba(190,215,230,.5)' });
            } else if (place.kind === 'plant') {
              pushBox(cx, baseY + 85, z, 170, 170, 170, [174,126,92], { item: true });
              pushBox(cx, baseY + 265, z, 200, 200, 200, rgb, { item: true });
            } else {
              pushBox(cx, baseY + spec.h / 2, z, span, spec.h, Math.min(spec.d, 320), rgb, { item: true });
            }
            x += span + 20;
          }
        }
        occupied.set(key, x + 16);
      }
    }
  } else if (sceneActive && deskPart && deskBay >= 0 && !cur.storagePlan) {
    const zFront = D / 2 - (design?.backPanel ? 6 : 0);
    pushBox(bayCenter(deskBay), deskY + 9, zFront - 160, 360, 18, 240, [68, 78, 90], { item: true });
    pushBox(bayCenter(deskBay), deskY + 125, zFront - 280, 360, 230, 12, [68, 78, 90], { item: true });
  }

  // 画家算法：先画远面（z2 小），后画近面（z2 大），否则背板会盖住前层板
  faces.sort((a, b) => a.depth - b.depth);
  for (const f of faces) {
    ctx.beginPath(); f.pr.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath();
    ctx.fillStyle = f.hl ? '#e8b96b' : f.fill; ctx.fill();
    ctx.strokeStyle = f.hl ? '#9b6224' : (f.stroke || (f.item ? 'rgba(45,55,60,.34)' : 'rgba(70,58,44,.30)'));
    ctx.lineWidth = f.hl ? 1.5 : .7; ctx.stroke();
    if (!f.item && f.p && state.view !== 'front' && !f.hl) {
      const seed = hash(f.p.id + f.dir);
      const a = f.pr[0], b = f.pr[1], d = f.pr[3], c2 = f.pr[2];
      const bw = Math.hypot(b[0] - a[0], b[1] - a[1]), bh = Math.hypot(d[0] - a[0], d[1] - a[1]);
      if (bw > 8 && bh > 4) {
        ctx.save(); ctx.clip();
        const vertical = f.p.h > f.p.w * 2.2 && f.dir === 'front';
        const span = vertical ? bw : bh;
        const lines = Math.min(18, Math.max(4, Math.round(span / 9)));
        ctx.strokeStyle = `rgba(${pal.grain.join(',')},.13)`; ctx.lineWidth = .55;
        for (let k = 0; k < lines; k++) {
          const pos = (k + .35 + ((seed >> k) & 7) / 24) / lines;
          const wobble = Math.sin(seed * .13 + k * 1.7) * .012;
          ctx.beginPath();
          for (let s = 0; s <= 8; s++) {
            const u = s / 8, shift = Math.max(0, Math.min(1, pos + wobble * Math.sin(u * Math.PI)));
            const px = vertical ? a[0] + (b[0] - a[0]) * shift + (d[0] - a[0]) * u : a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * shift;
            const py = vertical ? a[1] + (b[1] - a[1]) * shift + (d[1] - a[1]) * u : a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * shift;
            s ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
          }
          ctx.stroke();
        }
        // 前缘封边高光与接缝阴影
        if (f.dir === 'front' && bh < 22) {
          ctx.strokeStyle = 'rgba(255,250,238,.52)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a[0], a[1] + 1); ctx.lineTo(b[0], b[1] + 1); ctx.stroke();
          ctx.strokeStyle = 'rgba(80,58,36,.28)'; ctx.lineWidth = .8;
          ctx.beginPath(); ctx.moveTo(d[0], d[1] - 1); ctx.lineTo(c2[0], c2[1] - 1); ctx.stroke();
        }
        // 柜门/抽屉面板凹框造型线
        if (f.detail === 'panel' && bw > 40 && bh > 40) {
          const lerp = (q1, q2, u) => [q1[0] + (q2[0] - q1[0]) * u, q1[1] + (q2[1] - q1[1]) * u];
          const i0 = .12, i1 = .88;
          const p0 = lerp(lerp(a, b, i0), lerp(d, c2, i0), i0);
          const p1 = lerp(lerp(a, b, i1), lerp(d, c2, i1), i0);
          const p2 = lerp(lerp(a, b, i1), lerp(d, c2, i1), i1);
          const p3 = lerp(lerp(a, b, i0), lerp(d, c2, i0), i1);
          ctx.strokeStyle = 'rgba(90,64,38,.30)'; ctx.lineWidth = 1;
          ctx.beginPath(); [p0, p1, p2, p3].forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
          ctx.closePath(); ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // 五金与螺丝：按真实连接件坐标绘制三合一偏心轮、自攻螺丝、铰链、滑轨，
  // 以及层板托销与柜门/抽屉拉手（32mm 系统孔位透视）
  if (state.showHardware && state.assemblyStep < 0 && state.view !== 'explode') {
    const frontLimit = D / 2 - 75;
    const hwList = (cur.connectors?.connectors || []).filter(c => c.z >= frontLimit || c.type === '铰链' || c.type === '滑轨');
    const dot = (x, y, z, kind) => {
      const q = P(x, y, z);
      const r = Math.max(1.7, Math.min(4.0, 10 * scale * (1 + q[2] / 9000)));
      ctx.save();
      ctx.fillStyle = 'rgba(35,40,44,.45)'; ctx.beginPath(); ctx.arc(q[0] + .5, q[1] + .6, r + .4, 0, Math.PI * 2); ctx.fill();
      if (kind === '三合一连接件') {
        ctx.fillStyle = '#cbd2d6'; ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#5b666c'; ctx.lineWidth = .7; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(q[0] - r * .55, q[1]); ctx.lineTo(q[0] + r * .55, q[1]); ctx.stroke();
      } else if (kind === '铰链') {
        ctx.fillStyle = '#9aa6ad'; ctx.fillRect(q[0] - r, q[1] - r * 1.3, r * 2, r * 2.6);
        ctx.fillStyle = '#eef2f3'; ctx.beginPath(); ctx.arc(q[0], q[1], r * .5, 0, Math.PI * 2); ctx.fill();
      } else if (kind === '滑轨') {
        ctx.fillStyle = '#a6b0b5'; ctx.fillRect(q[0] - r * 1.4, q[1] - r * .4, r * 2.8, r * .8);
      } else {
        ctx.fillStyle = '#bcc4c8'; ctx.beginPath(); ctx.arc(q[0], q[1], r * .8, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#4a5458'; ctx.lineWidth = .65;
        ctx.beginPath();
        ctx.moveTo(q[0] - r * .42, q[1] - r * .42); ctx.lineTo(q[0] + r * .42, q[1] + r * .42);
        ctx.moveTo(q[0] + r * .42, q[1] - r * .42); ctx.lineTo(q[0] - r * .42, q[1] + r * .42);
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const c of hwList) dot(c.x, c.y, c.z, c.type);
    for (const p of cur.parts) {
      if (p.name !== '层板' && p.name !== '桌板') continue;
      const py = p.y - p.h / 2 - 5;
      dot(p.x - p.w / 2 - t / 2, py, D / 2 - 1, '自攻螺丝');
      dot(p.x + p.w / 2 + t / 2, py, D / 2 - 1, '自攻螺丝');
    }
    for (const p of cur.parts) {
      const isDoor = p.name === '柜门' || p.name === '衣柜门', isDrawer = p.name === '抽屉面板';
      if (!isDoor && !isDrawer) continue;
      let hx = p.x, hy = p.y, hz = p.z + p.d / 2 + 14;
      if (isDoor && state.doorOpen && state.view !== 'explode') {
        const hingeLeft = hash(p.id) % 2 === 0;
        const angle = hingeLeft ? state.doorOpen : -state.doorOpen;
        const px = hingeLeft ? p.x - p.w / 2 : p.x + p.w / 2, pz = D / 2;
        const bx = hingeLeft ? p.x + p.w / 2 - 75 : p.x - p.w / 2 + 75, bz = p.z + p.d / 2 + 14;
        const bdx = bx - px, bdz = bz - pz, ca = Math.cos(angle), sa = Math.sin(angle);
        hx = px + bdx * ca - bdz * sa; hz = pz + bdx * sa + bdz * ca;
      }
      const half = isDrawer ? 78 : 6;
      const a = P(hx - half, hy, hz), b = P(hx + half, hy, hz);
      ctx.strokeStyle = 'rgba(48,56,62,.65)'; ctx.lineWidth = Math.max(2.2, 5.5 * scale); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.strokeStyle = '#dde4e7'; ctx.lineWidth = Math.max(1.1, 3 * scale);
      ctx.beginPath(); ctx.moveTo(a[0], a[1] - .6); ctx.lineTo(b[0], b[1] - .6); ctx.stroke();
      ctx.lineCap = 'butt';
    }
  }
  if (sceneActive && deskPart && deskBay >= 0) {
    const anchor = P(bayCenter(deskBay) + clear / 2, deskY, D / 2);
    const tag = P(W / 2 + 120, deskY + 90, D / 2 + 40);
    const txt = `书桌区 · ${Math.round(deskY)}mm`;
    ctx.strokeStyle = 'rgba(45,106,80,.75)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(anchor[0], anchor[1]); ctx.lineTo(tag[0], tag[1]); ctx.stroke();
    ctx.font = 'bold 10.5px sans-serif';
    const tw = ctx.measureText(txt).width + 14;
    ctx.fillStyle = 'rgba(45,106,80,.92)';
    ctx.beginPath(); ctx.roundRect(tag[0], tag[1] - 12, tw, 20, 10); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, tag[0] + tw / 2, tag[1] + 2);
    ctx.textAlign = 'left';
  }

  if (state.showDims) {
    const d1 = P(-W / 2, H + 90, 0), d2 = P(W / 2, H + 90, 0), d3 = P(-W / 2 - 140, 0, 0), d4 = P(-W / 2 - 140, H, 0);
    const line = (a, b, text) => {
      ctx.strokeStyle = '#6f8278'; ctx.fillStyle = '#4b6156'; ctx.lineWidth = 1; ctx.font = '11px sans-serif';
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.fillText(text, (a[0] + b[0]) / 2 - 22, (a[1] + b[1]) / 2 - 5);
    };
    line(d1, d2, W + ' mm'); line(d3, d4, H + ' mm');
    const desk = cur.parts.find(p => p.name === '桌板');
    if (desk) {
      const dd = P(-W / 2 - 65, desk.y + desk.h / 2, 0);
      ctx.fillStyle = '#2d6a50'; ctx.font = 'bold 10.5px sans-serif';
      ctx.fillText(`桌面 ${Math.round(desk.y + desk.h / 2)}mm`, dd[0] - 65, dd[1]);
    }
  }
}

/* ---------- 运行与事件 ---------- */
function run() {
  state.logs = [];
  const req = syncFormToReq();
  state.req = req;
  try {
    if (state.mode === 'classic') {
      const out = optimize(req);
      state.classic = { req, outcome: out, selected: 0 };
      renderParsed(req);
      log('需求分析 Agent', `结构化约束：${req.width}×${req.height}×${req.depth} mm；预算 ¥${req.budget}`);
      out.logs.forEach(l => log(l.agent, l.message));
      renderLayouts(); selectClassic();
      notice(`经典模式完成：${out.solutions.filter(s => s.feasible).length}/${out.solutions.length} 个可行候选。`);
    } else {
      const plans = generateLayouts(req);
      state.plans = plans; state.selected = 0;
      renderParsed(req);
      log('需求理解 Agent', `身高 ${req.userHeight}cm → 桌面高 ${req.ergonomics.deskHeight}mm；舒适取物区 ${req.ergonomics.comfortableShelfMin}–${req.ergonomics.comfortableShelfMax}mm`);
      log('物品规划 Agent', `${req.items.map(i => i.label + '×' + i.count).join('、') || '未指定物品'}，按真实尺寸逐层装箱`);
      log('设计评估 Agent', `生成 ${plans.length} 种布局，调用 optimize + 局部搜索，融合人体工学、物品落位与排料利用率`);
      log('工程交付 Agent', `调用真实 MaxRects 排料、相邻连接件规划、装配拓扑与制造成本模型`);
      renderLayouts(plans, plans[0]?.conflicts);
      selectPlan();
      const ok = plans.filter(p => p.feasible).length;
      notice(ok ? `已生成 ${plans.length} 种布局，${ok} 种通过全部验证，点击卡片切换。` : '未找到满足全部约束的方案，请查看冲突诊断与修复建议。');
    }
  } catch (e) {
    notice('生成失败：' + e.message);
    log('异常处理', e.message);
  }
}

function bind() {
  $('parse').onclick = doParse;
  $('run').onclick = run;
  $('examples').querySelectorAll('[data-example]').forEach(b => b.onclick = () => {
    $('examples').querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    $('intent').value = EXAMPLES[b.dataset.example];
    doParse();
  });
  $('style').querySelectorAll('button').forEach(b => b.onclick = () => {
    $('style').querySelectorAll('button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
  });
  for (const id of ['storageWeight', 'costWeight', 'stabilityWeight']) {
    $(id).oninput = () => {
      $('storageOut').textContent = $('storageWeight').value;
      $('costOut').textContent = $('costWeight').value;
      $('stabilityOut').textContent = $('stabilityWeight').value;
    };
  }
  const kind = $('itemKind');
  for (const [k, v] of Object.entries(ITEM_CATALOG)) {
    const opt = el('option', '', esc(v.label));
    opt.value = k; kind.appendChild(opt);
  }
  $('addItem').onclick = () => {
    const k = kind.value, spec = ITEM_CATALOG[k], count = Math.max(1, Number($('itemCount').value) || 1);
    const items = (state.req?.items || []).map(i => ({ ...i }));
    const found = items.find(i => i.kind === k);
    if (found) found.count += count; else items.push({ kind: k, label: spec.label, count, w: spec.w, h: spec.h, d: spec.d, unit: spec.unit || '件', orientation: spec.orientation, zone: spec.zone });
    state.req = { ...(state.req || {}), items }; renderItems(items);
  };
  $('viewMode').querySelectorAll('button').forEach(b => b.onclick = () => {
    state.view = b.dataset.view;
    $('viewMode').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    draw();
  });
  $('finishMode').querySelectorAll('button').forEach(b => b.onclick = () => {
    state.finish = b.dataset.finish;
    $('finishMode').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    draw();
  });
  $('showScene').onchange = e => { state.showScene = e.target.checked; draw(); };
  $('showHardware').onchange = e => { state.showHardware = e.target.checked; renderHardwareLegend(); draw(); };
  $('showHuman').onchange = e => { state.showHuman = e.target.checked; draw(); };
  $('showDims').onchange = e => { state.showDims = e.target.checked; draw(); };
  $('zoomIn').onclick = () => { state.zoom = Math.min(2.2, state.zoom * 1.15); draw(); };
  $('zoomOut').onclick = () => { state.zoom = Math.max(0.55, state.zoom / 1.15); draw(); };
  $('deliverTabs').querySelectorAll('button').forEach(b => b.onclick = () => {
    state.deliverTab = b.dataset.tab;
    $('deliverTabs').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
    renderDeliver();
  });
  document.querySelectorAll('.mode-switch button').forEach(b => b.onclick = () => {
    state.mode = b.dataset.mode;
    document.body.classList.toggle('classic', state.mode === 'classic');
    document.querySelectorAll('.mode-switch button').forEach(x => x.classList.toggle('active', x === b));
    $('run').innerHTML = state.mode === 'v3' ? '生成三种方案 <span>→</span>' : '生成与优化方案 <span>→</span>';
    if (state.mode === 'classic' && $('intent').value === EXAMPLES.demo) $('intent').value = '我有一面宽1800mm、高2400mm的墙，深度500mm，希望在1500元预算内设计兼顾学习、收纳和展示的组合家具。';
    if (state.mode === 'v3' && $('intent').value.includes('宽1800mm、高2400mm')) $('intent').value = EXAMPLES.demo;
    doParse(); run();
  });
  $('downloadArchive').onclick = () => download('FurniMind-设计档案.json', projectArchive(), 'application/json');
  document.querySelectorAll('.nav-step').forEach(n => n.onclick = () => $(n.dataset.anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

initCanvas();
bind();
doParse();
run();
