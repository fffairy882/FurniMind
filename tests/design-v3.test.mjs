import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, MODULE_TYPES, optimize, parseIntent } from '../src/optimizer.js';
import { buildGeometry } from '../src/geometry.js';
import { computeErgonomics, parseRequirements, planStorage } from '../src/requirements.js';
import {
  generateLayouts, evaluateCustom, structuralCheck, verifySolution,
  buildCustomGeometry, partsOverlap, approximateNesting
} from '../src/design-v3.js';

const EXAMPLE = '我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。';
const baseReq = () => parseRequirements(EXAMPLE);
const panelArea = p => {
  const [a, b] = [p.w, p.h, p.d].sort((x, y) => y - x);
  return a * b / 1e6;
};

test('V3 增量导出与 1.0 接口默认输出不变', () => {
  assert.deepEqual(MATERIALS, { MDF: { price: 80, span: 740, strength: 0.8 },
    plywood: { price: 115, span: 900, strength: 1 }, bamboo: { price: 150, span: 1000, strength: 1.12 } });
  assert.deepEqual([...MODULE_TYPES], ['open', 'desk', 'door', 'drawer', 'wardrobe', 'tv']);
  const req = parseIntent('');
  const run = optimize(req);
  assert.equal(run.solutions.length, 6);
  assert.equal(run.history.length, 25);
  assert.deepEqual(run, optimize(req));
  // deskHeight 缺省或 740 时，定制几何内核与 1.0 buildGeometry 逐字节一致
  for (const s of run.solutions) {
    assert.deepEqual(buildCustomGeometry(req, s.design), buildGeometry(req, s.design));
    assert.deepEqual(buildCustomGeometry(req, { ...s.design, deskHeight: 740 }), buildGeometry(req, s.design));
  }
});

test('示例需求生成 3 个布局与外观明显不同的方案，真实板件零重叠且面积一致', () => {
  const req = baseReq();
  const plans = generateLayouts(req);
  assert.equal(plans.length, 3);
  assert.deepEqual(plans.map(p => p.layout), ['balanced', 'studio', 'storage-wall']);
  const genes = new Set(), partSets = new Set();
  for (const plan of plans) {
    assert.equal(plan.feasible, true);
    assert.equal(plan.verification.pass, true);
    assert.equal(plan.storagePlan.feasible, true);
    assert.equal(plan.design.deskHeight, 730);
    assert.ok(plan.parts.length >= 10);
    assert.equal(partsOverlap(plan.parts), null);
    assert.ok(plan.storagePlan.placements.every(p => p.ok));
    assert.equal(plan.storagePlan.placements.find(p => p.kind === 'book').assigned, 30);
    assert.equal(plan.storagePlan.placements.find(p => p.kind === 'laptop').assigned, 1);
    const realArea = plan.parts.reduce((s, p) => s + panelArea(p), 0);
    assert.ok(Math.abs(plan.metrics.materialArea - realArea) < 0.0011);
    assert.deepEqual(evaluateCustom(req, plan.design, { parts: plan.parts }), plan.metrics);
    assert.ok(plan.metrics.cost <= req.budget);
    assert.ok(plan.metrics.structuralScore >= 90);
    assert.ok(plan.metrics.materialUtilization > 0 && plan.metrics.materialUtilization <= 100);
    assert.ok(plan.verification.score > 60);
    genes.add(JSON.stringify([plan.design.bays, plan.design.deskBay, plan.design.shelves,
      plan.design.thickness, plan.design.material, plan.design.backPanel, plan.design.finish]));
    partSets.add(JSON.stringify(plan.parts));
    assert.ok(plan.description.length > 20);
  }
  assert.equal(genes.size, 3, '三个方案的设计基因必须不同');
  assert.equal(partSets.size, 3, '三个方案的真实板件必须不同');
  // 成本按真实板件展开面积 × 材料单价（厚度系数、背板 0.45、抽屉内板 12mm 薄板 0.65）+ 1.0 同口径五金
  const p = plans[0];
  const t = p.design.thickness;
  const thin = part => /^抽屉(侧板|底板|背板)$/.test(part.name) ? 0.65 : 1;
  const materialCost = p.parts.reduce((sum, part) => sum + panelArea(part) *
    MATERIALS[part.material].price * (part.name === '背板' ? 0.45 : t / 18) * thin(part), 0);
  const horizontals = p.parts.filter(x => ['底板', '顶板', '层板', '桌板'].includes(x.name)).length;
  const doorLeaves = p.parts.filter(x => x.name === '柜门' || x.name === '衣柜门').length;
  const drawerFronts = p.parts.filter(x => x.name === '抽屉面板').length;
  const rods = p.parts.filter(x => x.name === '挂衣杆').length;
  const hardware = horizontals * 5 + (p.design.bays + 1) * 4 + (p.design.deskBay >= 0 ? 28 : 0)
    + doorLeaves * 36 + drawerFronts * 38 + rods * 10;
  assert.ok(Math.abs(p.metrics.cost - (materialCost + hardware)) < 0.01);
  const nesting = approximateNesting(p.parts);
  assert.equal(nesting.utilization, p.metrics.materialUtilization);
});

test('人体工学：165cm 桌面高 730mm，180cm 明显更高且真实桌板随之抬升', () => {
  const short = baseReq();
  const tall = { ...short, userHeight: 180, ergonomics: computeErgonomics(180) };
  assert.equal(computeErgonomics(165).deskHeight, 730);
  assert.equal(computeErgonomics(180).deskHeight, 790);
  const shortPlan = generateLayouts(short)[0];
  const tallPlan = generateLayouts(tall)[0];
  assert.equal(shortPlan.design.deskHeight, 730);
  assert.equal(tallPlan.design.deskHeight, 790);
  const deskTop = parts => parts.find(p => p.name === '桌板').y + parts.find(p => p.name === '桌板').h / 2;
  assert.equal(deskTop(shortPlan.parts), 730);
  assert.equal(deskTop(tallPlan.parts), 790);
  assert.equal(partsOverlap(tallPlan.parts), null);
  assert.ok(tallPlan.metrics.ergonomics >= 70);
});

test('物品规划：30 本书 + 电脑全部落位；超出容量时给出 issues', () => {
  const req = baseReq();
  const plan = generateLayouts(req)[0];
  const fit = planStorage(req, plan.parts);
  assert.equal(fit.feasible, true);
  assert.equal(fit.issues.length, 0);
  assert.equal(fit.placements.find(p => p.kind === 'book').assigned, 30);
  assert.equal(fit.placements.find(p => p.kind === 'laptop').assigned, 1);
  assert.ok(fit.providedArea > fit.requiredArea);

  const overflow = { ...req, items: [...req.items, { ...req.items[1], count: 400 }] };
  const tooMany = planStorage(overflow, plan.parts);
  assert.equal(tooMany.feasible, false);
  assert.ok(tooMany.issues.some(s => s.includes('书籍')));
  assert.ok(tooMany.placements.find(p => p.kind === 'book').assigned < 400);
  const verification = verifySolution(overflow, plan.design, { parts: plan.parts });
  assert.equal(verification.pass, false);
  assert.ok(verification.items.some(i => i.stage === 'storage' && !i.ok && i.severity === 'error'));
});

test('structuralCheck：薄板长跨度触发挠度超限，厚板通过', () => {
  const req = baseReq();
  const thin = { bays: 2, deskBay: 1, shelves: [3, 3], thickness: 15, material: 'MDF', backPanel: false, deskHeight: 730 };
  const thick = { bays: 2, deskBay: 1, shelves: [3, 3], thickness: 21, material: 'bamboo', backPanel: true, deskHeight: 730 };
  const thinParts = buildCustomGeometry(req, thin).parts;
  const thickParts = buildCustomGeometry(req, thick).parts;
  const a = structuralCheck(req, thin, thinParts);
  const b = structuralCheck(req, thick, thickParts);
  assert.equal(a.pass, false);
  assert.equal(b.pass, true);
  const thinDeflect = a.checks.find(c => c.name === '层板挠度');
  const thickDeflect = b.checks.find(c => c.name === '层板挠度');
  assert.equal(thinDeflect.ok, false);
  assert.equal(thickDeflect.ok, true);
  // 独立复算简支梁均布载荷挠度 δ = 5qL⁴/(384EI), q = 0.0012 N/mm² × b, I = b t³ / 12
  const board = thinParts.find(p => p.name === '层板');
  const L = board.w, depth = board.d, t = thin.thickness;
  const expected = 5 * (0.0012 * depth) * L ** 4 / (384 * 2000 * (depth * t ** 3 / 12));
  assert.ok(Math.abs(thinDeflect.value - expected) < 0.002);
  assert.equal(thinDeflect.limit, Number((L / 200).toFixed(3)));
  assert.ok(thinDeflect.value > thinDeflect.limit);
  assert.ok(thickDeflect.value <= thickDeflect.limit);
  const shallow = { ...req, depth: 320 };
  const shallowParts = buildCustomGeometry(shallow, thin).parts;
  const shallowCheck = structuralCheck(shallow, thin, shallowParts);
  assert.ok(shallowCheck.checks.some(c => c.name === '抗倾覆代理' && !c.ok)); // 深度不足触发抗倾覆告警
  assert.ok(b.checks.every(c => c.ok));
});

test('无可行解场景：预算 300 元返回冲突诊断与可修复建议', () => {
  const req = { ...baseReq(), budget: 300 };
  const plans = generateLayouts(req);
  assert.equal(plans.length, 3);
  for (const plan of plans) {
    assert.equal(plan.feasible, false);
    assert.ok(Array.isArray(plan.conflicts) && plan.conflicts.length > 0);
    assert.ok(Array.isArray(plan.suggestions) && plan.suggestions.length > 0);
    assert.ok(plan.conflicts.some(s => s.includes('预算')));
    assert.ok(plan.suggestions.some(s => /预算提高至\s*\d+\s*元/.test(s)));
    assert.equal(partsOverlap(plan.parts), null);
  }
  const suggested = Number(plans[0].suggestions.find(s => s.includes('预算提高至')).match(/\d+/)[0]);
  assert.ok(suggested > 300 && suggested <= 2000);
  assert.equal(verifySolution(req, plans[0].design, { parts: plans[0].parts }).pass, false);
});

test('高预算真实生成柜门与抽屉模块，滑轨连接件与排料硬校验联动', async () => {
  const req = { ...baseReq(), budget: 2600 };
  const plans = generateLayouts(req);
  const drawerPlan = plans.find(p => (p.design.modules || []).some(m => m.type === 'drawer'));
  const doorPlan = plans.find(p => (p.design.modules || []).some(m => m.type === 'door'));
  assert.ok(drawerPlan, '高预算应生成含抽屉模块的方案');
  assert.ok(doorPlan, '应生成含柜门模块的方案');
  assert.equal(drawerPlan.feasible, true);
  assert.equal(partsOverlap(drawerPlan.parts), null);
  assert.ok(drawerPlan.parts.some(p => p.name === '抽屉面板'));
  const { nestPanels, planConnectors } = await import('../src/manufacturing.js');
  const nest = nestPanels(drawerPlan.parts, req);
  assert.equal(nest.unplaced.length, 0);
  const con = planConnectors(drawerPlan.parts, drawerPlan.design, req);
  assert.ok((con.summary.byType['滑轨'] || 0) > 0, '抽屉必须生成真实滑轨连接件');
  assert.ok((doorPlan.design.modules || []).some(m => m.type === 'door'));
});

test('verifySolution 汇总结构/收纳/人体工学/预算四阶段并评分', () => {
  const req = baseReq();
  const plan = generateLayouts(req)[0];
  const result = verifySolution(req, plan.design, { parts: plan.parts });
  assert.equal(result.pass, true);
  assert.ok(result.score > 0 && result.score <= 100);
  for (const stage of ['structural', 'geometry', 'storage', 'ergonomics', 'budget']) {
    assert.ok(result.items.some(i => i.stage === stage), `缺少 ${stage} 阶段`);
  }
  const tooLow = verifySolution({ ...req, budget: 400 }, plan.design, { parts: plan.parts });
  assert.equal(tooLow.pass, false);
  assert.ok(tooLow.items.some(i => i.stage === 'budget' && !i.ok && i.severity === 'error'));
  assert.ok(tooLow.score < result.score);
});
