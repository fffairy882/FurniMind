import assert from 'node:assert/strict';
import { parseIntent, optimize } from '../src/optimizer.js';
import { buildGeometry, exportSVG } from '../src/geometry.js';
import {
  SHEET, panelDims, nestPanels, planConnectors, planAssembly, manufacturingCost,
  exportNestingSVG, exportConnectorCSV, exportAssemblyJSON, exportManufacturingReportHTML,
  exportCutList, exportHardware, exportDrillingSVG
} from '../src/manufacturing.js';

const req = parseIntent(''); // 1.0 默认需求：1800×2400×500
const design = optimize(req).solutions[0].design;
const { parts, bom } = buildGeometry(req, design);
const AXES = [['x', 'w'], ['y', 'h'], ['z', 'd']];

function bbox(p) {
  return {
    x: [p.x - p.w / 2, p.x + p.w / 2],
    y: [p.y - p.h / 2, p.y + p.h / 2],
    z: [p.z - p.d / 2, p.z + p.d / 2]
  };
}
function adjacentPairs(list, gapLimit = 4) {
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const ba = bbox(list[i]), bb = bbox(list[j]);
      const gaps = {}, overlaps = {};
      for (const [axis] of AXES) {
        gaps[axis] = Math.max(ba[axis][0] - bb[axis][1], bb[axis][0] - ba[axis][1]);
        overlaps[axis] = Math.min(ba[axis][1], bb[axis][1]) - Math.max(ba[axis][0], bb[axis][0]);
      }
      const ok = AXES.some(([axis]) => gaps[axis] >= -0.01 && gaps[axis] <= gapLimit &&
        AXES.every(([o]) => o === axis || overlaps[o] > 1));
      if (ok) pairs.push(list[i].id + '|' + list[j].id);
    }
  }
  return pairs;
}
function assertNestingValid(nesting, expectedParts = []) {
  assert.equal(nesting.sheet.w, 2440);
  assert.equal(nesting.sheet.h, 1220);
  assert.equal(nesting.kerf, 4);
  assert.ok(Array.isArray(nesting.sheets));
  for (const sheet of nesting.sheets) {
    const placed = sheet.placements;
    assert.equal(sheet.usedArea, Number(placed.reduce((s, pl) => s + pl.w * pl.h / 1e6, 0).toFixed(6)));
    assert.ok(Math.abs(sheet.utilization - sheet.usedArea / (SHEET.w * SHEET.h / 1e6)) < 1e-5);
    for (const pl of placed) {
      assert.ok(pl.x >= 0 && pl.y >= 0, '矩形在板内');
      assert.ok(pl.x + pl.w + nesting.kerf <= SHEET.w + 1e-6, '矩形宽度含锯缝在板内');
      assert.ok(pl.y + pl.h + nesting.kerf <= SHEET.h + 1e-6, '矩形高度含锯缝在板内');
    }
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        const sepX = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
        const sepY = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
        assert.ok(sepX >= nesting.kerf - 1e-6 || sepY >= nesting.kerf - 1e-6,
          `含锯缝不重叠：${a.partId} / ${b.partId}`);
      }
    }
    // 同张板必须同厚度同材料
    assert.equal(new Set(placed.map(pl => {
      const p = expectedParts.find(x => x.id === pl.partId);
      return p ? `${panelDims(p).t}|${p.material}` : `${sheet.thickness}|${sheet.material}`;
    })).size, 1, '同张板同厚度同材料');
  }
  const placedArea = nesting.sheets.reduce((s, sh) =>
    s + sh.placements.reduce((u, pl) => u + pl.w * pl.h / 1e6, 0), 0);
  assert.ok(Math.abs(placedArea - nesting.totalArea) < 1e-5, '总展开面积守恒');
  assert.equal(nesting.sheetArea, Number((nesting.sheetCount * SHEET.w * SHEET.h / 1e6).toFixed(6)));
  assert.ok(nesting.utilization > 0 && nesting.utilization <= 1);
  assert.ok(Math.abs(nesting.utilization - nesting.totalArea / nesting.sheetArea) < 1e-5);
  assert.ok(Math.abs(nesting.wastePercent - (100 - nesting.utilization * 100)) < 0.02);
}

// 1. 真实 1.0 默认设计的排料
const nesting = nestPanels(parts, req);
assertNestingValid(nesting, parts);
assert.equal(nesting.unplaced.length, 0);
assert.ok(nesting.sheetCount >= 4 && nesting.sheetCount <= parts.length);
assert.equal(nesting.sheets.reduce((s, sh) => s + sh.placements.length, 0), parts.length);
assert.equal(new Set(nesting.sheets.flatMap(sh => sh.placements.map(pl => pl.partId))).size, parts.length);
assert.ok(Math.abs(nesting.totalArea - parts.reduce((s, p) => s + panelDims(p).area, 0)) < 1e-5);

// 2. 排料边界：超长板件、空输入、旋转与木纹约束
const oversized = { id: 'huge', name: '超长板', x: 0, y: 0, z: 0, w: 3000, h: 600, d: 18, material: 'plywood' };
const edge = nestPanels([...parts, oversized], req);
assertNestingValid(edge, [...parts, oversized]);
assert.equal(edge.unplaced.length, 1);
assert.equal(edge.unplaced[0].partId, 'huge');
assert.ok(edge.unplaced[0].reason.includes('超出'));
assert.equal(edge.sheets.reduce((s, sh) => s + sh.placements.length, 0), parts.length);
const empty = nestPanels([], req);
assert.equal(empty.sheetCount, 0);
assert.equal(empty.totalArea, 0);
assert.equal(empty.utilization, 0);
assert.deepEqual(empty.sheets, []);
assert.deepEqual(empty.unplaced, []);
const noRotate = nestPanels(parts, req, { allowRotate: false });
assertNestingValid(noRotate, parts);
const grain = nestPanels(parts, req, { grain: 'horizontal' });
assertNestingValid(grain, parts);
assert.ok(grain.sheets.every(sh => sh.placements.every(pl => !pl.rotated)));

// 3. 连接件：真实相邻、坐标容差、数量与 summary
const connectors = planConnectors(parts, design, req);
const byId = new Map(parts.map(p => [p.id, p]));
const pairKeys = new Set(adjacentPairs(parts, 4).map(k => k.split('|').sort().join('|')));
const seenPairs = new Set();
assert.equal(connectors.total, connectors.connectors.length);
assert.equal(connectors.summary.total, connectors.connectors.length);
assert.equal(connectors.summary.pairs, pairKeys.size);
assert.equal(Object.values(connectors.summary.byType).reduce((a, b) => a + b, 0), connectors.connectors.length);
for (const c of connectors.connectors) {
  const a = byId.get(c.partA), b = byId.get(c.partB);
  assert.ok(a && b, '板件引用真实存在');
  const key = [c.partA, c.partB].sort().join('|');
  assert.ok(pairKeys.has(key), '连接件来自真实相邻对');
  seenPairs.add(key);
  for (const p of [a, b]) {
    for (const [axis, dim] of AXES) {
      assert.ok(c[axis] >= p[axis] - p[dim] / 2 - 2 && c[axis] <= p[axis] + p[dim] / 2 + 2,
        `坐标落在板件包围盒内 ±2mm：${c.id} ${axis} ${p.id}`);
    }
  }
  assert.ok(c.spec && c.type && c.id);
}
assert.equal(seenPairs.size, pairKeys.size, '每组真实相邻均有连接件');

// 4. 装配：板件唯一、依赖不倒置、时长公式
const assembly = planAssembly(parts, connectors.connectors, design);
const listed = assembly.steps.flatMap(s => s.parts);
assert.equal(listed.length, parts.length);
assert.equal(new Set(listed).size, parts.length, '每块板件且仅出现一次');
assert.deepEqual(new Set(listed), new Set(parts.map(p => p.id)));
const rank = title => assembly.order.indexOf(title);
assert.ok(rank('立板定位') < rank('层板装配'));
assert.ok(rank('底板与顶板安装') < rank('层板装配'));
assert.ok(rank('层板装配') < rank('背板固定'));
assert.ok(rank('背板固定') < rank('桌板安装'));
if (rank('门板、抽屉与功能模块') >= 0)
  assert.ok(rank('桌板安装') < rank('门板、抽屉与功能模块'));
assert.equal(assembly.order.at(-1), '五金紧固与调试');
assert.equal(assembly.totalSteps, assembly.steps.length);
assert.equal(assembly.totalMinutes, Number(assembly.steps.reduce((s, st) => s + st.durationMin, 0).toFixed(2)));
for (const st of assembly.steps) {
  assert.equal(st.durationMin, Number((2 + 0.6 * st.parts.length + 0.15 * st.connectors.length).toFixed(2)));
}
assert.equal(assembly.steps.flatMap(s => s.connectors).length, connectors.total, '连接件不重不漏');
assert.deepEqual(planAssembly([], [], design), { steps: [], totalSteps: 0, totalMinutes: 0, order: [] });

// 5. 制造成本：各项之和与张数联动
const cost = manufacturingCost(req, design, parts, nesting, connectors, assembly);
assert.equal(cost.total, Number((cost.sheetCost + cost.edgeBandingCost + cost.connectorCost + cost.laborCost).toFixed(2)));
assert.equal(cost.sheetCost, Number(cost.breakdown.sheets.reduce((s, sh) => s + sh.cost, 0).toFixed(2)));
assert.equal(cost.connectorCost, Number(Object.entries(connectors.summary.byType)
  .reduce((s, [type, n]) => s + n * cost.breakdown.connectorUnitPrices[type], 0).toFixed(2)));
assert.equal(cost.laborCost, Number((assembly.totalMinutes * 0.6).toFixed(2)));
const moreSheets = { ...nesting, sheets: [...nesting.sheets, ...nesting.sheets.map(s => ({ ...s, id: s.id + 'x' }))],
  sheetCount: nesting.sheetCount * 2 };
const costMore = manufacturingCost(req, design, parts, moreSheets, connectors, assembly);
assert.ok(costMore.sheetCost > cost.sheetCost && costMore.total > cost.total, '张数变化导致成本变化');

// 6. 四种导出文件内容与格式
const svg = exportNestingSVG(nesting, req);
assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
assert.ok(!/NaN|Infinity|undefined/.test(svg));
assert.ok(svg.includes('板材 S1') && svg.includes('利用率') && svg.includes('FurniMind'));
assert.equal((svg.match(/<rect /g) || []).length,
  1 + nesting.sheets.length + nesting.sheets.reduce((s, sh) => s + sh.placements.length, 0));
const csv = exportConnectorCSV(connectors);
assert.ok(csv.startsWith('\uFEFF'), 'CSV UTF-8 BOM');
assert.ok(csv.includes('"连接件编号","类型","板件A","板件B","X(mm)","Y(mm)","Z(mm)","规格"'));
assert.equal(csv.trim().split('\r\n').length, connectors.total + 1);
const json = exportAssemblyJSON(assembly);
assert.deepEqual(JSON.parse(json), assembly);
const html = exportManufacturingReportHTML(req, design);
assert.ok(html.startsWith('<!DOCTYPE html>') && html.includes('排料清单') &&
  html.includes('五金与连接件') && html.includes('装配步骤') && html.includes('制造成本'));
assert.ok(!/undefined|NaN/.test(html));
const degraded = exportManufacturingReportHTML(null, null, {});
assert.ok(degraded.includes('<!DOCTYPE html>') && !/NaN|undefined/.test(degraded));
assert.ok(exportCutList(bom, req, design).startsWith('\uFEFF'));
assert.ok(exportHardware(parts, req, design).startsWith('\uFEFF'));
assert.ok(exportDrillingSVG(parts, req, design).startsWith('<svg'));

// 7. deskHeight 与 modules 扩展（1.0 无字段时 740 不变）
assert.equal(buildGeometry(req, design).parts.find(p => p.name === '桌板').y + design.thickness / 2, 740);
const customDesign = { ...design, deskHeight: 730 };
const customParts = buildGeometry(req, customDesign).parts;
assert.equal(customParts.find(p => p.name === '桌板').y + customDesign.thickness / 2, 730);
assert.ok(exportSVG(customParts, req).includes('730 mm'));
assert.throws(() => buildGeometry(req, { ...design, deskHeight: 650 }), RangeError);
assert.throws(() => buildGeometry(req, { ...design, deskHeight: 820 }), RangeError);

const modReq = { ...req, width: 3000, budget: 6000 };
const modDesign = {
  bays: 6, deskBay: 0, shelves: [2, 2, 0, 0, 0, 0], thickness: 18,
  material: 'plywood', backPanel: true, deskHeight: 730,
  modules: [
    { type: 'desk', shelves: 2 }, { type: 'open', shelves: 2 }, { type: 'door', shelves: 2 },
    { type: 'drawer', shelves: 3 }, { type: 'wardrobe', shelves: 0 }, { type: 'tv', shelves: 0 }
  ]
};
const modGeo = buildGeometry(modReq, modDesign);
const modNames = new Set(modGeo.parts.map(p => p.name));
for (const name of ['柜门', '抽屉面板', '抽屉侧板', '抽屉底板', '抽屉背板', '挂衣杆', '电视背板'])
  assert.ok(modNames.has(name), '模块生成真实板件：' + name);
for (let i = 0; i < modGeo.parts.length; i++) {
  for (let j = i + 1; j < modGeo.parts.length; j++) {
    const a = modGeo.parts[i], b = modGeo.parts[j];
    assert.equal(AXES.every(([axis, dim]) =>
      Math.min(a[axis] + a[dim] / 2, b[axis] + b[dim] / 2) -
      Math.max(a[axis] - a[dim] / 2, b[axis] - b[dim] / 2) > 0.01), false,
    `模块板件零重叠：${a.id} / ${b.id}`);
  }
}
const modArea = modGeo.parts.reduce((s, p) => s + panelDims(p).area, 0);
const bomArea = modGeo.bom.reduce((s, p) => s + panelDims(p).area * p.quantity, 0);
assert.ok(Math.abs(modArea - bomArea) < 1e-6, 'BOM 与板件展开面积一致（evaluateCustom 口径）');
const modNest = nestPanels(modGeo.parts, modReq);
const modConn = planConnectors(modGeo.parts, modDesign, modReq);
const modAsm = planAssembly(modGeo.parts, modConn.connectors, modDesign);
const modCost = manufacturingCost(modReq, modDesign, modGeo.parts, modNest, modConn, modAsm);
assert.equal(modNest.unplaced.length, 0);
assertNestingValid(modNest, modGeo.parts);
assert.ok(modConn.connectors.length > connectors.connectors.length);
assert.equal(modAsm.steps.flatMap(s => s.parts).length, modGeo.parts.length);
assert.equal(modCost.total, Number((modCost.sheetCost + modCost.edgeBandingCost + modCost.connectorCost + modCost.laborCost).toFixed(2)));

console.log(`Manufacturing tests passed: ${parts.length} 1.0 parts -> ${nesting.sheetCount} sheets (${(nesting.utilization * 100).toFixed(1)}%), ` +
  `${connectors.total} connectors / ${connectors.summary.pairs} pairs, ${assembly.totalSteps} steps / ${assembly.totalMinutes} min, ` +
  `cost ¥${cost.total}; modules ${modGeo.parts.length} parts, ${modConn.total} connectors.`);
