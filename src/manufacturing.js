/**
 * FurniMind V3 — 制造闭环与工程导出（Agent T08）
 *
 * 单位 mm / CNY / 分钟；坐标沿用 geometry.js（x 右、y 上、z 朝向用户）。
 * 所有排料、连接件、装配与成本均由真实板件 parts 计算，无写死结果。
 */
import { buildGeometry } from './geometry.js';

export const SHEET = { w: 2440, h: 1220, kerf: 4 };
export const PANEL_PRICES = { MDF: 80, plywood: 115, bamboo: 150 }; // 元/m²（按 2440×1220 整张折算）
export const CONNECTOR_PRICES = {
  '三合一连接件': 3.5, '木榫': 0.6, '自攻螺丝': 0.3,
  '铰链': 12, '滑轨': 28, '挂衣杆托': 5
};
const EDGE_BANDING_RATE = 2.5; // 元/米
const LABOR_RATE = 0.6;        // 元/分钟
const SHEET_AREA = SHEET.w * SHEET.h / 1e6;
const AXES = [['x', 'w'], ['y', 'h'], ['z', 'd']];
const HARDWARE_TYPES = new Set(['铰链', '滑轨', '挂衣杆托']);
const NO_EDGE_BANDING = new Set(['背板', '挂衣杆']);

const round = (v, places = 2) => Number(v.toFixed(places));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const xml = v => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const csvField = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';

/** 板件最大面展开尺寸 [长边, 短边, 板厚] (mm) 与展开面积 (m²)。 */
export function panelDims(p) {
  const [a, b, t] = [p.w, p.h, p.d].sort((x, y) => y - x);
  return { a, b, t, area: a * b / 1e6 };
}
function bbox(p) {
  return {
    x: [p.x - p.w / 2, p.x + p.w / 2],
    y: [p.y - p.h / 2, p.y + p.h / 2],
    z: [p.z - p.d / 2, p.z + p.d / 2]
  };
}
function contains(outer, inner) {
  return outer.x <= inner.x + 1e-9 && outer.y <= inner.y + 1e-9 &&
    outer.x + outer.w >= inner.x + inner.w - 1e-9 &&
    outer.y + outer.h >= inner.y + inner.h - 1e-9;
}

// ---------------- 1. 2440×1220 标准板 2D 排料（MaxRects BSSF） ----------------

function bestShortSideFit(free, a, b, kerf, allowRotate) {
  const orientations = allowRotate && a !== b ? [[a, b, false], [b, a, true]] : [[a, b, false]];
  let best = null;
  for (const f of free) {
    for (const [w, h, rotated] of orientations) {
      const ew = w + kerf, eh = h + kerf;
      if (ew > f.w + 1e-6 || eh > f.h + 1e-6) continue;
      const short = Math.min(f.w - ew, f.h - eh);
      const long = Math.max(f.w - ew, f.h - eh);
      const better = !best || short < best.short - 1e-9 ||
        (Math.abs(short - best.short) < 1e-9 && (
          long < best.long - 1e-9 ||
          (Math.abs(long - best.long) < 1e-9 && (
            f.y < best.y - 1e-9 || (Math.abs(f.y - best.y) < 1e-9 && f.x < best.x)))));
      if (better) best = { x: f.x, y: f.y, w, h, rotated, short, long };
    }
  }
  return best;
}

function splitFreeRects(free, used) {
  const out = [];
  for (const f of free) {
    if (used.x >= f.x + f.w - 1e-9 || used.x + used.w <= f.x + 1e-9 ||
        used.y >= f.y + f.h - 1e-9 || used.y + used.h <= f.y + 1e-9) {
      out.push(f);
      continue;
    }
    if (used.x > f.x + 1e-9) out.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h });
    if (used.x + used.w < f.x + f.w - 1e-9)
      out.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - used.x - used.w, h: f.h });
    if (used.y > f.y + 1e-9) out.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y });
    if (used.y + used.h < f.y + f.h - 1e-9)
      out.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - used.y - used.h });
  }
  const pruned = [];
  for (let i = 0; i < out.length; i++) {
    if (out[i].w <= 1e-6 || out[i].h <= 1e-6) continue;
    if (out.some((other, j) => j !== i && contains(other, out[i]))) continue;
    pruned.push(out[i]);
  }
  return pruned;
}

/**
 * 标准板 2D 排料：按板厚/材料分组（同厚度同材料不混张），
 * 每块板按最大面展开，含 4mm 锯缝、可选 90° 旋转与木纹约束。
 * options: {kerf=4, allowRotate=true, grain:'horizontal'|'x'|'longitudinal' 禁止旋转}
 */
export function nestPanels(parts, req = {}, options = {}) {
  const kerf = Number.isFinite(options.kerf) ? Math.max(0, options.kerf) : SHEET.kerf;
  const grainLocked = ['horizontal', 'x', 'longitudinal'].includes(options.grain);
  const allowRotate = options.allowRotate !== false && !grainLocked;
  const list = Array.isArray(parts) ? parts : [];
  const groups = new Map();
  for (const p of list) {
    const { a, b, t } = panelDims(p);
    const material = p.material || req?.material || 'plywood';
    const key = `${t}|${material}`;
    if (!groups.has(key)) groups.set(key, { thickness: t, material, rects: [] });
    groups.get(key).rects.push({ partId: p.id, name: p.name, a, b, t, material });
  }

  const sheets = [];
  const unplaced = [];
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key);
    const rects = [...group.rects].sort((p, q) =>
      q.a - p.a || q.b - p.b || String(p.partId).localeCompare(String(q.partId)));
    const groupSheets = [];
    for (const r of rects) {
      const fits = (r.a + kerf <= SHEET.w && r.b + kerf <= SHEET.h) ||
        (allowRotate && r.b + kerf <= SHEET.w && r.a + kerf <= SHEET.h);
      if (!fits) {
        unplaced.push({
          partId: r.partId, name: r.name, w: r.a, h: r.b,
          thickness: r.t, material: r.material,
          reason: `单件展开 ${round(r.a, 1)}×${round(r.b, 1)}mm 超出 ${SHEET.w}×${SHEET.h}mm 标准板（含 ${kerf}mm 锯缝${allowRotate ? '，已尝试旋转' : '，禁止旋转'}）`
        });
        continue;
      }
      let hit = null, target = null;
      for (const sh of groupSheets) {
        hit = bestShortSideFit(sh._free, r.a, r.b, kerf, allowRotate);
        if (hit) { target = sh; break; }
      }
      if (!hit) {
        target = {
          _free: [{ x: 0, y: 0, w: SHEET.w, h: SHEET.h }],
          placements: [], _usedArea: 0, thickness: group.thickness, material: group.material
        };
        hit = bestShortSideFit(target._free, r.a, r.b, kerf, allowRotate);
        if (!hit) {
          unplaced.push({ partId: r.partId, name: r.name, w: r.a, h: r.b,
            thickness: r.t, material: r.material, reason: '无可用排料空间' });
          continue;
        }
        groupSheets.push(target);
      }
      target.placements.push({
        partId: r.partId, name: r.name,
        x: Math.ceil((hit.x + 1e-9) * 1000) / 1000,
        y: Math.ceil((hit.y + 1e-9) * 1000) / 1000,
        w: hit.w, h: hit.h, rotated: hit.rotated
      });
      target._usedArea += r.a * r.b / 1e6;
      target._free = splitFreeRects(target._free,
        { x: hit.x, y: hit.y, w: hit.w + kerf, h: hit.h + kerf });
    }
    sheets.push(...groupSheets);
  }

  const finalSheets = sheets.map((sh, i) => ({
    id: 'S' + (i + 1), thickness: sh.thickness, material: sh.material,
    placements: sh.placements,
    usedArea: round(sh._usedArea, 6),
    utilization: round(sh._usedArea / SHEET_AREA, 6)
  }));
  const netArea = finalSheets.reduce((s, sh) =>
    s + sh.placements.reduce((u, pl) => u + pl.w * pl.h / 1e6, 0), 0);
  const totalArea = round(netArea, 6);
  const sheetArea = round(finalSheets.length * SHEET_AREA, 6);
  const utilization = sheetArea > 0 ? round(totalArea / sheetArea, 6) : 0;

  // 硬校验：板内、含锯缝互不重叠、面积守恒、利用率合法
  for (const sh of finalSheets) {
    for (const pl of sh.placements) {
      if (pl.x < -1e-6 || pl.y < -1e-6 ||
          pl.x + pl.w + kerf > SHEET.w + 1e-3 || pl.y + pl.h + kerf > SHEET.h + 1e-3)
        throw new Error(`排料越界：${pl.partId}`);
    }
    for (let i = 0; i < sh.placements.length; i++) {
      for (let j = i + 1; j < sh.placements.length; j++) {
        const a = sh.placements[i], b = sh.placements[j];
        const sepX = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
        const sepY = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
        if (sepX < kerf - 1e-3 && sepY < kerf - 1e-3)
          throw new Error(`排料重叠（含锯缝）：${a.partId} / ${b.partId}`);
      }
    }
  }
  if (Math.abs(netArea - totalArea) > 1e-5 || !(utilization > 0 && utilization <= 1) && sheetArea > 0)
    throw new Error('排料面积或利用率校验失败');

  return {
    sheet: { w: SHEET.w, h: SHEET.h },
    sheets: finalSheets,
    totalArea,
    sheetArea,
    utilization,
    wastePercent: sheetArea > 0 ? round(100 * (1 - utilization), 2) : 0,
    sheetCount: finalSheets.length,
    unplaced,
    kerf
  };
}

// ---------------- 2. 真实相邻关系 → 连接件与 32mm 系统孔位 ----------------

function adjacency(a, b, maxGap = 8) {
  const ba = bbox(a), bb = bbox(b);
  const gaps = {}, overlaps = {};
  for (const [axis] of AXES) {
    gaps[axis] = Math.max(ba[axis][0] - bb[axis][1], bb[axis][0] - ba[axis][1]);
    overlaps[axis] = Math.min(ba[axis][1], bb[axis][1]) - Math.max(ba[axis][0], bb[axis][0]);
  }
  const candidates = AXES.map(([axis]) => axis).filter(axis =>
    gaps[axis] >= -0.01 && gaps[axis] <= maxGap &&
    AXES.every(([other]) => other === axis || overlaps[other] > 1));
  if (!candidates.length) return null;
  const axis = candidates.sort((u, v) => gaps[u] - gaps[v])[0];
  const others = AXES.map(([o]) => o).filter(o => o !== axis);
  const edgeAxis = overlaps[others[0]] >= overlaps[others[1]] ? others[0] : others[1];
  const crossAxis = others.find(o => o !== edgeAxis);
  return { axis, gap: gaps[axis], edgeAxis, crossAxis, ba, bb, overlaps };
}

function connectorType(a, b) {
  const names = [a.name, b.name];
  const has = n => names.includes(n);
  if (has('柜门')) return '铰链';
  if ((has('抽屉面板') || has('抽屉侧板')) && (has('侧板') || has('竖隔板'))) return '滑轨';
  if (has('挂衣杆')) return '挂衣杆托';
  if (has('背板') || has('电视背板')) return '自攻螺丝';
  if (names.some(n => n.startsWith('抽屉'))) return '自攻螺丝';
  if (has('桌板') || has('层板') || has('底板') || has('顶板')) return '三合一连接件';
  return '木榫';
}

function holePositions(adj, maxGap = 8) {
  const { edgeAxis, ba, bb } = adj;
  const lo = Math.max(ba[edgeAxis][0], bb[edgeAxis][0]);
  const hi = Math.min(ba[edgeAxis][1], bb[edgeAxis][1]);
  const L = hi - lo;
  let n = Math.max(1, Math.ceil(L / 256));
  if (n > 1 && L / n < 128) n = Math.max(1, Math.floor(L / 128));
  const stride = clamp(Math.round((L / n) / 32), 4, 8); // 4×32=128 ~ 8×32=256mm
  const front = Math.max(ba.z[1], bb.z[1]);
  const start = lo + 37;
  const positions = [];
  for (let k = 0; k < 256; k++) {
    const v = edgeAxis === 'z' ? front - 37 - 32 * stride * k : start + 32 * stride * k;
    if (edgeAxis === 'z' ? v < lo + 16 : v > hi - 16) break;
    positions.push(v);
  }
  if (!positions.length) positions.push((lo + hi) / 2);
  return positions;
}

/**
 * 基于真实板件相邻关系生成连接件与 32mm 系统孔位。
 * 接触判定窗口 ≤8mm；布孔要求间隙 ≤4mm，保证孔位落在双方包围盒 ±2mm 内。
 */
export function planConnectors(parts, design = {}, req = {}) {
  const list = Array.isArray(parts) ? parts : [];
  const connectors = [];
  const byType = {};
  let pairCount = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const adj = adjacency(a, b, 8);
      if (!adj || adj.gap > 4) continue; // 保持 2mm 坐标容差
      pairCount++;
      const type = connectorType(a, b);
      const { axis, crossAxis, edgeAxis, ba, bb } = adj;
      const plane = ba[axis][1] <= bb[axis][0] ? (ba[axis][1] + bb[axis][0]) / 2
        : (bb[axis][1] + ba[axis][0]) / 2;
      const cross = (Math.max(ba[crossAxis][0], bb[crossAxis][0]) +
        Math.min(ba[crossAxis][1], bb[crossAxis][1])) / 2;
      for (const pos of holePositions(adj)) {
        const coord = { [axis]: plane, [crossAxis]: cross, [edgeAxis]: pos };
        connectors.push({
          id: 'C' + String(connectors.length + 1).padStart(3, '0'),
          type, partA: a.id, partB: b.id,
          x: round(coord.x, 2), y: round(coord.y, 2), z: round(coord.z, 2),
          spec: {
            '三合一连接件': '偏心轮 Ø15 + 连接杆 M6×34 + 预埋螺母',
            '木榫': '木榫 Ø8×30',
            '自攻螺丝': '沉头自攻螺丝 4×16',
            '铰链': '110° 液压缓冲铰链（35mm 杯孔）',
            '滑轨': '450mm 三节缓冲滑轨',
            '挂衣杆托': '挂衣杆托 Ø25（含法兰座）'
          }[type]
        });
        byType[type] = (byType[type] ?? 0) + 1;
      }
    }
  }
  return {
    connectors,
    summary: { byType, total: connectors.length, pairs: pairCount },
    total: connectors.length
  };
}

// ---------------- 3. 结构依赖拓扑排序装配 ----------------

const STAGES = [
  { title: '立板定位', match: ['侧板', '竖隔板'], tool: '角尺 + 木工胶 + F夹',
    instruction: '立起侧板与竖隔板，校核垂直度、开间与对角线后临时固定。' },
  { title: '底板与顶板安装', match: ['底板', '顶板'], tool: '电动螺丝刀 + 三合一偏心轮',
    instruction: '用三合一连接件将底板、顶板与立板锁紧，校正柜体方正。' },
  { title: '层板装配', match: ['层板'], tool: '电动螺丝刀 + 层板托定位尺',
    instruction: '按 32mm 系统孔位安装层板托与层板，逐格校平。' },
  { title: '背板固定', match: ['背板'], tool: '电动螺丝刀 + 自攻螺丝',
    instruction: '嵌入背板并沿四周打自攻螺丝固定，复核对角线。' },
  { title: '桌板安装', match: ['桌板'], tool: '电动螺丝刀 + 三合一连接件',
    instruction: '安装桌板并加固桌面支撑，确认桌面高度与水平度。' },
  { title: '门板、抽屉与功能模块', match: ['柜门', '抽屉侧板', '抽屉底板', '抽屉背板', '抽屉面板', '挂衣杆', '电视背板'],
    tool: '电动螺丝刀 + 滑轨/铰链定位模板',
    instruction: '先组抽屉盒与电视背板、挂衣杆，再挂装抽屉面板与柜门并调缝隙。' },
  { title: '五金紧固与调试', match: [], tool: '内六角扳手 + 水平尺 + 螺丝刀',
    instruction: '紧固铰链、滑轨与挂衣杆托，调试开合顺畅度与墙面防倾固定。' }
];
function stageOf(part) {
  const idx = STAGES.findIndex(s => s.match.includes(part.name));
  return idx < 0 ? 5 : idx;
}

/** 按结构依赖顺序生成装配步骤；每块板件出现且仅出现一次。 */
export function planAssembly(parts, connectors, design = {}) {
  const list = Array.isArray(parts) ? parts : [];
  const connList = Array.isArray(connectors) ? connectors : (connectors?.connectors ?? []);
  if (!list.length) return { steps: [], totalSteps: 0, totalMinutes: 0, order: [] };
  const byId = new Map(list.map(p => [p.id, p]));
  const stageParts = STAGES.map(() => []);
  for (const p of list) stageParts[stageOf(p)].push(p.id);
  const stageConns = STAGES.map(() => []);
  for (const c of connList) {
    const ra = byId.has(c.partA) ? stageOf(byId.get(c.partA)) : 5;
    const rb = byId.has(c.partB) ? stageOf(byId.get(c.partB)) : 5;
    const stage = HARDWARE_TYPES.has(c.type) ? 6 : clamp(Math.max(ra, rb), 0, 5);
    stageConns[stage].push(c.id);
  }
  const steps = [];
  for (let i = 0; i < STAGES.length; i++) {
    if (i !== 6 && !stageParts[i].length && !stageConns[i].length) continue;
    const durationMin = round(2 + 0.6 * stageParts[i].length + 0.15 * stageConns[i].length, 2);
    steps.push({
      step: steps.length + 1, title: STAGES[i].title,
      parts: stageParts[i], connectors: stageConns[i],
      instruction: STAGES[i].instruction, tool: STAGES[i].tool, durationMin
    });
  }
  return {
    steps, totalSteps: steps.length,
    totalMinutes: round(steps.reduce((s, st) => s + st.durationMin, 0), 2),
    order: steps.map(st => st.title)
  };
}

// ---------------- 4. 制造成本 ----------------

/** 口径：整张板计价 2440×1220/1e6 × 材料单价 × 厚度系数（背板 6mm 取 0.45，其余 t/18）。 */
export function manufacturingCost(req = {}, design = {}, parts = [], nesting = {}, connectors = {}, assembly = {}) {
  const sheetList = Array.isArray(nesting.sheets) ? nesting.sheets : [];
  const pieces = [];
  let sheetCost = 0;
  for (const sh of sheetList) {
    const thickness = sh.thickness ?? design.thickness ?? 18;
    const material = sh.material ?? design.material ?? 'plywood';
    const unitPrice = PANEL_PRICES[material] ?? PANEL_PRICES.plywood;
    const factor = thickness <= 6 ? 0.45 : thickness / 18;
    const cost = round(SHEET_AREA * unitPrice * factor, 2);
    sheetCost += cost;
    pieces.push({ id: sh.id, thickness, material, unitPrice, factor, cost });
  }
  sheetCost = round(sheetCost, 2);

  let edgeMeters = 0;
  for (const p of (Array.isArray(parts) ? parts : [])) {
    if (NO_EDGE_BANDING.has(p.name)) continue;
    const { a, b } = panelDims(p);
    edgeMeters += 2 * (a + b) / 1000;
  }
  const edgeBandingCost = round(edgeMeters * EDGE_BANDING_RATE, 2);

  const connList = Array.isArray(connectors) ? connectors : (connectors?.connectors ?? []);
  const counts = {};
  let connectorCost = 0;
  for (const c of connList) {
    counts[c.type] = (counts[c.type] ?? 0) + 1;
    connectorCost += CONNECTOR_PRICES[c.type] ?? 0;
  }
  connectorCost = round(connectorCost, 2);

  const minutes = assembly.totalMinutes ?? 0;
  const laborCost = round(minutes * LABOR_RATE, 2);
  return {
    sheetCost, edgeBandingCost, connectorCost, laborCost,
    total: round(sheetCost + edgeBandingCost + connectorCost + laborCost, 2),
    breakdown: {
      sheetPricing: '整张 2440×1220mm × 材料单价(MDF80/plywood115/bamboo150 元/m²) × 厚度系数(t/18，背板6mm取0.45)',
      sheets: pieces,
      edgeBandingMeters: round(edgeMeters, 3), edgeBandingRate: EDGE_BANDING_RATE,
      connectorCounts: counts, connectorUnitPrices: CONNECTOR_PRICES,
      laborMinutes: minutes, laborRate: LABOR_RATE
    }
  };
}

// ---------------- 5. 工程导出 ----------------

export function exportNestingSVG(nesting, req = {}) {
  const list = nesting?.sheets ?? [];
  const scale = 0.36, sw = SHEET.w * scale, sh = SHEET.h * scale;
  const pageW = 1000, top = 108, blockH = sh + 78;
  const pageH = Math.max(260, top + list.length * blockH + 24);
  const label = (x, y, text, attrs = '') =>
    `<text x="${round(x, 1)}" y="${round(y, 1)}" ${attrs}>${xml(text)}</text>`;
  let body = '';
  list.forEach((sheet, idx) => {
    const ox = 60, oy = top + idx * blockH + 34;
    body += `<rect x="${ox}" y="${oy}" width="${sw}" height="${sh}" fill="#faf8f2" stroke="#243f4c" stroke-width="1.5"/>`;
    body += label(ox, oy - 12, `板材 ${sheet.id} · ${sheet.thickness}mm ${sheet.material} · 利用率 ${round((sheet.utilization ?? 0) * 100, 1)}%`,
      'font-size="14" font-weight="bold" fill="#243f4c"');
    body += label(ox + sw, oy - 12, `${SHEET.w}×${SHEET.h}mm`,
      'font-size="11" text-anchor="end" fill="#607880"');
    for (const pl of sheet.placements) {
      const x = ox + pl.x * scale, y = oy + pl.y * scale;
      const w = pl.w * scale, h = pl.h * scale;
      body += `<rect x="${round(x, 1)}" y="${round(y, 1)}" width="${round(w, 1)}" height="${round(h, 1)}" fill="${pl.rotated ? '#e4efe8' : '#f1e6d2'}" stroke="#315e68" stroke-width="0.8"><title>${xml(pl.name)} ${round(pl.w, 1)}×${round(pl.h, 1)}mm${pl.rotated ? ' (旋转90°)' : ''}</title></rect>`;
      if (w >= 46 && h >= 22) {
        body += label(x + w / 2, y + h / 2 - 2, pl.name, 'font-size="10" text-anchor="middle" fill="#243f4c"');
        body += label(x + w / 2, y + h / 2 + 11, `${round(pl.w, 0)}×${round(pl.h, 0)}${pl.rotated ? '↻' : ''}`,
          'font-size="9" text-anchor="middle" fill="#527e69"');
      }
    }
    body += label(ox, oy + sh + 18, `板件 ${sheet.placements.length} 块 · 净用面积 ${round(sheet.usedArea, 3)} m² · 锯缝 ${nesting?.kerf ?? SHEET.kerf}mm`,
      'font-size="11" fill="#607880"');
  });
  const head = label(40, 44, 'FurniMind | 标准板排料图', 'font-size="22" font-weight="bold" fill="#243f4c"') +
    label(40, 68, `柜体 ${req?.width ?? '-'}×${req?.height ?? '-'}×${req?.depth ?? '-'}mm · 标准板 ${SHEET.w}×${SHEET.h}mm · ` +
      `${list.length} 张 · 利用率 ${round((nesting?.utilization ?? 0) * 100, 1)}% · 损耗 ${nesting?.wastePercent ?? 0}%` +
      ` · 未排 ${nesting?.unplaced?.length ?? 0} 件`, 'font-size="12" fill="#315e68"');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}" height="${round(pageH, 1)}" viewBox="0 0 ${pageW} ${round(pageH, 1)}"><title>FurniMind 标准板排料图</title><rect width="100%" height="100%" fill="white"/><g font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif">${head}${body}</g></svg>`;
}

export function exportConnectorCSV(connectors) {
  const list = Array.isArray(connectors) ? connectors : (connectors?.connectors ?? []);
  const rows = [['连接件编号', '类型', '板件A', '板件B', 'X(mm)', 'Y(mm)', 'Z(mm)', '规格']];
  for (const c of list) rows.push([c.id, c.type, c.partA, c.partB, c.x, c.y, c.z, c.spec]);
  return '\uFEFF' + rows.map(r => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}

export function exportAssemblyJSON(assembly) {
  return JSON.stringify(assembly ?? { steps: [], totalSteps: 0, totalMinutes: 0, order: [] }, null, 2) + '\n';
}

function buildContext(req, design, context = {}) {
  let parts = context.parts;
  if (!Array.isArray(parts) || !parts.length) {
    try { parts = buildGeometry(req, design).parts; } catch { parts = []; }
  }
  const nesting = context.nesting ?? nestPanels(parts, req);
  const connectors = context.connectors ?? planConnectors(parts, design, req);
  const assembly = context.assembly ?? planAssembly(parts, connectors, design);
  const cost = context.cost ?? manufacturingCost(req, design, parts, nesting, connectors, assembly);
  return { parts, nesting, connectors, assembly, cost };
}

/** 可打印制造说明书 HTML；context 缺省时按真实板件自动计算，异常时安全降级。 */
export function exportManufacturingReportHTML(req = {}, design = {}, context = {}) {
  let data;
  try {
    data = buildContext(req, design, context);
  } catch (err) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>FurniMind 制造说明书</title></head>` +
      `<body><h1>FurniMind 制造说明书</h1><p>输入参数不可用，已安全降级：${xml(err.message)}</p></body></html>`;
  }
  const { parts, nesting, connectors, assembly, cost } = data;
  const table = (headers, rows) => '<table><thead><tr>' + headers.map(h => `<th>${xml(h)}</th>`).join('') +
    '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(v => `<td>${xml(v)}</td>`).join('') + '</tr>').join('') +
    '</tbody></table>';
  const sheetRows = nesting.sheets.map(sh => [sh.id, `${sh.thickness}mm ${sh.material}`,
    sh.placements.length, `${round(sh.usedArea, 3)} m²`, `${round(sh.utilization * 100, 1)}%`]);
  const summary = connectors.summary?.byType ?? {};
  const connRows = Object.entries(summary).map(([type, count]) =>
    [type, count, CONNECTOR_PRICES[type] ?? '-', round(count * (CONNECTOR_PRICES[type] ?? 0), 2)]);
  const stepRows = assembly.steps.map(st => [st.step, st.title, st.parts.length, st.connectors.length,
    st.durationMin, st.tool, st.instruction]);
  const costRows = [
    ['板材', `${nesting.sheetCount} 张`, cost.sheetCost],
    ['封边', `${cost.breakdown.edgeBandingMeters} m × ${EDGE_BANDING_RATE} 元/m`, cost.edgeBandingCost],
    ['连接件', `${connectors.total ?? 0} 件`, cost.connectorCost],
    ['装配人工', `${assembly.totalMinutes} min × ${LABOR_RATE} 元/min`, cost.laborCost],
    ['合计', '', cost.total]
  ];
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>FurniMind 制造说明书</title>
<style>body{font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif;color:#243f4c;max-width:960px;margin:24px auto;padding:0 20px;line-height:1.5}
h1{font-size:24px;border-bottom:2px solid #315e68;padding-bottom:8px}h2{font-size:17px;margin-top:26px;color:#315e68}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:8px}th,td{border:1px solid #c7d3d5;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#eef3f1}tr:nth-child(even) td{background:#faf9f6}.meta{font-size:13px;color:#527e69}
@media print{body{margin:0;max-width:none}h2{page-break-after:avoid}table{page-break-inside:auto}tr{page-break-inside:avoid}}</style></head><body>
<h1>FurniMind 制造说明书</h1>
<p class="meta">柜体 ${xml(req?.width ?? '-')}×${xml(req?.height ?? '-')}×${xml(req?.depth ?? '-')} mm · 材料 ${xml(design?.material ?? '-')} ${xml(design?.thickness ?? '-')}mm · 板件 ${parts.length} 块 · 标准板 ${SHEET.w}×${SHEET.h}mm · 锯缝 ${nesting.kerf}mm</p>
<h2>1. 排料清单（利用率 ${round(nesting.utilization * 100, 1)}%，损耗 ${nesting.wastePercent}%）</h2>
${table(['板材编号', '厚度/材料', '板件数', '净面积', '利用率'], sheetRows.length ? sheetRows : [['无', '-', 0, '0 m²', '0%']])}
${nesting.unplaced.length ? '<p>未排板件：' + nesting.unplaced.map(u => `${xml(u.name)}(${xml(u.reason)})`).join('；') + '</p>' : ''}
<h2>2. 五金与连接件（共 ${connectors.total ?? 0} 件，相邻对 ${connectors.summary?.pairs ?? 0} 组）</h2>
${table(['类型', '数量', '单价(元)', '小计(元)'], connRows.length ? connRows : [['无', 0, '-', 0]])}
<h2>3. 装配步骤（${assembly.totalSteps} 步 / ${assembly.totalMinutes} 分钟）</h2>
${table(['步骤', '工序', '板件数', '连接件数', '时长(min)', '工具', '操作说明'], stepRows)}
<h2>4. 制造成本（元）</h2>
${table(['项目', '计算口径', '金额'], costRows)}
<p class="meta">注：板材按整张标准板计价（MDF 80 / plywood 115 / bamboo 150 元/m²，厚度系数 t/18，背板 6mm 取 0.45）；封边按最大面周长 2.5 元/m；工时 0.6 元/分钟。加工前请复核 32mm 系统孔位与结构安全。</p>
</body></html>`;
}

/** 可选便捷导出：切割清单 CSV、五金清单 CSV、孔位图 SVG、报告别名。 */
export function exportCutList(bom, req = {}, design = {}) {
  const rows = [['板件名称', '长(mm)', '宽(mm)', '厚(mm)', '材料', '数量', '单件面积(m²)', '总面积(m²)']];
  for (const item of (Array.isArray(bom) ? bom : [])) {
    const { a, b, t, area } = panelDims(item);
    rows.push([item.name, round(a, 1), round(b, 1), round(t, 1), item.material,
      item.quantity, area.toFixed(4), (area * item.quantity).toFixed(4)]);
  }
  return '\uFEFF' + rows.map(r => r.map(csvField).join(',')).join('\r\n') + '\r\n';
}
export function exportHardware(parts, req = {}, design = {}) {
  const c = planConnectors(parts, design, req);
  return exportConnectorCSV(c.connectors);
}
export function exportDrillingSVG(parts, req = {}, design = {}) {
  const c = planConnectors(parts, design, req);
  const w = 1000, h = 620, s = Math.min(860 / (req?.width ?? 1800), 500 / (req?.height ?? 2400));
  const ox = 70, oy = 70;
  let body = `<rect x="${ox}" y="${oy}" width="${(req?.width ?? 1800) * s}" height="${(req?.height ?? 2400) * s}" fill="#faf8f2" stroke="#243f4c"/>`;
  for (const p of (Array.isArray(parts) ? parts : [])) {
    body += `<rect x="${round(ox + (p.x - p.w / 2 + (req?.width ?? 1800) / 2) * s, 1)}" y="${round(oy + ((req?.height ?? 2400) - p.y - p.h / 2) * s, 1)}" width="${round(p.w * s, 1)}" height="${round(p.h * s, 1)}" fill="none" stroke="#9bacae" stroke-width="0.7"/>`;
  }
  for (const conn of c.connectors) {
    body += `<circle cx="${round(ox + (conn.x + (req?.width ?? 1800) / 2) * s, 1)}" cy="${round(oy + ((req?.height ?? 2400) - conn.y) * s, 1)}" r="2.2" fill="#c0392b"><title>${xml(conn.type)} ${xml(conn.id)} (${conn.x},${conn.y},${conn.z})</title></circle>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><title>FurniMind 32mm 系统孔位图</title><rect width="100%" height="100%" fill="white"/><g font-family="Microsoft YaHei, sans-serif" fill="#243f4c"><text x="40" y="38" font-size="20" font-weight="bold">FurniMind | 32mm 系统孔位图</text><text x="40" y="58" font-size="12">孔位 ${c.total} 个 · 相邻对 ${c.summary.pairs} 组</text>${body}</g></svg>`;
}
export const exportReportHTML = exportManufacturingReportHTML;
