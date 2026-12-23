/**
 * FurniMind V3 — 智能设计与方案验证（Agent T07）
 *
 * 单位与坐标系严格沿用 V3 冻结契约：mm / CNY / x 向右、y 向上、z 朝向用户。
 * 所有指标（成本、面积、收纳、结构、人体工学、材料利用率）均由真实板件 parts 计算。
 *
 * 1.0 兼容性：design.deskHeight 缺省或为 740 时，buildCustomGeometry 直接委托
 * geometry.js 的 buildGeometry；custom 模式则按 deskHeight 重算桌板与桌格层板分布。
 */
import { MATERIALS, optimize } from './optimizer.js';
import { buildGeometry } from './geometry.js';
import { computeErgonomics, planStorage, STYLE_PRESETS } from './requirements.js';
import { nestPanels, planConnectors, planAssembly, manufacturingCost } from './manufacturing.js';

const SHEET = { w: 2440, h: 1220, kerf: 4 };
const E_MODULUS = { MDF: 2000, plywood: 3500, bamboo: 4500 }; // MPa = N/mm²
const SURFACE_LOAD = 0.0012; // N/mm² ≈ 120 kg/m² 教学面载荷假设
const HORIZONTAL = new Set(['底板', '顶板', '层板', '桌板']);
const THICKNESSES = [15, 18, 21];
const MATERIAL_NAMES = Object.keys(MATERIALS);
const EPS = 0.5;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, places = 2) => Number(v.toFixed(places));
const sig = design => JSON.stringify(design);
const panelArea = p => {
  const [a, b] = [p.w, p.h, p.d].sort((x, y) => y - x);
  return a * b / 1e6;
};
const deskTopY = parts => {
  const desk = parts.find(p => p.name === '桌板');
  return desk ? desk.y + desk.h / 2 : null;
};

/**
 * 与 1.0 buildGeometry 等价、但支持 design.deskHeight 的真实板件生成。
 * 返回 { parts, bom }，可直接作为 buildGeometry 的替代。
 */
export function buildCustomGeometry(req, design) {
  // 跨模块评审修复（V3-CR-01）：T08 已让 buildGeometry 支持 design.deskHeight 与 modules，
  // 统一委托单一几何内核，避免两套实现漂移。
  return buildGeometry(req, design);
}

/** 轴对齐板件碰撞检测（容差 0.01mm，共面接触不算重叠）。 */
export function partsOverlap(parts) {
  const tol = 0.01;
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j];
      const overlap = ['x', 'y', 'z'].every(axis =>
        Math.min(a[axis] + a[axis === 'x' ? 'w' : axis === 'y' ? 'h' : 'd'] / 2,
                 b[axis] + b[axis === 'x' ? 'w' : axis === 'y' ? 'h' : 'd'] / 2) -
        Math.max(a[axis] - a[axis === 'x' ? 'w' : axis === 'y' ? 'h' : 'd'] / 2,
                 b[axis] - b[axis === 'x' ? 'w' : axis === 'y' ? 'h' : 'd'] / 2) > tol);
      if (overlap) return [a.id, b.id];
    }
  }
  return null;
}

/** 2440×1220 标准板 2D 排料近似（降序层架首次适应，含 4mm 锯缝）→ 材料利用率。 */
export function approximateNesting(parts) {
  const rects = parts.map(p => {
    const [a, b] = [p.w, p.h, p.d].sort((x, y) => y - x);
    return { id: p.id, a, b, area: a * b / 1e6 };
  }).sort((x, y) => y.b - x.b || y.a - x.a || x.id.localeCompare(y.id));
  const sheets = [];
  const K = SHEET.kerf;
  for (const r of rects) {
    let placed = false;
    for (const sheet of sheets) {
      for (const row of sheet.rows) {
        if (r.b > row.h + 1e-6) continue;
        const x = row.usedX === 0 ? 0 : row.usedX + K;
        if (x + r.a <= SHEET.w + 1e-6) {
          row.usedX = x + r.a;
          sheet.usedArea += r.area;
          placed = true;
          break;
        }
      }
      if (placed) break;
      const y = sheet.rows.length ? sheet.rows.at(-1).y + sheet.rows.at(-1).h + K : 0;
      if (y + r.b <= SHEET.h + 1e-6 && r.a <= SHEET.w + 1e-6) {
        sheet.rows.push({ y, h: r.b, usedX: r.a });
        sheet.usedArea += r.area;
        placed = true;
        break;
      }
    }
    if (!placed && r.a <= SHEET.w && r.b <= SHEET.h) {
      sheets.push({ rows: [{ y: 0, h: r.b, usedX: r.a }], usedArea: r.area });
    }
  }
  const totalArea = rects.reduce((sum, r) => sum + r.area, 0);
  const sheetArea = SHEET.w * SHEET.h / 1e6;
  return {
    sheetCount: sheets.length,
    totalArea: round(totalArea, 3),
    sheetArea: round(sheetArea, 3),
    utilization: sheets.length ? round(100 * totalArea / (sheets.length * sheetArea), 1) : 0
  };
}

const nextThickness = t => THICKNESSES.find(v => v > t) ?? t;

/** 真实结构校验：简支梁挠度、立板高厚比、跨度、桌板尺寸、层间净高、抗倾覆。 */
export function structuralCheck(req, design, parts) {
  const list = Array.isArray(parts) ? parts : buildCustomGeometry(req, design).parts;
  const t = design.thickness;
  const mat = MATERIALS[design.material];
  const E = E_MODULUS[design.material];
  const checks = [];
  if (!mat || !E) throw new RangeError('未知板材，无法进行结构校验');

  const horizontals = list.filter(p => HORIZONTAL.has(p.name));
  const uprights = list.filter(p => p.name === '侧板' || p.name === '竖隔板');
  const desks = horizontals.filter(p => p.name === '桌板');
  const deflection = p => {
    const L = p.w, b = p.d, th = p.h;
    const I = b * th ** 3 / 12;                 // mm⁴
    const qLine = SURFACE_LOAD * b;             // N/mm，面载荷×受荷宽度
    const delta = 5 * qLine * L ** 4 / (384 * E * I);
    return { delta, limit: L / 200, span: L, thickness: th };
  };
  for (const [name, group] of [['层板挠度', horizontals.filter(p => p.name !== '桌板')], ['桌板挠度', desks]]) {
    if (!group.length) continue;
    const worst = group.map(p => ({ p, ...deflection(p) }))
      .sort((a, b) => b.delta / b.limit - a.delta / a.limit)[0];
    checks.push({
      name, value: round(worst.delta, 3), limit: round(worst.limit, 3), ok: worst.delta <= worst.limit, unit: 'mm',
      advice: worst.delta <= worst.limit
        ? `跨度 ${round(worst.span)}mm / 板厚 ${worst.thickness}mm，挠度余量充足`
        : `跨度 ${round(worst.span)}mm 挠度超限：板厚加至 ${nextThickness(worst.thickness)}mm、换用高模量材料，或将跨度减至 ${Math.floor(worst.span * Math.cbrt(worst.limit / worst.delta))}mm 以内`
    });
  }

  const slenderness = uprights.length ? Math.max(...uprights.map(p => p.h / Math.min(p.w, p.d))) : 0;
  checks.push({
    name: '立板高厚比', value: round(slenderness, 1), limit: 150, ok: slenderness <= 150, unit: 'H/t',
    advice: slenderness <= 150 ? '立板长细比在安全范围' : `立板过薄：板厚至少 ${Math.ceil(Math.max(...uprights.map(p => p.h)) / 150)}mm，或增加竖隔板与墙体固定`
  });

  const maxSpan = horizontals.length ? Math.max(...horizontals.map(p => p.w)) : 0;
  const spanLimit = mat.span * t / 18;
  checks.push({
    name: '板材教学跨度', value: round(maxSpan), limit: round(spanLimit), ok: maxSpan <= spanLimit, unit: 'mm',
    advice: maxSpan <= spanLimit ? '跨度符合板材教学阈值' : `增加分格数或加厚板材（${mat.span}×t/18 ≥ 跨度）`
  });

  if (desks.length) {
    const minDeskW = Math.min(...desks.map(p => p.w));
    const minDeskD = Math.min(...desks.map(p => p.d));
    checks.push({ name: '桌面净宽', value: round(minDeskW), limit: 600, ok: minDeskW >= 600, unit: 'mm',
      advice: minDeskW >= 600 ? '桌面宽度满足使用要求' : `减少分格或将总宽增加至 ${Math.ceil(600 * design.bays + (design.bays + 1) * t)}mm` });
    checks.push({ name: '桌面净深', value: round(minDeskD), limit: 400, ok: minDeskD >= 400, unit: 'mm',
      advice: minDeskD >= 400 ? '桌面进深满足使用要求' : `总深度至少增加至 ${Math.ceil(400 + (design.backPanel ? 6 : 0))}mm` });
  }

  const sortedU = [...uprights].sort((a, b) => a.x - b.x);
  let minGap = Infinity, gapBay = 0;
  for (let i = 0; i < sortedU.length - 1; i++) {
    const xMin = sortedU[i].x + sortedU[i].w / 2;
    const xMax = sortedU[i + 1].x - sortedU[i + 1].w / 2;
    const boards = horizontals.filter(p => p.x - p.w / 2 >= xMin - EPS && p.x + p.w / 2 <= xMax + EPS).sort((a, b) => a.y - b.y);
    for (let j = 0; j < boards.length - 1; j++) {
      const gap = (boards[j + 1].y - boards[j + 1].h / 2) - (boards[j].y + boards[j].h / 2);
      if (gap < minGap) { minGap = gap; gapBay = i + 1; }
    }
  }
  if (!Number.isFinite(minGap)) minGap = 0;
  checks.push({
    name: '层间净高', value: round(minGap), limit: 220, ok: minGap >= 220, unit: 'mm',
    advice: minGap >= 220 ? '各格层间净高满足取放要求' : `第 ${gapBay} 格层板过密：减少该格层板数量或增加总高`
  });

  const anchor = req.anchored === false ? 0 : 0.04; // 默认 2 处墙面防倾固定点
  const backBonus = design.backPanel ? 0.06 : 0;
  const stabilityIndex = req.depth / req.height + backBonus + anchor;
  const tipLimit = 0.24;
  const requiredDepth = Math.ceil((tipLimit - backBonus - anchor) * req.height);
  checks.push({
    name: '抗倾覆代理', value: round(stabilityIndex, 3), limit: tipLimit, ok: stabilityIndex >= tipLimit, unit: 'ratio',
    advice: stabilityIndex >= tipLimit
      ? `深高比 ${round(req.depth / req.height, 3)}，${design.backPanel ? '含背板' : '无背板'}与固定点满足抗倾覆要求`
      : `深度/高度偏小：深度增加至至少 ${requiredDepth}mm，或加装背板与墙面固定点`
  });

  return { pass: checks.every(c => c.ok), checks };
}

const STRUCTURAL_PENALTY = {
  '层板挠度': 35, '桌板挠度': 35, '立板高厚比': 15, '板材教学跨度': 15,
  '桌面净宽': 12, '桌面净深': 12, '层间净高': 10, '抗倾覆代理': 20
};

/** 基于真实板件展开面积、材料单价、五金与人体工学的综合评估。 */
export function evaluateCustom(req, design, context = {}) {
  const parts = context.parts ?? buildCustomGeometry(req, design).parts;
  const t = design.thickness;
  const mat = MATERIALS[design.material] ?? MATERIALS.MDF;
  const structural = context.structural ?? structuralCheck(req, design, parts);
  const storagePlan = context.storagePlan ?? planStorage(req, parts);
  const ergo = context.ergonomics ?? (req.ergonomics ?? computeErgonomics(req.userHeight ?? 170));

  let materialArea = 0, materialCost = 0, edgeLength = 0;
  for (const p of parts) {
    const area = panelArea(p);
    const price = (MATERIALS[p.material] ?? mat).price;
    // 抽屉侧板/底板/背板按 12mm 薄板计价（工程惯例），面板与柜体仍用设计板厚
    const thinFactor = /^抽屉(侧板|底板|背板)$/.test(p.name) ? 0.65 : 1;
    const factor = (p.name === '背板' ? 0.45 : t / 18) * thinFactor;
    materialArea += area;
    materialCost += area * price * factor;
    const [a, b] = [p.w, p.h, p.d].sort((x, y) => y - x);
    edgeLength += 2 * (a + b) / 1000; // 最大面四边封边长度 (m)
  }
  const horizontalCount = parts.filter(p => HORIZONTAL.has(p.name)).length;
  const doorLeaves = parts.filter(p => p.name === '柜门' || p.name === '衣柜门').length;
  const drawerFronts = parts.filter(p => p.name === '抽屉面板').length;
  const rodCount = parts.filter(p => p.name === '挂衣杆').length;
  const hardware = horizontalCount * 5 + (design.bays + 1) * 4 + (design.deskBay >= 0 ? 28 : 0)
    + doorLeaves * 36 + drawerFronts * 38 + rodCount * 10;
  const cost = round(materialCost + hardware, 2);
  // 跨模块评审修复（V3-CR-02）：制造成本与材料利用率统一取自 T08 真实排料/连接件/装配计算，
  // 避免近似估算与工程导出不一致。
  const nesting = context.nesting ?? nestPanels(parts, req);
  const connectors = context.connectors ?? planConnectors(parts, design, req);
  const assembly = context.assembly ?? planAssembly(parts, connectors.connectors, design);
  const mfg = context.mfg ?? manufacturingCost(req, design, parts, nesting, connectors, assembly);
  const mfgTotal = round(mfg.total, 2);

  const shelfBoards = parts.filter(p => HORIZONTAL.has(p.name) && p.name !== '顶板' && p.name !== '桌板');
  const usableShelfArea = shelfBoards.reduce((sum, p) => sum + p.w * p.d / 1e6, 0);
  const referenceArea = req.width * req.depth / 1e6 * 4.5;
  const storage = round(100 * clamp(usableShelfArea / referenceArea, 0, 1));

  const clear = (req.width - (design.bays + 1) * t) / design.bays;
  const panelDepth = req.depth - (design.backPanel ? 6 : 0);
  const proportions = clamp(req.depth / req.height / 0.26, 0, 1);
  const spanMargin = clamp(1 - clear / (mat.span * t / 18), 0, 1);
  const baseStability = clamp(20 + 30 * proportions + 12 * spanMargin + 15 * (design.backPanel ? 1 : 0) + 12 * (t / 21) + 8 * mat.strength, 0, 100);
  const failed = structural.checks.filter(c => !c.ok);
  const stability = round(clamp(baseStability - 10 * failed.length, 0, 100));
  const deflectionChecks = structural.checks.filter(c => c.name.includes('挠度'));
  const deflectionBonus = deflectionChecks.length
    ? deflectionChecks.reduce((s, c) => s + (c.ok ? 8 * clamp(1 - c.value / c.limit, 0, 1) : 0), 0) / deflectionChecks.length
    : 0;
  const structuralScore = round(clamp(100 - failed.reduce((s, c) => s + (STRUCTURAL_PENALTY[c.name] ?? 10), 0) + deflectionBonus, 0, 100));

  const dh = deskTopY(parts);
  const deskScore = dh === null ? 100 : clamp(100 - 2 * Math.abs(dh - ergo.deskHeight), 0, 100);
  const shelfSpaces = storagePlan.shelfSpaces ?? [];
  const shelfSurfaces = shelfSpaces.filter(s => s.kind === 'shelf');
  const comfortable = shelfSurfaces.filter(s =>
    s.shelfY >= ergo.comfortableShelfMin && s.shelfY <= ergo.comfortableShelfMax && s.shelfY <= ergo.reachMax);
  const shelfScore = shelfSurfaces.length ? 100 * comfortable.length / shelfSurfaces.length : 0;
  const totalItems = storagePlan.placements.reduce((s, p) => s + p.total, 0);
  const assignedItems = storagePlan.placements.reduce((s, p) => s + p.assigned, 0);
  const assignmentRatio = totalItems ? assignedItems / totalItems : 1;
  const ergonomicsScore = round(0.45 * deskScore + 0.25 * shelfScore + 0.30 * assignmentRatio * 100);
  const comfort = round(0.55 * shelfScore + 0.45 * deskScore);

  const violations = [];
  if (clear < 260) violations.push('单格净宽不足260mm');
  if (clear > mat.span * t / 18) violations.push('板材教学跨度阈值超限');
  if (req.needs?.desk && dh === null) violations.push('缺少桌面');
  if (dh !== null && (clear < 600 || panelDepth < 400)) violations.push('桌面净宽或进深不足');
  if (req.needs?.storage && design.shelves.reduce((a, b) => a + b, 0) < 2) violations.push('收纳层板不足2块');
  if (req.needs?.display && design.shelves.reduce((a, b) => a + b, 0) < 1) violations.push('缺少可展示层板');
  for (const c of failed) violations.push(`${c.name}不达标：${c.value}${c.unit}（限值 ${c.limit}${c.unit}）`);
  for (const issue of storagePlan.issues) violations.push('物品规划：' + issue);
  if (cost > req.budget) violations.push('估算成本超预算 ' + round(cost - req.budget) + ' 元');
  if (dh !== null && Math.abs(dh - ergo.deskHeight) > 30)
    violations.push(`桌面高度 ${round(dh)}mm 与身高推荐 ${ergo.deskHeight}mm 偏差超过 30mm`);

  const warnings = [];
  const highShelves = shelfSurfaces.filter(s => s.shelfY > ergo.reachMax);
  if (highShelves.length) warnings.push(`${highShelves.length} 层高于站立最大取物高 ${ergo.reachMax}mm，建议放置低频物品`);
  if (nesting.utilization * 100 < 60) warnings.push(`标准板利用率 ${round(nesting.utilization * 100, 1)}% 偏低，可合并同规格板件`);
  if (mfgTotal > req.budget) warnings.push(`全流程制造成本 ¥${mfgTotal} 高于预算 ¥${req.budget}（含整板采购、封边、五金与装配工时，非板件净料成本）`);
  if (!design.backPanel) warnings.push('无背板，重物靠墙摆放时建议加装防倾固定点');
  if (cost > req.budget * 0.95 && cost <= req.budget) warnings.push('成本接近预算上限，未含运输与安装费用');

  return {
    cost, storage, stability, ergonomics: ergonomicsScore, comfort,
    materialUtilization: round(nesting.utilization * 100, 1), manufacturingCost: mfgTotal, structuralScore,
    materialArea: round(materialArea, 3), violations, warnings
  };
}

/** 汇总结构、真实板件物品规划、人体工学与预算验证。 */
export function verifySolution(req, design, context = {}) {
  const parts = context.parts ?? buildCustomGeometry(req, design).parts;
  const structural = context.structural ?? structuralCheck(req, design, parts);
  const storagePlan = context.storagePlan ?? planStorage(req, parts);
  const metrics = context.metrics ?? evaluateCustom(req, design, { ...context, parts, structural, storagePlan });
  const ergo = context.ergonomics ?? (req.ergonomics ?? computeErgonomics(req.userHeight ?? 170));
  const items = [];

  for (const c of structural.checks) {
    items.push({ stage: 'structural', name: c.name, ok: c.ok,
      detail: `${c.value}${c.unit}，限值 ${c.limit}${c.unit}；${c.advice}`, severity: c.ok ? 'info' : 'error' });
  }
  const collision = partsOverlap(parts);
  items.push({ stage: 'geometry', name: '板件零重叠', ok: !collision,
    detail: collision ? `板件 ${collision[0]} 与 ${collision[1]} 发生体积重叠` : `${parts.length} 块板件无体积重叠`,
    severity: collision ? 'error' : 'info' });

  for (const p of storagePlan.placements) {
    const unit = (p.kind && p.total === 1) ? '' : '件';
    items.push({ stage: 'storage', name: `物品分配：${p.label}`, ok: p.ok,
      detail: `${p.assigned}/${p.total}${unit}；${p.reason}`, severity: p.ok ? 'info' : 'error' });
  }
  const dh = deskTopY(parts);
  const deskOk = dh === null ? !req.needs?.desk : Math.abs(dh - ergo.deskHeight) <= 30;
  items.push({ stage: 'ergonomics', name: '桌面高度匹配', ok: deskOk,
    detail: dh === null ? '未设置桌面' : `桌面高 ${round(dh)}mm，身高推荐 ${ergo.deskHeight}mm`,
    severity: deskOk ? 'info' : 'error' });
  const shelfSurfaces = (storagePlan.shelfSpaces ?? []).filter(s => s.kind === 'shelf');
  const comfortableCount = shelfSurfaces.filter(s =>
    s.shelfY >= ergo.comfortableShelfMin && s.shelfY <= ergo.comfortableShelfMax && s.shelfY <= ergo.reachMax).length;
  const shelfShare = shelfSurfaces.length ? comfortableCount / shelfSurfaces.length : 1;
  items.push({ stage: 'ergonomics', name: '舒适取物区覆盖', ok: shelfShare >= 0.3,
    detail: `${comfortableCount}/${shelfSurfaces.length} 层位于 ${ergo.comfortableShelfMin}–${ergo.comfortableShelfMax}mm`,
    severity: shelfShare >= 0.3 ? 'info' : 'warning' });
  items.push({ stage: 'budget', name: '预算控制（板件净料+基础五金）', ok: metrics.cost <= req.budget,
    detail: `真实板件成本 ¥${metrics.cost}，预算 ¥${req.budget}`, severity: metrics.cost <= req.budget ? 'info' : 'error' });
  const nesting = context.nesting ?? nestPanels(parts, req);
  const mfgOk = metrics.manufacturingCost <= req.budget;
  items.push({ stage: 'manufacturing', name: '全流程制造成本（整板+封边+五金+装配）', ok: mfgOk,
    detail: `¥${metrics.manufacturingCost}（${nesting.sheetCount} 张标准板，利用率 ${round(nesting.utilization * 100, 1)}%），预算 ¥${req.budget}`,
    severity: mfgOk ? 'info' : 'warning' });

  const errors = items.filter(i => i.severity === 'error').length;
  const warnings = items.filter(i => i.severity === 'warning').length;
  const totalItems = storagePlan.placements.reduce((s, p) => s + p.total, 0);
  const assignedItems = storagePlan.placements.reduce((s, p) => s + p.assigned, 0);
  const storageScore = totalItems ? 100 * assignedItems / totalItems : 100;
  const costScore = 100 * clamp(1 - metrics.cost / req.budget, 0, 1);
  const base = 0.30 * metrics.structuralScore + 0.25 * metrics.ergonomics +
    0.20 * storageScore + 0.15 * costScore + 0.10 * metrics.materialUtilization;
  return { pass: errors === 0, items, score: round(clamp(base - errors * 10 - warnings * 2, 0, 100)) };
}

// ---------------- 形态模板与确定性局部搜索 ----------------

const MODULE_NAMES = {
  door: '柜门', drawer: '抽屉塔', wardrobe: '衣柜', tv: '电视位',
  desk: '书桌位', open: '开放格'
};
const moduleSummary = d => (d.modules || []).map(m => {
  const segs = Array.isArray(m.stack) && m.stack.length ? m.stack : [m];
  return segs.map(s => {
    const base = MODULE_NAMES[s.type] || s.type;
    if (s.type === 'drawer') return `${s.shelves ?? m.shelves ?? 2}层抽屉`;
    if (s.doorStyle === 'glass') return '玻璃门' + (s.type === 'door' ? '上柜' : '');
    if (s.doorStyle === 'louver') return '百叶门';
    if (s.zone && s.zone[0] >= 0.5) return base + '上柜';
    if (s.zone && s.zone[1] <= 0.4) return base + '地柜';
    return base;
  }).join('/');
}).join(' + ');

const LAYOUT_SPECS = [
  {
    id: 'v3-balanced', layout: 'balanced', name: '均衡工作型',
    tagline: '书桌居中 · 双侧均衡开放格 · 背板加固',
    desiredBays: 2, deskPosition: 'center', backPanel: true, thickness: 18,
    material: () => 'bamboo', paletteIndex: 0,
    prefer: (d, req, preset) => {
      const center = (d.bays - 1) / 2;
      const spread = Math.max(...d.shelves) - Math.min(...d.shelves);
      const totalShelves = d.shelves.reduce((a, b) => a + b, 0);
      return 100
        - 15 * Math.abs(d.deskBay - center)
        - 8 * spread
        - 4 * Math.abs(totalShelves - 2 * d.bays)
        + (d.backPanel ? 18 : -18)
        + (d.thickness === 18 ? 12 : d.thickness === 21 ? 6 : -10)
        + (d.material === preset.material ? 16 : d.material === 'bamboo' ? 10 : d.material === 'plywood' ? 4 : -10);
    },
    describe: (d, m, sp) =>
      `${d.bays} 格均衡布局（${moduleSummary(d)}），书桌位于第 ${d.deskBay + 1} 格，层板分布 ${d.shelves.join('/')}，`
      + `${d.material} ${d.thickness}mm${d.backPanel ? ' 含背板' : ' 开放式背板'}；`
      + `兼顾工作、展示与封闭收纳，物品 ${sp.placements.filter(p => p.ok).length}/${sp.placements.length} 类全部落位。`
  },
  {
    id: 'v3-studio', layout: 'studio', name: '开放展示型',
    tagline: '左侧大书桌 · 开放陈列格 · 无背板通透外观',
    desiredBays: 2, deskPosition: 'left', backPanel: false, thickness: 18,
    material: () => 'bamboo', paletteIndex: 2,
    prefer: (d, req, preset) => {
      const maxS = Math.max(...d.shelves), minS = Math.min(...d.shelves);
      const totalShelves = d.shelves.reduce((a, b) => a + b, 0);
      return 100
        - 25 * Math.abs(d.deskBay - 0)
        - 10 * Math.abs(totalShelves - (2 * d.bays + 2))
        + (d.backPanel ? -30 : 30)
        + (maxS - minS >= 2 ? 18 : -10)
        + (d.material === 'bamboo' ? 18 : d.material === 'plywood' ? 4 : -12)
        + (d.thickness === 18 ? 12 : d.thickness === 21 ? 0 : -15)
        + (d.material === preset.material ? 6 : 0);
    },
    describe: (d, m, sp) =>
      `${d.bays} 格开放展示布局（${moduleSummary(d)}），书桌置于左侧第 ${d.deskBay + 1} 格形成宽工作区，`
      + `其余格层板密集用于陈列（${d.shelves.join('/')}），${d.thickness}mm ${d.material} 无背板通透设计，`
      + `便于展示与拿取；材料利用率 ${m.materialUtilization}%，成本 ¥${m.cost}。`
  },
  {
    id: 'v3-storage-wall', layout: 'storage-wall', name: '收纳强化型',
    tagline: '多格密集层板 · 全背板封闭 · 抽屉/柜门预留',
    desiredBays: 3, deskPosition: 'right', backPanel: true, thickness: 21,
    material: () => 'plywood', paletteIndex: 1,
    prefer: (d, req, preset) => {
      const totalShelves = d.shelves.reduce((a, b) => a + b, 0);
      return 100
        - 20 * Math.abs(d.deskBay - (d.bays - 1))
        + 8 * clamp(totalShelves - 2 * d.bays, -4, 8)
        + (d.backPanel ? 25 : -25)
        + (d.thickness === 21 ? 18 : d.thickness === 18 ? 0 : -15)
        + (d.material === 'plywood' ? 14 : d.material === 'MDF' ? 8 : d.material === 'bamboo' ? 2 : -10)
        + (d.material === preset.material ? 4 : 0);
    },
    describe: (d, m, sp) =>
      `${d.bays} 格收纳强化布局（${moduleSummary(d)}），书桌靠右第 ${d.deskBay + 1} 格，其余格以高密度层板与全背板构成封闭储物墙`
      + `（${d.shelves.join('/')}），${d.thickness}mm ${d.material} 承载更强，结构评分 ${m.structuralScore}；`
      + `柜门/抽屉按真实相邻板件生成铰链与滑轨连接。`
  }
];

function deskBayCap(req, t = 18) {
  return clamp(Math.floor((req.width - t) / (600 + t)), 1, clamp(Math.floor(req.width / 280), 1, 5));
}

function templateDesign(req, spec, ergo) {
  const maxBays = clamp(Math.floor(req.width / 280), 1, 5);
  const bays = clamp(Math.min(spec.desiredBays, deskBayCap(req, spec.thickness)), 1, maxBays);
  const deskBay = req.needs?.desk === false ? -1
    : spec.deskPosition === 'left' ? 0 : spec.deskPosition === 'right' ? bays - 1 : Math.floor((bays - 1) / 2);
  const shelves = Array.from({ length: bays }, (_, i) =>
    i === deskBay ? (spec.layout === 'studio' ? 1 : 2) : (spec.layout === 'storage-wall' ? 4 : spec.layout === 'studio' ? 5 : 3));
  return {
    bays, deskBay, shelves, thickness: spec.thickness, material: spec.material(req), backPanel: spec.backPanel,
    layout: spec.layout, deskHeight: ergo.deskHeight
  };
}

function neighborsOf(design, req) {
  const out = [];
  const maxBays = clamp(Math.floor(req.width / 280), 1, 5);
  const add = patch => {
    const d = { ...design, ...patch, shelves: [...(patch.shelves ?? design.shelves)] };
    if (d.deskBay >= d.bays) d.deskBay = d.bays - 1;
    if (d.modules && d.modules.length !== d.bays) d.modules = undefined;
    out.push(d);
  };
  for (const delta of [-1, 1]) {
    const bays = design.bays + delta;
    if (bays >= 1 && bays <= maxBays) {
      const shelves = Array.from({ length: bays }, (_, i) => design.shelves[i] ?? 2);
      add({ bays, shelves, deskBay: req.needs?.desk === false ? -1 : clamp(design.deskBay, 0, bays - 1) });
    }
  }
  if (design.deskBay >= 0 && req.needs?.desk !== false) {
    for (const delta of [-1, 1]) {
      const deskBay = design.deskBay + delta;
      if (deskBay >= 0 && deskBay < design.bays) add({ deskBay });
    }
  }
  for (let i = 0; i < design.bays; i++) {
    for (const delta of [-1, 1]) {
      const shelves = [...design.shelves];
      shelves[i] = clamp(shelves[i] + delta, 0, 6);
      add({ shelves });
    }
  }
  for (const t of THICKNESSES) if (t !== design.thickness) add({ thickness: t });
  for (const mat of MATERIAL_NAMES) if (mat !== design.material) add({ material: mat });
  add({ backPanel: !design.backPanel });
  return out;
}

function shelfPatterns(bays) {
  const patterns = [];
  for (let k = 0; k <= 5; k++) patterns.push(Array(bays).fill(k));
  if (bays >= 2) {
    patterns.push(Array.from({ length: bays }, (_, i) => i === 0 ? 1 : 5));
    patterns.push(Array.from({ length: bays }, (_, i) => i === bays - 1 ? 1 : 5));
    patterns.push(Array.from({ length: bays }, (_, i) => i === 0 ? 2 : 4));
  }
  return patterns;
}

/** 忽略预算寻找最低可行成本，用于给出可修复的具体预算建议。 */
function findCheapestViableCost(req, ergo) {
  let best = Infinity;
  const maxBays = clamp(Math.floor(req.width / 280), 1, 5);
  for (let bays = 1; bays <= maxBays; bays++) {
    const deskBays = req.needs?.desk === false ? [-1] : Array.from({ length: bays }, (_, i) => i);
    for (const deskBay of deskBays) for (const t of THICKNESSES) {
      const clear = (req.width - (bays + 1) * t) / bays;
      if (deskBay >= 0 && clear < 600) continue;
      for (const material of MATERIAL_NAMES) for (const backPanel of [false, true]) {
        for (const shelves of shelfPatterns(bays)) {
          const design = { bays, deskBay, shelves, thickness: t, material, backPanel, deskHeight: ergo.deskHeight };
          let parts;
          try { parts = buildCustomGeometry(req, design).parts; } catch { continue; }
          const structural = structuralCheck(req, design, parts);
          if (!structural.pass) continue;
          const storagePlan = planStorage(req, parts);
          if (!storagePlan.feasible) continue;
          const dh = deskTopY(parts);
          if (dh !== null && Math.abs(dh - ergo.deskHeight) > 30) continue;
          const metrics = evaluateCustom(req, design, { parts, structural, storagePlan, ergonomics: ergo });
          if (metrics.ergonomics >= 70 && metrics.cost < best) best = metrics.cost;
        }
      }
    }
  }
  return Number.isFinite(best) ? best : NaN;
}

function diagnose(req, design, metrics, storagePlan, structural, ergo) {
  const conflicts = [...new Set([
    ...metrics.violations,
    ...structural.checks.filter(c => !c.ok).map(c => `${c.name} ${c.value}${c.unit} 超限（限值 ${c.limit}${c.unit}）`),
    ...storagePlan.issues
  ])];
  if (!conflicts.length) conflicts.push('当前约束下未找到同时满足预算、结构与物品规划的方案');

  const suggestions = [];
  if (metrics.cost > req.budget) {
    const minCost = findCheapestViableCost(req, ergo);
    if (Number.isFinite(minCost)) suggestions.push(`预算提高至 ${Math.ceil(minCost / 10) * 10} 元（最低可行方案约 ¥${Math.ceil(minCost)}）`);
    else suggestions.push('预算提高至 1500 元以上，或放宽物品/结构约束');
  }
  const t = design.thickness;
  const clear = (req.width - (design.bays + 1) * t) / design.bays;
  if (design.deskBay >= 0 && clear < 600) {
    const needed = Math.ceil(600 * design.bays + (design.bays + 1) * t);
    suggestions.push(`宽度增加至 ${needed} mm（或减少分格数至 ${deskBayCap(req, t)} 格以保证桌面净宽 ≥600mm）`);
  }
  const deflect = structural.checks.find(c => c.name.includes('挠度') && !c.ok);
  if (deflect) suggestions.push(`将板厚加至 ${nextThickness(t)}mm 或更换为更高模量板材（bamboo E=4500MPa），也可增加分格减小跨度`);
  const tip = structural.checks.find(c => c.name === '抗倾覆代理' && !c.ok);
  if (tip) {
    const needDepth = Math.ceil((0.24 - (design.backPanel ? 0.06 : 0) - (req.anchored === false ? 0 : 0.04)) * req.height);
    suggestions.push(`深度增加至 ${needDepth} mm，并启用背板与墙面防倾固定`);
  }
  if (storagePlan.issues.length) {
    const needed = Math.ceil(req.width * 1.2);
    suggestions.push(`增加开放格层板数量或将宽度增加至约 ${needed} mm 以容纳全部物品`);
  }
  if (!suggestions.length) suggestions.push('适当放宽预算或增大可用宽/深/高后重新生成方案');
  return { conflicts, suggestions: [...new Set(suggestions)] };
}

function geneKey(design) {
  return JSON.stringify([design.bays, design.deskBay, design.shelves, design.thickness, design.material, design.backPanel,
    design.layout, design.modules || []]);
}

const STYLE_DOOR_STYLE = { 原木: 'frame', 现代: 'panel', 工业: 'louver' };
const seg = (type, lo, hi, extra = {}) => ({ type, zone: [lo, hi], ...extra });

/**
 * 按需求信号（风格、款式关键词、预算、物品、身高）与布局形态，把封闭柜/抽屉/玻璃门/百叶门
 * 以「竖直分段」方式装配到非桌位开间，使三个方案长出不同形状而非同一排方格。
 */
function assignModules(layout, design, req) {
  const f = new Set(Array.isArray(req.features) ? req.features : []);
  const style = req.style ?? '原木';
  const base = STYLE_DOOR_STYLE[style] ?? 'frame';
  const budget = Number(req.budget) || 0;
  const mods = Array.from({ length: design.bays }, (_, i) => ({
    type: i === design.deskBay ? 'desk' : 'open',
    shelves: design.shelves[i]
  }));
  const openBays = mods.map((m, i) => i).filter(i => mods[i].type === 'open');
  const wantGlass = f.has('glass') || style === '现代';
  const wantLouver = f.has('louver') || style === '工业';
  const wantWardrobe = f.has('wardrobe');
  const wantTv = f.has('tv');
  const wantWall = f.has('wall');
  // 均衡工作型的上柜默认做玻璃展示柜，与下柜实木抽屉、开放陈列格形成款式差异
  const upperStyle = wantLouver ? 'louver'
    : (wantGlass || style === '现代' || layout === 'balanced') ? 'glass' : base;
  const lowerStyle = wantLouver ? 'louver' : base;
  const drawerCount = f.has('drawer') || budget >= 2400 ? 3 : 2;

  if (layout === 'balanced') {
    // 玻璃/框线吊柜 + 中部开放陈列 + 下部抽屉地柜
    if (openBays.length) {
      const i = openBays[0];
      mods[i] = {
        type: 'door', shelves: mods[i].shelves,
        stack: [seg('door', 0.60, 1, { doorStyle: upperStyle }),
          seg('drawer', 0, 0.34, { shelves: drawerCount, doorStyle: lowerStyle })]
      };
    }
    if (openBays.length > 1 && (wantWardrobe || wantTv || wantGlass || budget >= 2600)) {
      const i = openBays[1];
      mods[i] = wantWardrobe
        ? { type: 'wardrobe', shelves: 0, stack: [seg('wardrobe', 0.05, 1, { doorStyle: base })] }
        : { type: 'door', shelves: mods[i].shelves, stack: [seg('door', 0.70, 1, { doorStyle: upperStyle })] };
    }
  } else if (layout === 'studio') {
    // 宽书桌 + 高密度开放错层 + 低位地柜（可选玻璃吊柜），强调通透与展示
    if (openBays.length) {
      const i = openBays[0];
      const stack = [seg('door', 0, 0.27, { doorStyle: wantLouver ? 'louver' : base })];
      if (wantWall || wantGlass) stack.push(seg('door', 0.80, 1, { doorStyle: upperStyle }));
      mods[i] = { type: 'door', shelves: mods[i].shelves, stack };
    }
    if (openBays.length > 1) {
      const i = openBays[1];
      mods[i] = wantTv
        ? { type: 'tv', shelves: mods[i].shelves, stack: [seg('tv', 0.30, 0.95)] }
        : { type: 'drawer', shelves: 2, stack: [seg('drawer', 0, 0.30, { shelves: 2, doorStyle: lowerStyle })] };
    }
  } else if (layout === 'storage-wall') {
    // 抽屉塔 + 上柜，另一格衣柜/百叶门 + 底部抽屉，构成封闭储物墙
    if (openBays.length) {
      const i = openBays[0];
      mods[i] = {
        type: 'drawer', shelves: drawerCount,
        stack: [seg('drawer', 0, 0.60, { shelves: drawerCount, doorStyle: lowerStyle }),
          seg('door', 0.63, 1, { doorStyle: upperStyle })]
      };
    }
    if (openBays.length > 1) {
      const i = openBays[1];
      mods[i] = wantWardrobe
        ? { type: 'wardrobe', shelves: 0, stack: [seg('wardrobe', 0.05, 1, { doorStyle: base })] }
        : {
          type: 'door', shelves: 0,
          stack: [seg('drawer', 0, 0.28, { shelves: 2, doorStyle: lowerStyle }),
            seg('door', 0.31, 1, { doorStyle: wantLouver ? 'louver' : base })]
        };
    }
    if (openBays.length > 2 && wantTv) {
      const i = openBays[2];
      mods[i] = { type: 'tv', shelves: mods[i].shelves, stack: [seg('tv', 0.30, 0.95)] };
    }
  }
  return mods;
}

/**
 * 生成 3 个布局与外观明显不同的可行方案；无可行解时返回带冲突诊断与修复建议的数组。
 */
export function generateLayouts(req) {
  const ergo = req.ergonomics ?? computeErgonomics(req.userHeight ?? 170);
  const custom = Boolean(req.custom || req.userHeight || req.ergonomics);
  const targetDeskHeight = custom ? ergo.deskHeight : 740;
  const preset = STYLE_PRESETS[req.style] ?? STYLE_PRESETS['原木'];
  const opt = optimize(req); // 1.0 Pareto 候选作为种子，同时完成 1.0 合法性校验
  const seeds = [...opt.solutions.map(s => s.design), opt.baseline.design];
  const palette = [preset.finish, preset.palette[2], preset.palette[1]];

  const cache = new Map();
  function scoreCandidate(design, spec) {
    const key = sig(design) + '|' + spec.layout;
    if (cache.has(key)) return cache.get(key);
    let result;
    try {
      const parts = buildCustomGeometry(req, design).parts;
      const structural = structuralCheck(req, design, parts);
      const storagePlan = planStorage(req, parts);
      const metrics = evaluateCustom(req, design, { parts, structural, storagePlan, ergonomics: ergo });
      const verification = verifySolution(req, design, { parts, structural, storagePlan, metrics, ergonomics: ergo });
      const totalItems = storagePlan.placements.reduce((s, p) => s + p.total, 0);
      const assigned = storagePlan.placements.reduce((s, p) => s + p.assigned, 0);
      const assignment = totalItems ? assigned / totalItems : 1;
      const costScore = 100 * clamp(1 - metrics.cost / req.budget, 0, 1);
      const templateFit = clamp(spec.prefer(design, req, preset), 0, 100);
      const penalty =
        (metrics.cost > req.budget ? 55 + 0.06 * (metrics.cost - req.budget) : 0) +
        32 * structural.checks.filter(c => !c.ok).length +
        25 * (1 - assignment) + 20 * storagePlan.issues.length +
        6 * metrics.violations.length +
        2 * verification.items.filter(i => i.severity === 'warning').length;
      const objective = 0.15 * metrics.storage + 0.18 * metrics.ergonomics + 0.12 * metrics.stability +
        0.10 * metrics.materialUtilization + 0.15 * costScore + 0.30 * templateFit - penalty;
      result = { design, parts, structural, storagePlan, metrics, verification, objective };
    } catch {
      result = { design, objective: -1e6 };
    }
    cache.set(key, result);
    return result;
  }
  const cmp = (a, b) => b.objective - a.objective || sig(a.design).localeCompare(sig(b.design));

  const plans = [];
  const usedGenes = new Set();
  for (let idx = 0; idx < LAYOUT_SPECS.length; idx++) {
    const spec = LAYOUT_SPECS[idx];
    const finish = palette[idx];
    const normalize = d => {
      const base = { ...d, shelves: [...d.shelves], layout: spec.layout, finish, deskHeight: targetDeskHeight };
      return { ...base, modules: assignModules(spec.layout, base, req) };
    };
    const starts = [normalize(templateDesign(req, spec, ergo)), ...seeds.map(normalize)];
    const pool = new Map();
    for (const start of starts) {
      const scored = scoreCandidate(start, spec);
      if (scored.objective > -1e5) pool.set(sig(start), scored);
    }
    // 从最优 3 个起点做确定性爬山局部搜索
    const roots = [...pool.values()].sort(cmp).slice(0, 3);
    for (const root of roots) {
      let current = root;
      for (let iter = 0; iter < 30; iter++) {
        let best = current;
        for (const neighbor of neighborsOf(current.design, req)) {
          const scored = scoreCandidate(normalize(neighbor), spec);
          if (scored.objective > -1e5 && cmp(scored, best) < 0) best = scored;
        }
        if (best === current) break;
        current = best;
      }
    }
    const diversity = c => [...usedGenes].reduce((best, g) => {
      const a = JSON.parse(g), b = c.design;
      const diff = ['bays', 'deskBay', 'thickness', 'material', 'backPanel'].filter(k => a[k] !== b[k]).length
        + (JSON.stringify(a.shelves) !== JSON.stringify(b.shelves) ? 1 : 0);
      return Math.max(best, diff * 4);
    }, 0);
    const ranked = [...pool.values()].sort((a, b) =>
      (b.objective + diversity(b)) - (a.objective + diversity(a)) || cmp(a, b));
    const chosen = ranked.find(c => !usedGenes.has(geneKey(c.design))) ?? ranked[0];
    if (!chosen) throw new RangeError('无法生成家具设计方案，请检查输入约束');
    usedGenes.add(geneKey(chosen.design));
    const { design, parts, structural, storagePlan, metrics, verification } = chosen;
    const feasible = verification.pass && storagePlan.feasible && metrics.cost <= req.budget && !partsOverlap(parts);
    const plan = {
      id: spec.id,
      name: spec.name,
      layout: spec.layout,
      design,
      metrics,
      verification,
      parts,
      storagePlan,
      ergonomics: { ...ergo, deskHeight: deskTopY(parts) ?? targetDeskHeight },
      description: spec.describe(design, metrics, storagePlan),
      feasible
    };
    if (!feasible) Object.assign(plan, diagnose(req, design, metrics, storagePlan, structural, ergo));
    plans.push(plan);
  }
  return plans;
}
