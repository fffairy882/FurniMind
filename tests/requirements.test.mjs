import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent, optimize } from '../src/optimizer.js';
import { buildGeometry } from '../src/geometry.js';
import {
  ITEM_CATALOG, STYLE_PRESETS, computeErgonomics, parseFeatures,
  parseRequirements, planStorage, describeRequirements
} from '../src/requirements.js';

const EXAMPLE = '我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。';
const DESIGN = { bays: 3, deskBay: 0, shelves: [2, 3, 2], thickness: 18, material: 'bamboo', backPanel: false };

test('目录与风格预设包含契约要求的全部条目及摆放方向', () => {
  const expected = {
    laptop: '360×250×25', desktop: '450×220×480', monitor: '610×360×180',
    book: '210×150×25', figure: '120×120×180', box: '350×280×250',
    printer: '420×350×200', plant: '200×200×350', file: '90×320×240',
    keyboard: '440×150×25'
  };
  for (const [kind, nominal] of Object.entries(expected)) {
    const spec = ITEM_CATALOG[kind];
    assert.ok(spec, `${kind} 应存在于 ITEM_CATALOG`);
    assert.equal(spec.nominal, nominal);
    assert.equal(spec.kind, kind);
    assert.ok(spec.orientation.length > 8, `${kind} 必须写明摆放方向`);
    for (const key of ['w', 'h', 'd']) assert.ok(Number.isFinite(spec[key]) && spec[key] > 0);
  }
  assert.equal(ITEM_CATALOG.book.w, 25);
  assert.equal(ITEM_CATALOG.book.h, 210);
  assert.equal(ITEM_CATALOG.book.d, 150);
  assert.deepEqual(Object.keys(STYLE_PRESETS), ['原木', '现代', '工业']);
  for (const preset of Object.values(STYLE_PRESETS)) {
    assert.ok(/^#[0-9A-Fa-f]{6}$/.test(preset.finish));
    assert.ok(/^#[0-9A-Fa-f]{6}$/.test(preset.hardware));
    assert.ok(['MDF', 'plywood', 'bamboo'].includes(preset.material));
    assert.ok(preset.description.length > 8);
  }
});

test('computeErgonomics 公式、坐姿尺寸链与越界异常', () => {
  const e165 = computeErgonomics(165);
  // 1.0/V3 冻结的原始字段必须保持不变
  assert.deepEqual(
    (({ deskHeight, seatHeight, reachMax, reachMin, eyeHeight, comfortableShelfMin, comfortableShelfMax }) =>
      ({ deskHeight, seatHeight, reachMax, reachMin, eyeHeight, comfortableShelfMin, comfortableShelfMax }))(e165),
    { deskHeight: 730, seatHeight: 410, reachMax: 1900, reachMin: 660, eyeHeight: 1300, comfortableShelfMin: 660, comfortableShelfMax: 1350 }
  );
  for (const value of Object.values(e165)) if (typeof value === 'number') assert.equal(value % 10, 0);
  // 新增坐姿链自洽：肘高略低于桌面、显示器中心低于坐姿眼高、膝部净空为正
  assert.equal(e165.elbowHeight, e165.deskHeight - 20);
  assert.ok(e165.monitorCenter < e165.sittingEyeHeight);
  assert.ok(e165.kneeClearHeight > 200 && e165.kneeClearDepth > 300);
  assert.ok(e165.standingDeskHeight > e165.deskHeight + 200);
  assert.equal(e165.zones.length, 4);
  assert.equal(e165.zones[1].id, 'frequent');
  assert.equal(e165.zones[1].min, e165.comfortableShelfMin);
  assert.equal(e165.zones[1].max, e165.comfortableShelfMax);
  assert.ok(e165.zones.every((z, i) => i === 0 || z.min === e165.zones[i - 1].max));
  assert.equal(computeErgonomics(140).deskHeight, 620);
  assert.equal(computeErgonomics(200).deskHeight, 880);
  // 身高越高，坐姿链各高度单调不减
  assert.ok(computeErgonomics(180).monitorCenter > e165.monitorCenter);
  for (const bad of [139, 201, 0, NaN, Infinity, undefined, '高']) {
    assert.throws(() => computeErgonomics(bad), RangeError);
  }
});

test('款式信号按自然语言关键词解析并可叠加', () => {
  assert.deepEqual(parseFeatures('想做带玻璃门和抽屉的书桌柜'), ['glass', 'drawer', 'desk']);
  assert.deepEqual(parseFeatures('现代极简开放书架，带百叶透气门'), ['louver', 'open', 'minimal']);
  assert.deepEqual(parseFeatures(''), []);
  const req = parseRequirements('我身高170厘米，想做一个带玻璃门和抽屉的转角书桌柜，预算3000元');
  assert.ok(req.features.includes('glass') && req.features.includes('drawer') && req.features.includes('corner'));
  assert.ok(req.parsedFacts.some(f => f.includes('款式信号')));
  assert.ok(describeRequirements(req).some(l => l.includes('坐姿链')));
});

test('示例完整输入正确解析，且身高不被误当作家具高度', () => {
  const req = parseRequirements(EXAMPLE);
  assert.equal(req.width, 1800);
  assert.equal(req.height, 2400);
  assert.equal(req.depth, 500);
  assert.equal(req.budget, 2000);
  assert.equal(req.userHeight, 165);
  assert.equal(req.style, '原木');
  assert.equal(req.needs.desk, true);
  assert.equal(req.needs.storage, true);
  assert.equal(req.custom, true);
  assert.equal(req.ergonomics.deskHeight, 730);
  assert.ok(req.parsedFacts.length >= 3 && req.parsedFacts.every(x => typeof x === 'string'));
  const laptop = req.items.find(i => i.kind === 'laptop');
  const book = req.items.find(i => i.kind === 'book');
  assert.ok(laptop && laptop.count >= 1);
  assert.ok(book && book.count === 30);
  const summary = describeRequirements(req);
  assert.ok(Array.isArray(summary) && summary.length >= 5);
  assert.ok(summary.some(s => s.includes('730 mm')));
  assert.ok(summary.some(s => s.includes('原木')));
  assert.ok(summary.some(s => s.includes('书籍')));
  assert.ok(summary.some(s => s.includes('解析置信')));
});

test('中文数字、单位换算与尺寸补充写法', () => {
  assert.equal(parseRequirements('2.1米宽的书架').width, 2100);
  assert.equal(parseRequirements('1800mm宽').width, 1800);
  assert.equal(parseRequirements('宽 1900 mm').width, 1900);
  assert.equal(parseRequirements('1.8米宽 2.2米高 55厘米深').height, 2200);
  assert.equal(parseRequirements('1.8米宽 2.2米高 55厘米深').depth, 550);
  assert.equal(parseRequirements('1米65').userHeight, 165);
  assert.equal(parseRequirements('165cm').userHeight, 165);
  assert.equal(parseRequirements('我身高165').userHeight, 165);
  assert.equal(parseRequirements('身高一米六五').userHeight, 165);
  assert.equal(parseRequirements('1.65米').userHeight, 165);
  assert.equal(parseRequirements('两本书').items.find(i => i.kind === 'book').count, 2);
  assert.equal(parseRequirements('二十五本书').items.find(i => i.kind === 'book').count, 25);
  assert.equal(parseRequirements('三盆绿植').items.find(i => i.kind === 'plant').count, 3);
  assert.equal(parseRequirements('两个收纳盒').items.find(i => i.kind === 'box').count, 2);
  assert.equal(parseRequirements('一台电脑').items.find(i => i.kind === 'laptop').count, 1);
  assert.equal(parseRequirements('一台台式电脑').items.find(i => i.kind === 'desktop').count, 1);
  assert.equal(parseRequirements('笔记本电脑、显示器、打印机、手办、文件盒、键盘、台式主机').items.length, 7);
  assert.throws(() => parseRequirements('我身高120厘米'), RangeError);
});

test('风格关键词映射', () => {
  assert.equal(parseRequirements('原木色').style, '原木');
  assert.equal(parseRequirements('实木').style, '原木');
  assert.equal(parseRequirements('木质').style, '原木');
  assert.equal(parseRequirements('极简白色').style, '现代');
  assert.equal(parseRequirements('工业风黑色金属').style, '工业');
});

test('空输入与纯口语输入不误设 custom，与 1.0 parseIntent 等价', () => {
  for (const text of ['', '   ', '帮我设计一个柜子', '预算1500元 省钱']) {
    assert.deepEqual(parseRequirements(text), parseIntent(text));
    const req = parseRequirements(text);
    assert.equal('custom' in req, false);
    assert.equal('ergonomics' in req, false);
    assert.equal('parsedFacts' in req, false);
    assert.equal('items' in req, false);
  }
  // 1.0 优化流程仍完全可用
  assert.ok(optimize(parseIntent('')).solutions.length >= 3);
});

test('planStorage 基于真实板件：常规物品全部放得下', () => {
  const req = parseRequirements(EXAMPLE);
  req.items.push(
    { kind: 'monitor', ...ITEM_CATALOG.monitor, count: 1 },
    { kind: 'keyboard', ...ITEM_CATALOG.keyboard, count: 1 },
    { kind: 'printer', ...ITEM_CATALOG.printer, count: 1 },
    { kind: 'desktop', ...ITEM_CATALOG.desktop, count: 1 },
    { kind: 'figure', ...ITEM_CATALOG.figure, count: 2 },
    { kind: 'box', ...ITEM_CATALOG.box, count: 2 },
    { kind: 'plant', ...ITEM_CATALOG.plant, count: 1 },
    { kind: 'file', ...ITEM_CATALOG.file, count: 4 }
  );
  const design = { bays: 2, deskBay: 0, shelves: [1, 3], thickness: 18, material: 'bamboo', backPanel: false };
  const { parts } = buildGeometry(req, design);
  const plan = planStorage(req, parts);
  assert.equal(plan.feasible, true);
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.placements.length, req.items.length);
  for (const p of plan.placements) {
    assert.equal(p.ok, true);
    assert.equal(p.assigned, p.total, `${p.label} 应全部分配`);
    assert.ok(p.slots.length > 0);
    assert.ok(p.shelfY !== null);
  }
  const books = plan.placements.find(p => p.kind === 'book');
  assert.equal(books.assigned, 30);
  assert.ok(books.slots.every(s => s.count > 0));
  // 面积由真实板件与真实物品尺寸计算
  const shelfYs = new Set(parts.filter(p => ['底板', '层板', '桌板'].includes(p.name)).map(p => p.y + p.h / 2));
  assert.ok(plan.shelfSpaces.every(s => shelfYs.has(s.shelfY)));
  const expectedProvided = plan.shelfSpaces.reduce((sum, s) => sum + s.width * s.depth / 1e6, 0);
  assert.ok(Math.abs(plan.providedArea - expectedProvided) < 0.001);
  const expectedRequired = req.items.reduce((sum, i) => sum + i.count * i.w * i.d / 1e6, 0);
  assert.ok(Math.abs(plan.requiredArea - expectedRequired) < 0.001);
  assert.ok(Math.abs(plan.utilization - plan.requiredArea / plan.providedArea) < 0.001);
});

test('planStorage 书籍过多放不下时返回 feasible:false 与具体 issues', () => {
  const req = parseRequirements('250本书');
  const design = { bays: 1, deskBay: 0, shelves: [1], thickness: 18, material: 'plywood', backPanel: false };
  const { parts } = buildGeometry(req, design);
  const plan = planStorage(req, parts);
  assert.equal(plan.feasible, false);
  const books = plan.placements.find(p => p.kind === 'book');
  assert.equal(books.total, 250);
  assert.ok(books.assigned < 250 && books.assigned > 0);
  assert.equal(books.ok, false);
  assert.ok(books.bay === 0 && books.shelfY !== null);
  assert.ok(plan.issues.some(msg => msg.includes('书籍') && msg.includes('宽度不足')));
  assert.ok(books.reason.includes('宽度不足'));
  assert.ok(books.reason.includes('桌面被占用'));
});

test('planStorage 正确识别层高不足与桌面被占用', () => {
  const crowded = { bays: 1, deskBay: -1, shelves: [8], thickness: 18, material: 'MDF', backPanel: false };
  const tall = parseRequirements('绿植');
  const tallPlan = planStorage(tall, buildGeometry(tall, crowded).parts);
  assert.equal(tallPlan.feasible, false);
  assert.ok(tallPlan.issues.some(msg => msg.includes('层高不足')));

  const deskCrowded = { bays: 1, deskBay: 0, shelves: [1], thickness: 18, material: 'MDF', backPanel: false };
  const many = parseRequirements('250本书');
  const deskPlan = planStorage(many, buildGeometry(many, deskCrowded).parts);
  assert.equal(deskPlan.feasible, false);
  assert.ok(deskPlan.issues.some(msg => msg.includes('桌面被占用')));
});

test('planStorage 边界：零物品、空板件与未知物品', () => {
  const empty = { width: 1800, height: 2400, depth: 500, items: [] };
  const { parts } = buildGeometry(empty, DESIGN);
  const plan = planStorage(empty, parts);
  assert.equal(plan.feasible, true);
  assert.deepEqual(plan.placements, []);
  assert.equal(plan.requiredArea, 0);
  assert.equal(plan.utilization, 0);
  assert.ok(plan.providedArea > 0);

  const noBoards = planStorage({ items: [{ kind: 'book', count: 1 }] }, []);
  assert.equal(noBoards.feasible, false);
  assert.ok(noBoards.issues.some(msg => msg.includes('无可用层板空间')));

  const unknown = planStorage({ items: [{ kind: 'spaceship', label: '飞船', count: 1 }] }, parts);
  assert.equal(unknown.feasible, false);
  assert.ok(unknown.issues.some(msg => msg.includes('未知物品')));
});
