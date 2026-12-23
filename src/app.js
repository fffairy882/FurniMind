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
import { drawViewport, MAX_DOOR_ANGLE } from './viewport.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cn = n => ['一','二','三','四','五','六','七','八','九','十'][n - 1] || String(n);
const fmt = n => Number(n ?? 0).toLocaleString('zh-CN', { maximumFractionDigits: 1 });

const EXAMPLES = {
  demo: '我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。',
  tall: '我身高180厘米，想在2米宽、深550毫米的空间里做一个带书桌和大书架的组合家具，放电脑、显示器和40本书，喜欢现代风格，预算2600元。',
  heavy: '我身高170厘米，宽1800毫米高2400毫米深500毫米，预算2200元，要书桌和储物柜，能放80本书、2个收纳盒和一台打印机，喜欢原木色。',
  conflict: '我身高165厘米，宽1800毫米高2400毫米深500毫米，预算300元，要书桌、书架和储物柜，放电脑和30本书。',
  glasswall: '我身高175厘米，想在2.2米宽的空间里做一个现代风格的组合柜，要玻璃门展示柜、三层抽屉和书桌，放电脑、显示器和25本书，预算3200元。',
  wardrobe: '我身高170厘米，宽2400毫米高2400毫米深600毫米，预算3600元，喜欢工业风格，想要带百叶门的衣柜、电视位和三层抽屉的组合家具，放2个收纳盒和一台打印机。'
};

const FINISHES = {
  '原木': { face: [224, 186, 137], dark: [176, 132, 86], edge: [126, 91, 58], grain: [158, 116, 72], wall: '#f7f4ed', name: '原木饰面' },
  '现代': { face: [236, 234, 228], dark: [202, 199, 190], edge: [148, 147, 141], grain: [205, 203, 196], wall: '#f4f5f6', name: '暖白现代' },
  '工业': { face: [128, 134, 136], dark: [89, 95, 98], edge: [56, 62, 64], grain: [104, 110, 112], wall: '#f0f1f2', name: '深灰工业' }
};

const state = {
  mode: 'v3', req: null, plans: [], selected: 0, current: null,
  classic: { req: null, outcome: null, selected: 0 },
  view: 'iso', finish: '原木', showScene: true, showHardware: true, doorOpen: 0.58, drawerOpen: 0, showHuman: true, showDims: true,
  // 逐件开合：门板 id / 'drawer:<bay>-<seq>' → 角度(rad) 或拉出比例(0..1)
  openMap: {}, activeDoorKey: null, activeDrawerKey: null,
  yaw: -0.52, pitch: 0.28, zoom: 1, hits: [],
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
  resetOpenState(parts);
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
  resetOpenState(parts);
  document.querySelectorAll('#finishMode button').forEach(b => b.classList.toggle('active', b.dataset.finish === state.finish));
  state.assemblyStep = -1;
  $('modelTag').textContent = `${p.name} · ${parts.length} 块板件`;
  log('集成交付', `选中「${p.name}」：板件 ${parts.length} 块，标准板 ${state.current.nesting.sheetCount} 张，利用率 ${(state.current.nesting.utilization * 100).toFixed(1)}%，装配 ${state.current.assembly.totalSteps} 步`);
  renderHardwareLegend(); renderVerify(); renderDeliver(); draw();
}

function renderErgoPanel(e, userHeight) {
  const box = $('ergoPanel'); if (!box) return;
  if (!e) { box.innerHTML = '<div class="ergo-note">经典 1.0 模式按默认 170cm 基准，不含完整人体工学尺寸链。</div>'; return; }
  const cells = [
    ['身高', `${userHeight ?? 170} cm`], ['桌面高', `${e.deskHeight} mm`],
    ['座椅高', `${e.seatHeight} mm`], ['坐姿肘高', `${e.elbowHeight} mm`],
    ['坐姿眼高', `${e.sittingEyeHeight} mm`], ['显示器中心', `${e.monitorCenter} mm`],
    ['推荐视距', `${e.viewDistance} mm`], ['膝部净空', `${e.kneeClearHeight}×${e.kneeClearDepth}`],
    ['臂展取物', `${e.armReach} mm`], ['坐站交替桌面', `${e.standingDeskHeight} mm`]
  ];
  box.innerHTML = cells.map(([k, v]) => `<div class="ergo-item"><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('')
    + '<div class="ergo-zones">' + (e.zones || []).map(z =>
      `<span class="ergo-zone ${z.id === 'frequent' ? 'frequent' : ''}" title="${esc(z.advice)}">${esc(z.label)} ${z.min}–${z.max}mm</span>`).join('') + '</div>'
    + `<div class="ergo-note">${esc(e.posture?.breakInterval || '')}；${esc(e.posture?.monitorTilt || '')}；${esc((e.zones || [])[1]?.advice || '')}。</div>`;
}

function renderVerify() {
  const c = state.current; if (!c) return;
  if (c.classic) {
    renderErgoPanel(null);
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
  renderErgoPanel(state.req?.ergonomics, state.req?.userHeight);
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

/* ---------- 三维渲染与直接操作 ---------- */
const HINT_DEFAULT = '拖动空白旋转 · 拖动柜门/抽屉开合 · 滚轮缩放';
const HINT_TEXT = { door: '按住柜门拖动开合 · 单击切换全开/关闭', drawer: '按住抽屉拖动拉出/推回 · 单击切换' };

function setViewHint(text) {
  const h = $('viewHint'); if (!h) return;
  h.textContent = text || HINT_DEFAULT;
  h.classList.toggle('active', !!text);
}

/** 点是否落在拾取凸包内（含 3px 边缘容差）。 */
function hitContains(hit, x, y) {
  const poly = hit.poly;
  let sign = 0, inside = true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const cr = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(cr) < 1e-6) continue;
    if (!sign) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) { inside = false; break; }
  }
  if (inside) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
    if (Math.hypot(x - (a[0] + dx * t), y - (a[1] + dy * t)) <= 3) return true;
  }
  return false;
}

/** 命中检测：同屏重叠时取离相机最近（深度最大）的门板/抽屉面板。 */
function pickInteractive(x, y) {
  let best = null, bestDepth = -Infinity;
  for (const h of state.hits || []) {
    if (!hitContains(h, x, y)) continue;
    if (h.depth > bestDepth) { best = h; bestDepth = h.depth; }
  }
  return best;
}

const DOOR_STYLE_LABELS = { frame: '框线门', panel: '平板门', glass: '玻璃门', louver: '百叶门' };

/** 生成/切换方案时重建逐件开合状态：默认只开第一扇门，其余门与抽屉闭合，直观体现独立控制。 */
function resetOpenState(parts) {
  const doors = parts.filter(p => p.name === '柜门' || p.name === '衣柜门').map(p => p.id);
  const drawers = [...new Set(parts.filter(p => p.name === '抽屉面板').map(p => {
    const m = /^drawer-front-(\d+)-(\d+)/.exec(p.id);
    return m ? 'drawer:' + m[1] + '-' + m[2] : null;
  }).filter(Boolean))];
  const map = {};
  doors.forEach((id, i) => { map[id] = i === 0 ? 0.62 : 0; });
  drawers.forEach(k => { map[k] = 0; });
  state.openMap = map;
  state.activeDoorKey = doors[0] ?? null;
  state.activeDrawerKey = drawers[0] ?? null;
  state.doorOpen = state.activeDoorKey ? map[state.activeDoorKey] : 0;
  state.drawerOpen = 0;
}
function setOpen(key, value, type) {
  if (!key) return;
  const max = type === 'door' ? MAX_DOOR_ANGLE : 1;
  state.openMap[key] = Math.max(0, Math.min(max, Number(value) || 0));
  if (type === 'door') { state.activeDoorKey = key; state.doorOpen = state.openMap[key]; }
  else { state.activeDrawerKey = key; state.drawerOpen = state.openMap[key]; }
}
function openValue(key) { return key ? (state.openMap[key] ?? 0) : 0; }
function firstKeyOf(type) {
  return type === 'door' ? state.activeDoorKey : state.activeDrawerKey;
}
function partLabel(key, type) {
  if (!key) return '无';
  if (type === 'drawer') return '抽屉组 ' + key.replace('drawer:', '');
  const p = state.current?.parts?.find(x => x.id === key);
  return `${DOOR_STYLE_LABELS[p?.doorStyle] || '柜门'} ${key}`;
}

let openAnim = 0;
/** 单击切换开合：用缓动动画过渡，滑块与三维状态同步（只作用于被点中的那一件）。 */
function animateOpen(key, target, type, ms = 320) {
  if (!key) return;
  cancelAnimationFrame(openAnim);
  const from = openValue(key), t0 = performance.now();
  const tick = now => {
    const t = Math.min(1, Math.max(0, (now - t0) / ms));
    const e = 1 - Math.pow(1 - t, 3);
    setOpen(key, from + (target - from) * e, type);
    draw();
    if (t < 1) openAnim = requestAnimationFrame(tick);
  };
  openAnim = requestAnimationFrame(tick);
}

function syncOpenControls() {
  const open = state.assemblyStep < 0 && state.view !== 'explode';
  const parts = state.current?.parts || [];
  const doorKeys = parts.filter(p => p.name === '柜门' || p.name === '衣柜门').map(p => p.id);
  const drawerKeys = [...new Set(parts.filter(p => p.name === '抽屉面板').map(p => {
    const m = /^drawer-front-(\d+)-(\d+)/.exec(p.id);
    return m ? 'drawer:' + m[1] + '-' + m[2] : null;
  }).filter(Boolean))];
  if (!doorKeys.includes(state.activeDoorKey)) state.activeDoorKey = doorKeys[0] ?? null;
  if (!drawerKeys.includes(state.activeDrawerKey)) state.activeDrawerKey = drawerKeys[0] ?? null;
  state.doorOpen = openValue(state.activeDoorKey);
  state.drawerOpen = openValue(state.activeDrawerKey);
  const d = $('doorOpen'), dr = $('drawerOpen');
  if (d) {
    d.disabled = !open || !doorKeys.length;
    d.value = state.doorOpen.toFixed(2);
    d.title = !doorKeys.length ? '当前方案不含柜门' : !open ? '爆炸图/装配演示中不演示开合'
      : '选中：' + partLabel(state.activeDoorKey, 'door') + '；也可直接在三维视图中拖动任一柜门';
    const out = $('doorOpenOut');
    if (out) out.textContent = doorKeys.length ? Math.round(state.doorOpen * 180 / Math.PI) + '°' : '—';
  }
  if (dr) {
    dr.disabled = !open || !drawerKeys.length;
    dr.value = state.drawerOpen.toFixed(2);
    dr.title = !drawerKeys.length ? '当前方案不含抽屉' : !open ? '爆炸图/装配演示中不演示开合'
      : '选中：' + partLabel(state.activeDrawerKey, 'drawer') + '；也可直接在三维视图中拖动任一抽屉';
    const out = $('drawerOpenOut');
    if (out) out.textContent = drawerKeys.length ? Math.round(state.drawerOpen * 100) + '%' : '—';
  }
  const lbl = $('activePartLabel');
  if (lbl) lbl.textContent = `当前部件：${partLabel(state.activeDrawerKey && state.drawerOpen > 0 ? state.activeDrawerKey : state.activeDoorKey,
    state.activeDrawerKey && state.drawerOpen > 0 ? 'drawer' : 'door')}`;
}

function initCanvas() {
  const c = $('model');
  if (!c) return;
  let drag = null, lx = 0, ly = 0, hover = '';
  const local = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const setHover = hit => {
    const key = hit ? hit.type : '';
    if (key === hover) return;
    hover = key;
    c.style.cursor = hit ? (hit.type === 'door' ? 'ew-resize' : 'ns-resize') : '';
    setViewHint(hit ? HINT_TEXT[hit.type] : '');
  };

  c.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    const [x, y] = local(e);
    const hit = pickInteractive(x, y);
    lx = e.clientX; ly = e.clientY;
    if (hit) {
      // 选中这一件：滑块、读数与键盘随后都只作用于它，其它门/抽屉保持各自状态
      setOpen(hit.key, hit.value, hit.type);
      drag = { mode: hit.type, hit, key: hit.key, start: hit.value, sx: e.clientX, sy: e.clientY, moved: false };
    } else {
      drag = { mode: 'orbit', sx: e.clientX, sy: e.clientY, moved: false };
    }
    cancelAnimationFrame(openAnim);
    c.classList.add('dragging');
    c.classList.toggle('orbiting', drag.mode === 'orbit');
    try { c.setPointerCapture(e.pointerId); } catch {}
    try { c.focus({ preventScroll: true }); } catch {}
    e.preventDefault();
  });

  c.addEventListener('pointermove', e => {
    if (!drag) { const [x, y] = local(e); setHover(pickInteractive(x, y)); return; }
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.mode === 'orbit') {
      state.yaw += (e.clientX - lx) * 0.008;
      state.pitch = Math.max(-0.2, Math.min(1.1, state.pitch + (e.clientY - ly) * 0.006));
      lx = e.clientX; ly = e.clientY; draw();
      return;
    }
    // 柜门/抽屉：把指针位移投影到该部件的开合方向，按 1:1 屏幕灵敏度换算开合量
    const along = dx * drag.hit.dir[0] + dy * drag.hit.dir[1];
    setOpen(drag.key, drag.start + along / Math.max(8, drag.hit.pxPerUnit), drag.mode);
    draw();
  });

  const endDrag = e => {
    if (!drag) return;
    const d = drag; drag = null;
    c.classList.remove('dragging', 'orbiting');
    try { if (e?.pointerId !== undefined) c.releasePointerCapture(e.pointerId); } catch {}
    if (d.mode === 'orbit') { c.style.cursor = ''; hover = ''; setHover(pickInteractive(...local(e))); return; }
    if (!d.moved) {
      // 单击（未拖动）：切换全开/关闭
      if (d.mode === 'door') animateOpen(d.key, d.hit.value < 0.35 ? MAX_DOOR_ANGLE : 0, 'door');
      else animateOpen(d.key, d.hit.value < 0.3 ? 0.85 : 0, 'drawer');
    }
    setHover(null);
  };
  c.addEventListener('pointerup', endDrag);
  c.addEventListener('pointercancel', endDrag);
  c.addEventListener('pointerleave', () => { if (!drag) setHover(null); });
  c.addEventListener('wheel', e => { e.preventDefault(); state.zoom = Math.max(0.55, Math.min(2.2, state.zoom * (e.deltaY > 0 ? 0.92 : 1.08))); draw(); }, { passive: false });

  // 键盘：方向键旋转、+/- 缩放、O 开合柜门、D 拉出抽屉
  c.addEventListener('keydown', e => {
    const k = e.key;
    if (k === 'ArrowLeft') state.yaw -= 0.08;
    else if (k === 'ArrowRight') state.yaw += 0.08;
    else if (k === 'ArrowUp') state.pitch = Math.min(1.1, state.pitch + 0.06);
    else if (k === 'ArrowDown') state.pitch = Math.max(-0.2, state.pitch - 0.06);
    else if (k === '+' || k === '=') state.zoom = Math.min(2.2, state.zoom * 1.08);
    else if (k === '-' || k === '_') state.zoom = Math.max(0.55, state.zoom / 1.08);
    else if (k === 'o' || k === 'O') {
      const key = firstKeyOf('door');
      animateOpen(key, openValue(key) < 0.35 ? MAX_DOOR_ANGLE : 0, 'door'); return;
    }
    else if (k === 'd' || k === 'D') {
      const key = firstKeyOf('drawer');
      animateOpen(key, openValue(key) < 0.3 ? 0.85 : 0, 'drawer'); return;
    }
    else return;
    e.preventDefault(); draw();
  });
  window.addEventListener('resize', draw);
}

function syncViewFooter() {
  const ds = $('dimensionsSummary'), ps = $('partSummary');
  if (!ds || !ps) return;
  const cur = state.current, req = state.mode === 'v3' ? state.req : state.classic?.req;
  if (!cur || !req) { ds.textContent = '—'; ps.textContent = '—'; return; }
  const parts = cur.parts || [];
  const doors = parts.filter(p => p.name === '柜门' || p.name === '衣柜门').length;
  const drawers = parts.filter(p => p.name === '抽屉面板').length;
  const mods = [doors ? `柜门 ${doors} 扇` : '', drawers ? `抽屉 ${drawers} 个` : ''].filter(Boolean).join(' · ');
  const dText = `空间 ${req.width}×${req.height}×${req.depth} mm · ${mods || '开放格体'}`;
  const util = cur.nesting ? `（利用率 ${(cur.nesting.utilization * 100).toFixed(1)}%）` : '';
  const pText = `板件 ${parts.length} 块 · 连接件 ${cur.connectors?.total ?? 0} 个 · 标准板 ${cur.nesting?.sheetCount ?? '—'} 张${util}`;
  if (ds.textContent !== dText) ds.textContent = dText;
  if (ps.textContent !== pText) ps.textContent = pText;
}

function draw() {
  const result = drawViewport($('model'), state, state.current,
    state.mode === 'v3' ? state.req : state.classic.req,
    FINISHES[state.finish] || FINISHES['原木']);
  state.hits = result?.hits || [];
  syncOpenControls();
  syncViewFooter();
}

// 诊断与自动化测试钩子：查询当前可交互门/抽屉的屏幕拾取信息
window.__furnimind = { state, hits: () => state.hits || [], pick: (x, y) => pickInteractive(x, y) };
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
    // 进入正视图时所有柜门/抽屉复位闭合，保证立面尺寸图干净；之后仍可逐件拖动重新打开
    if (state.view === 'front') {
      for (const key of Object.keys(state.openMap)) state.openMap[key] = 0;
      state.doorOpen = 0; state.drawerOpen = 0;
    }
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
  $('doorOpen').oninput = e => {
    cancelAnimationFrame(openAnim);
    setOpen(state.activeDoorKey, Number(e.target.value), 'door'); draw();
  };
  $('drawerOpen').oninput = e => {
    cancelAnimationFrame(openAnim);
    setOpen(state.activeDrawerKey, Number(e.target.value), 'drawer'); draw();
  };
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
