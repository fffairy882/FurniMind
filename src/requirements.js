/**
 * FurniMind V3 — 需求理解与人体工学（Agent T06）
 *
 * 坐标与单位严格沿用 V3 冻结契约：长度 mm、货币 CNY、x 向右 / y 向上 / z 朝向用户。
 * 物品目录的 w/h/d 为轴向尺寸：w 沿 x（水平占位长度）、h 沿 y（竖直高度）、d 沿 z（进深），
 * 由 orientation 说明真实摆放姿态，供 planStorage 按真实板件坐标逐件装箱。
 */
import { parseIntent } from './optimizer.js';

const round10 = n => Math.round(n / 10) * 10;
const round = (n, places = 4) => Number(n.toFixed(places));
const EPS = 0.5;

/** 真实物品尺寸字典（mm）。nominal 保留原始规格表述，w/h/d 为摆放后的轴向尺寸。 */
export const ITEM_CATALOG = {
  laptop: {
    kind: 'laptop', label: '笔记本电脑', unit: '台', nominal: '360×250×25',
    w: 360, h: 25, d: 250, rotatable: true, zone: 'desk',
    orientation: '平放闭合，宽360沿x、厚25沿y(高)、深250沿z；屏幕展开时高约240'
  },
  desktop: {
    kind: 'desktop', label: '台式主机', unit: '台', nominal: '450×220×480',
    w: 220, h: 450, d: 480, rotatable: true, zone: 'floor',
    orientation: '竖放，高450沿y、宽220沿x、深480沿z，宜置于桌下或底层宽格'
  },
  monitor: {
    kind: 'monitor', label: '显示器', unit: '台', nominal: '610×360×180',
    w: 610, h: 360, d: 180, rotatable: false, zone: 'desk',
    orientation: '正立带底座，宽610沿x、高360沿y、深180沿z'
  },
  book: {
    kind: 'book', label: '书籍', unit: '本', nominal: '210×150×25',
    w: 25, h: 210, d: 150, rotatable: true, zone: 'shelf',
    orientation: '竖放且书脊朝外，厚25沿x、高210沿y、深150沿z；平放时 w=150,h=25,d=210'
  },
  figure: {
    kind: 'figure', label: '手办', unit: '个', nominal: '120×120×180',
    w: 120, h: 180, d: 120, rotatable: true, zone: 'shelf',
    orientation: '正立，宽120沿x、高180沿y、深120沿z'
  },
  box: {
    kind: 'box', label: '收纳盒', unit: '个', nominal: '350×280×250',
    w: 350, h: 280, d: 250, rotatable: true, zone: 'shelf',
    orientation: '正放，宽350沿x、高280沿y、深250沿z'
  },
  printer: {
    kind: 'printer', label: '打印机', unit: '台', nominal: '420×350×200',
    w: 420, h: 200, d: 350, rotatable: false, zone: 'desk',
    orientation: '平放，宽420沿x、高200沿y、进深350沿z'
  },
  plant: {
    kind: 'plant', label: '绿植', unit: '盆', nominal: '200×200×350',
    w: 200, h: 350, d: 200, rotatable: true, zone: 'shelf',
    orientation: '正立，冠幅200沿x、总高350沿y、深200沿z'
  },
  file: {
    kind: 'file', label: '文件盒', unit: '个', nominal: '90×320×240',
    w: 90, h: 320, d: 240, rotatable: true, zone: 'shelf',
    orientation: '竖放，厚90沿x、高320沿y、深240沿z'
  },
  keyboard: {
    kind: 'keyboard', label: '键盘', unit: '把', nominal: '440×150×25',
    w: 440, h: 25, d: 150, rotatable: true, zone: 'desk',
    orientation: '平放，宽440沿x、高25沿y、深150沿z'
  }
};

/** 三种风格预设：推荐材料（须为 optimizer.MATERIALS 中的键）、饰面色值、五金色与描述。 */
export const STYLE_PRESETS = {
  原木: {
    name: '原木', material: 'bamboo', finish: '#D2A96E', hardware: '#B08752',
    palette: ['#D2A96E', '#B98C55', '#E6CFA8'],
    description: '竹木/实木温润质感，自然木纹与哑光黄铜五金，适合书桌与书架一体的居家学习区'
  },
  现代: {
    name: '现代', material: 'MDF', finish: '#F2F0EA', hardware: '#B9C0C6',
    palette: ['#F2F0EA', '#DDE2E5', '#8E9BA3'],
    description: '浅色哑光饰面、利落直线与隐藏式银灰五金，简约明亮，适配小空间'
  },
  工业: {
    name: '工业', material: 'plywood', finish: '#4A4F55', hardware: '#2D3135',
    palette: ['#4A4F55', '#3A3E43', '#7A6454'],
    description: '深色胶合板与黑铁五金，粗犷结构外露，适合设备与工具收纳'
  }
};

const UNIT_MM = { '毫米': 1, 'mm': 1, '厘米': 10, 'cm': 10, '米': 1000, 'm': 1000 };
const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_NUM_CHARS = '零〇一二两三四五六七八九十百千';

function parseChineseNumber(text) {
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  let section = 0, number = 0;
  for (const ch of text) {
    if (Object.hasOwn(CN_DIGITS, ch)) number = CN_DIGITS[ch];
    else if (ch === '十') { section += (number || 1) * 10; number = 0; }
    else if (ch === '百') { section += (number || 1) * 100; number = 0; }
    else if (ch === '千') { section += (number || 1) * 1000; number = 0; }
    else return NaN;
  }
  return section + number;
}

/**
 * 身高 cm（140–200），越界抛 RangeError；返回单位 mm 且取整到 10mm。
 * 比例系数为教学用人体测量代理模型（ anthropometric proxy ），制造前需按实际人群复核。
 */
export function computeErgonomics(userHeight) {
  const h = Number(userHeight);
  if (!Number.isFinite(h) || h < 140 || h > 200)
    throw new RangeError('身高必须介于 140 和 200 cm 之间');
  const cm = h * 10; // mm
  const deskHeight = round10(cm * 0.44);
  const seatHeight = round10(cm * 0.25);
  const eyeHeight = round10(cm * 0.79);
  const comfortableShelfMin = round10(cm * 0.40);
  const comfortableShelfMax = round10(cm * 0.82);
  const reachMin = comfortableShelfMin;
  const reachMax = round10(cm * 1.15);
  // 坐姿尺寸链：肘高略低于桌面、眼高由座面加躯干高度、显示器中心在视线下约 12°
  const elbowHeight = round10(deskHeight - 25);
  const sittingEyeHeight = round10(seatHeight + cm * 0.42);
  const monitorCenter = round10(sittingEyeHeight - 120);
  const viewDistance = round10(cm * 0.34);
  const armReach = round10(cm * 0.36);
  const shoulderHeight = round10(seatHeight + cm * 0.29);
  const kneeClearHeight = deskHeight - seatHeight - 40;
  const kneeClearDepth = round10(cm * 0.24);
  const standingDeskHeight = round10(cm * 0.63);
  // 取物分区（相对地面，mm）：常用区在腰肩之间，偶用区需要抬手/踮脚，囤积区需借助凳梯
  const zones = [
    { id: 'low', label: '低位囤积区', min: 0, max: comfortableShelfMin, advice: '重物、不常用物品、抽屉底层' },
    { id: 'frequent', label: '常用取物区', min: comfortableShelfMin, max: comfortableShelfMax, advice: '书籍、电脑、每日取用物品' },
    { id: 'occasional', label: '偶用抬高区', min: comfortableShelfMax, max: reachMax, advice: '换季物品、收纳盒，需抬手取放' },
    { id: 'archive', label: '高位储备区', min: reachMax, max: round10(cm * 1.6), advice: '轻物与长期储备，建议借助梯凳' }
  ];
  const posture = {
    sittingDesk: deskHeight,
    standingDesk: standingDeskHeight,
    deskToElbow: deskHeight - elbowHeight,
    monitorTilt: '视线水平下倾 10°–15°，屏幕上沿约与坐姿视线齐平',
    breakInterval: '每 45–50 分钟起身活动，坐站交替时桌面升至 ' + standingDeskHeight + 'mm'
  };
  return {
    deskHeight, seatHeight, reachMax, reachMin, eyeHeight, comfortableShelfMin, comfortableShelfMax,
    elbowHeight, sittingEyeHeight, monitorCenter, viewDistance, armReach, shoulderHeight,
    kneeClearHeight, kneeClearDepth, standingDeskHeight, zones, posture
  };
}

function parseUserHeight(input) {
  // 1) 中文数字「身高一米六五 / 一米七」
  const cnExplicit = input.match(/(?:身高|height)\s*(?:约|为|是|:|：|=)?\s*([一二两])\s*米\s*([一二三四五六七八九]{1,2})\s*(?:厘米|cm|公分)?/i);
  if (cnExplicit) {
    const high = CN_DIGITS[cnExplicit[2][0]];
    const low = cnExplicit[2][1] ? CN_DIGITS[cnExplicit[2][1]] : 0;
    const cm = CN_DIGITS[cnExplicit[1]] * 100 + high * 10 + low;
    if (cm < 140 || cm > 200) throw new RangeError('身高必须介于 140 和 200 cm 之间');
    return cm;
  }
  // 2) 显式「身高/height」引导，支持 165厘米 / 165cm / 身高165 / 1米65 / 1.65米
  const explicit = input.match(
    /(?:身高|height)\s*(?:约|为|是|:|：|=)?\s*(\d+(?:\.\d+)?|[一二两三四五六七八九十百]+)\s*(米|m|厘米|cm|公分)?\s*(\d{1,2})?\s*(?:厘米|cm|公分)?/i
  );
  if (explicit) {
    const first = parseChineseNumber(explicit[1]);
    const unit = (explicit[2] || '').toLowerCase();
    let cm;
    if (unit === '米' || unit === 'm') cm = first * 100 + (explicit[3] ? Number(explicit[3]) : 0);
    else cm = first + (explicit[3] ? Number(explicit[3]) / 100 : 0);
    if (!Number.isFinite(cm) || cm < 140 || cm > 200)
      throw new RangeError('身高必须介于 140 和 200 cm 之间');
    return cm;
  }
  // 2) 中文数字「一米六五 / 一米七」
  const cnMeter = input.match(/(?:身高)?\s*([一二两])\s*米\s*([一二三四五六七八九]{1,2})\s*(?:厘米|公分)?/);
  if (cnMeter) {
    const high = CN_DIGITS[cnMeter[2][0]];
    const low = cnMeter[2][1] ? CN_DIGITS[cnMeter[2][1]] : 0;
    const cm = CN_DIGITS[cnMeter[1]] * 100 + high * 10 + low;
    if (cm >= 140 && cm <= 200) return cm;
  }
  // 3) 独立「1米65 / 1米65厘米」，避开家具尺寸描述
  const meterCm = input.match(/(?<![\d.宽高深长设])(\d+(?:\.\d+)?)\s*米\s*(\d{1,2})\s*(?:厘米|cm|公分)?(?!\s*[宽高深长])/i);
  if (meterCm) {
    const cm = Number(meterCm[1]) * 100 + Number(meterCm[2]);
    if (cm >= 140 && cm <= 200) return cm;
  }
  // 4) 独立「165cm / 165厘米」，避开「宽50厘米」等尺寸短语
  const cmMatch = input.match(/(?<![\d.宽高深长设])(\d{2,3})\s*(厘米|cm|公分)(?!\s*[宽高深长])/i);
  if (cmMatch) {
    const cm = Number(cmMatch[1]);
    if (cm >= 140 && cm <= 200) return cm;
  }
  // 5) 独立「1.65米」
  const decimalMeter = input.match(/(?<![\d.宽高深长设])(\d+\.\d+)\s*米(?!\s*\d|\s*[宽高深长])/);
  if (decimalMeter) {
    const cm = Number(decimalMeter[1]) * 100;
    if (cm >= 140 && cm <= 200) return cm;
  }
  return undefined;
}

const STYLE_RULES = [
  ['原木', /原木色|原木|木质|实木|木色|橡木|胡桃木|木纹/],
  ['现代', /现代|极简|白色|简约|北欧|奶油风/],
  ['工业', /工业风|工业|深色|金属|黑色|铁艺/]
];

function parseStyle(input) {
  const hits = [];
  for (const [style, re] of STYLE_RULES) {
    const m = re.exec(input);
    if (m) hits.push({ style, index: m.index });
  }
  hits.sort((a, b) => a.index - b.index || STYLE_RULES.findIndex(r => r[0] === a.style) - STYLE_RULES.findIndex(r => r[0] === b.style));
  return hits[0]?.style;
}

const ALIASES = [
  ['laptop', '笔记本电脑'], ['laptop', '手提电脑'], ['laptop', '笔记本'], ['laptop', '电脑'],
  ['desktop', '台式主机'], ['desktop', '台式电脑'], ['desktop', '台式机'], ['desktop', '主机'],
  ['monitor', '显示器'], ['monitor', '显示屏'],
  ['printer', '打印机'],
  ['keyboard', '键盘'],
  ['figure', '手办'], ['figure', '公仔'], ['figure', '摆件'],
  ['box', '收纳盒'], ['box', '储物盒'], ['box', '整理盒'], ['box', '收纳箱'],
  ['file', '文件盒'], ['file', '档案盒'], ['file', '资料盒'], ['file', '文件夹'],
  ['plant', '绿植'], ['plant', '盆栽'], ['plant', '植物'], ['plant', '花盆'],
  ['book', '书籍'], ['book', '书(?!架|桌|柜|包|签|店|房|皮|页|法|画|记|写|信)']
];
const ALIAS_MAP = new Map(ALIASES.filter(([, a]) => !a.includes('(')).map(([kind, a]) => [a, kind]));
const ITEM_RE = new RegExp(
  `(?:(\\d+(?:\\.\\d+)?|[${CN_NUM_CHARS}]+)\\s*(?:个|台|本|册|盆|只|件|把|张|套|盒|架|株|辆|块|部|组|箱|支|摞)\\s*)?`
  + '(' + ALIASES.map(([, a]) => a).sort((a, b) => b.length - a.length).join('|') + ')',
  'g'
);

function parseItems(input) {
  const counts = new Map();
  for (const match of input.matchAll(ITEM_RE)) {
    const raw = match[2];
    const kind = ALIAS_MAP.get(raw) ?? (raw.startsWith('书') ? 'book' : undefined);
    if (!kind || !Object.hasOwn(ITEM_CATALOG, kind)) continue;
    let count = match[1] ? parseChineseNumber(match[1]) : 1;
    if (!Number.isFinite(count) || count < 1) count = 1;
    counts.set(kind, (counts.get(kind) ?? 0) + Math.floor(count));
  }
  // 「电脑」按契约默认识别为笔记本电脑；若同时提到「台式」则改判台式主机
  if (counts.has('laptop') && /台式/.test(input) && !counts.has('desktop')) {
    counts.set('desktop', (counts.get('desktop') ?? 0) + counts.get('laptop'));
    counts.delete('laptop');
  }
  return [...counts].map(([kind, count]) => {
    const spec = ITEM_CATALOG[kind];
    return { kind, label: spec.label, count, w: spec.w, h: spec.h, d: spec.d, unit: spec.unit, orientation: spec.orientation, zone: spec.zone };
  });
}

/**
 * 从左到右解析「数字+单位+维度词」与「维度词+数字+单位」两种写法，并遮蔽已消费片段，
 * 避免「宽1800毫米高2400毫米」与「1.8米宽 2.2米高」互相串位。
 */
function extractDimensions(input) {
  const chars = [...input];
  const dimensions = {};
  const dimWord = /(宽度|高度|深度|宽|高|深)/g;
  const beforeNum = /(\d+(?:\.\d+)?)\s*(毫米|厘米|米|mm|cm|m)\s*$/i;
  const afterNum = /^\s*(?:约|为|:|：|=)?\s*(\d+(?:\.\d+)?)\s*(毫米|厘米|米|mm|cm|m)?/i;
  for (const match of input.matchAll(dimWord)) {
    const pos = match.index;
    if (chars[pos] === ' ') continue;
    const key = match[1][0] === '宽' ? 'width' : match[1][0] === '高' ? 'height' : 'depth';
    const prefix = chars.slice(0, pos).join('');
    const len = match[1].length;
    const before = prefix.match(beforeNum);
    const after = input.slice(pos + len).match(afterNum);
    if (before) {
      const numStart = pos - before[0].length;
      dimensions[key] = Number(before[1]) * UNIT_MM[before[2].toLowerCase()];
      for (let i = numStart; i < pos + len; i++) chars[i] = ' ';
    } else if (after && after[2]) {
      const unit = after[2].toLowerCase();
      dimensions[key] = Number(after[1]) * (UNIT_MM[unit] ?? (Number(after[1]) < 10 ? 1000 : 1));
      for (let i = pos; i < pos + len + after[0].length; i++) chars[i] = ' ';
    }
    for (let i = pos; i < pos + len; i++) chars[i] = ' ';
  }
  return { dimensions, masked: chars.join('') };
}

/**
 * 款式与功能信号：从自然语言里抽出要生成的柜体形态特征，供设计模块按需求拼装。
 * 顺序即优先级，命中多个时全部保留（可叠加，例如「带玻璃门和抽屉的书桌柜」）。
 */
const FEATURE_RULES = [
  ['glass', /玻璃门|玻璃柜|玻璃|展示柜|酒柜/i],
  ['louver', /百叶|透气|通风门|栅格门/i],
  ['drawer', /抽屉|斗柜|抽拉|拉篮/i],
  ['wardrobe', /衣柜|挂衣|衣物|大衣|衣帽|挂杆/i],
  ['tv', /电视|影音|机顶盒|电视柜|显示屏位/i],
  ['desk', /书桌|学习桌|工作台|办公桌|电脑桌|写字台/i],
  ['open', /书架|开放|展示|陈列|格子|书墙/i],
  ['closed', /储物柜|柜门|封闭|带门|防尘|隐藏|收纳墙|杂物/i],
  ['corner', /转角|拐角|L\s*形|L型/i],
  ['wall', /吊柜|壁挂|悬挂|上柜/i],
  ['child', /儿童|小孩|孩子|成长/i],
  ['minimal', /极简|简约|清爽|留白/i]
];
export const FEATURE_LABELS = {
  glass: '玻璃门', louver: '百叶门', drawer: '抽屉', wardrobe: '衣柜', tv: '电视位',
  desk: '书桌', open: '开放格', closed: '封闭储物', corner: '转角', wall: '吊柜',
  child: '儿童友好', minimal: '极简造型'
};

export function parseFeatures(text = '') {
  const input = String(text ?? '');
  const hits = [];
  for (const [key, re] of FEATURE_RULES) if (re.test(input)) hits.push(key);
  return hits;
}

/**
 * 解析自然语言需求。无身高/风格/物品信息时不设置 custom，与 parseIntent 等价。
 */
const PERSONAL_HEIGHT_PHRASE = /身高\s*(?:约|为|是|:|：|=)?\s*(?:\d+(?:\.\d+)?|[一二两三四五六七八九十百]+)\s*(?:米|m|厘米|cm|公分)?\s*(?:\d{1,2})?\s*(?:厘米|cm|公分)?/gi;

export function parseRequirements(text = '', defaults = {}) {
  const input = String(text ?? '');
  // 1.0 parseIntent 会把「身高165厘米」的「高165厘米」误作家具高度，先遮蔽人身身高短语
  const withoutHeight = input.replace(PERSONAL_HEIGHT_PHRASE, phrase => ' '.repeat(phrase.length));
  const { dimensions, masked } = extractDimensions(withoutHeight);
  const req = parseIntent(masked, defaults);
  Object.assign(req, dimensions);

  const userHeight = parseUserHeight(input);
  const style = parseStyle(input);
  const items = parseItems(input);
  const features = parseFeatures(input);
  if (userHeight === undefined && !style && items.length === 0 && features.length === 0) return req;

  req.custom = true;
  req.userHeight = userHeight ?? defaults.userHeight ?? 170;
  if (!Number.isFinite(req.userHeight) || req.userHeight < 140 || req.userHeight > 200)
    throw new RangeError('身高必须介于 140 和 200 cm 之间');
  req.style = style ?? defaults.style ?? '原木';
  req.items = items.length ? items : (Array.isArray(defaults.items) ? [...defaults.items] : []);
  req.features = features;
  req.ergonomics = computeErgonomics(req.userHeight);
  req.parsedFacts = [];
  if (userHeight !== undefined) req.parsedFacts.push(`身高 ${userHeight} cm → 推荐桌面高 ${req.ergonomics.deskHeight} mm、座高 ${req.ergonomics.seatHeight} mm、常用取物区 ${req.ergonomics.comfortableShelfMin}–${req.ergonomics.comfortableShelfMax} mm`);
  if (style) req.parsedFacts.push(`风格偏好：${style}`);
  if (features.length) req.parsedFacts.push(`款式信号：${features.map(f => FEATURE_LABELS[f] || f).join('、')}`);
  for (const item of items) req.parsedFacts.push(`需要摆放：${item.label} ×${item.count} ${item.unit}（${item.w}×${item.h}×${item.d} mm，${item.orientation.split('，')[0]}）`);
  return req;
}

const HORIZONTAL_NAMES = new Set(['底板', '顶板', '层板', '桌板']);
const ZONE_PREFERENCE = {
  desk: ['desk', 'shelf', 'legroom'],
  floor: ['legroom', 'shelf', 'desk'],
  shelf: ['shelf', 'desk', 'legroom']
};

function deriveShelfSpaces(parts) {
  let uprights = parts.filter(p => p.name === '侧板' || p.name === '竖隔板').sort((a, b) => a.x - b.x);
  if (uprights.length < 2) uprights = parts.filter(p => p.h > p.w && p.h > p.d).sort((a, b) => a.x - b.x);
  const horizontals = parts.filter(p => HORIZONTAL_NAMES.has(p.name));
  const spaces = [];
  for (let i = 0; i < uprights.length - 1; i++) {
    const xMin = uprights[i].x + uprights[i].w / 2;
    const xMax = uprights[i + 1].x - uprights[i + 1].w / 2;
    const width = xMax - xMin;
    if (width <= 0) continue;
    const boards = horizontals
      .filter(p => p.x - p.w / 2 >= xMin - EPS && p.x + p.w / 2 <= xMax + EPS)
      .sort((a, b) => a.y - b.y);
    for (let j = 0; j < boards.length - 1; j++) {
      const lower = boards[j], upper = boards[j + 1];
      const height = (upper.y - upper.h / 2) - (lower.y + lower.h / 2);
      const depth = Math.min(lower.d, upper.d);
      const kind = lower.name === '桌板' ? 'desk' : upper.name === '桌板' ? 'legroom' : 'shelf';
      spaces.push({
        bay: i, shelfY: round(lower.y + lower.h / 2, 2), surface: lower.name,
        kind, width: round(width, 2), height: round(height, 2), depth: round(depth, 2),
        used: 0
      });
    }
  }
  return spaces;
}

function tryFit(space, spec, neededWidth) {
  let w = spec.w, d = spec.d;
  if (d > space.depth + EPS && spec.rotatable !== false && spec.w <= space.depth + EPS) [w, d] = [d, w];
  const reasons = [];
  if (spec.h > space.height + EPS) reasons.push(`层高不足(需${spec.h}mm/可用${Math.round(space.height)}mm)`);
  if (d > space.depth + EPS) reasons.push(`深度不足(需${d}mm/可用${Math.round(space.depth)}mm)`);
  if (w > neededWidth + EPS) reasons.push(`宽度不足(需${w}mm/剩余${Math.round(neededWidth)}mm)`);
  return { ok: reasons.length === 0, w, d, reasons };
}

/**
 * 基于真实板件坐标逐层逐件装箱。area 字段均以 m² 计。
 */
export function planStorage(req, parts = []) {
  const rawItems = Array.isArray(req?.items) ? req.items : [];
  const list = [];
  const issues = [];
  for (const raw of rawItems) {
    const total = Math.floor(Number(raw?.count) || 0);
    if (total <= 0) continue;
    const spec = ITEM_CATALOG[raw?.kind];
    if (!spec) {
      issues.push(`未知物品「${raw?.label || raw?.kind || '未命名'}」，缺少真实尺寸，无法规划`);
      list.push({ kind: raw?.kind, label: raw?.label || raw?.kind, assigned: 0, total, ok: false, reason: '未知物品尺寸', bay: null, shelfY: null, slots: [] });
      continue;
    }
    list.push({ ...spec, ...raw, count: total, total, assigned: 0, ok: true, reason: '已全部放置', bay: null, shelfY: null, slots: [] });
  }

  const spaces = deriveShelfSpaces(Array.isArray(parts) ? parts : []);
  const providedArea = round(spaces.reduce((sum, s) => sum + s.width * s.depth / 1e6, 0));
  const requiredArea = round(list.reduce((sum, item) => sum + (ITEM_CATALOG[item.kind] ? item.total * item.w * item.d / 1e6 : 0), 0));

  if (!spaces.length && list.length) {
    for (const item of list) {
      if (!item.ok) continue;
      item.ok = false;
      item.reason = '无可用层板空间';
      issues.push(`${item.label} 需放置 ${item.total}${item.unit}，无可用层板空间`);
    }
    return { placements: list.map(toPlacement), requiredArea, providedArea, utilization: 0, feasible: false, issues, shelfSpaces: [] };
  }

  const order = [...list].sort((a, b) => {
    const pa = ZONE_PREFERENCE[a.zone] ?? ZONE_PREFERENCE.shelf;
    const pb = ZONE_PREFERENCE[b.zone] ?? ZONE_PREFERENCE.shelf;
    return pa[0].localeCompare(pb[0]) || (b.w * b.d) - (a.w * a.d) || a.kind.localeCompare(b.kind);
  });

  for (const item of order) {
    if (!ITEM_CATALOG[item.kind]) continue;
    const pref = ZONE_PREFERENCE[item.zone] ?? ZONE_PREFERENCE.shelf;
    let remaining = item.total;
    const reasons = [];
    const slotMap = new Map();
    for (const category of pref) {
      if (remaining <= 0) break;
      const candidates = spaces.filter(s => s.kind === category).sort((a, b) => a.bay - b.bay || a.shelfY - b.shelfY);
      for (const space of candidates) {
        while (remaining > 0) {
          const fit = tryFit(space, item, space.width - space.used);
          if (!fit.ok) {
            for (const reason of fit.reasons) {
              const tagged = space.kind === 'desk' ? `桌面被占用(${reason})` : reason;
              if (!reasons.includes(tagged)) reasons.push(tagged);
            }
            break;
          }
          space.used = round(space.used + fit.w, 4);
          remaining--;
          const key = `${space.bay}@${space.shelfY}`;
          slotMap.set(key, (slotMap.get(key) ?? 0) + 1);
        }
        if (remaining <= 0) break;
      }
    }
    item.assigned = item.total - remaining;
    item.ok = remaining === 0;
    item.reason = item.ok ? '已全部放置' : reasons.slice(0, 4).join('；') || '无可用空间';
    item.slots = [...slotMap].map(([key, count]) => {
      const [bay, shelfY] = key.split('@');
      return { bay: Number(bay), shelfY: Number(shelfY), count };
    });
    if (item.slots.length) {
      item.bay = item.slots[0].bay;
      item.shelfY = item.slots[0].shelfY;
    }
    if (!item.ok) issues.push(`${item.label} 需放置 ${item.total}${item.unit}，实际仅分配 ${item.assigned}${item.unit}：${item.reason}`);
  }

  return {
    placements: list.map(toPlacement),
    requiredArea,
    providedArea,
    utilization: providedArea > 0 ? round(requiredArea / providedArea) : 0,
    feasible: issues.length === 0 && list.every(p => p.ok),
    issues,
    shelfSpaces: spaces.map(({ used, ...s }) => ({ ...s, used: round(used, 2) }))
  };
}

function toPlacement(item) {
  const { assigned, total, ok, reason, bay, shelfY, slots, kind, label } = item;
  return { kind, label, assigned, total, ok, reason, bay, shelfY, slots };
}

/** 面向界面的可读需求摘要。 */
export function describeRequirements(req = {}) {
  const lines = [];
  lines.push(`空间尺寸：宽 ${req.width} × 高 ${req.height} × 深 ${req.depth} mm`);
  lines.push(`预算：¥${req.budget}；功能：书桌${req.needs?.desk ? '✓' : '✗'} / 收纳${req.needs?.storage ? '✓' : '✗'} / 展示${req.needs?.display ? '✓' : '✗'}`);

  const hasErgonomics = Boolean(req.custom || req.ergonomics || req.userHeight);
  const height = req.userHeight ?? 170;
  const e = req.ergonomics ?? computeErgonomics(height);
  if (hasErgonomics) {
    lines.push(`身高 ${height} cm → 推荐桌面高 ${e.deskHeight} mm、座椅高 ${e.seatHeight} mm、坐姿眼高 ${e.eyeHeight} mm`);
    lines.push(`舒适取物区 ${e.comfortableShelfMin}–${e.comfortableShelfMax} mm；站立最大取物高 ${e.reachMax} mm（最低 ${e.reachMin} mm）`);
    lines.push(`坐姿链：肘高 ${e.elbowHeight} mm、显示器中心 ${e.monitorCenter} mm、推荐视距 ${e.viewDistance} mm、臂展 ${e.armReach} mm；桌下膝部净空 ${e.kneeClearHeight}×${e.kneeClearDepth} mm`);
    lines.push(`坐站交替桌面 ${e.posture?.standingDesk ?? e.standingDeskHeight} mm；${e.posture?.breakInterval ?? ''}`);
    lines.push('取物分区：' + (e.zones || []).map(z => `${z.label} ${z.min}–${z.max}mm（${z.advice}）`).join('；'));
  } else {
    lines.push('身高未指定：按默认 170 cm 基准（桌面高 750 mm、舒适取物 680–1390 mm）');
  }
  if (Array.isArray(req.features) && req.features.length) {
    lines.push('款式信号：' + req.features.map(f => FEATURE_LABELS[f] || f).join('、') + '（用于生成对应柜体形态）');
  }

  const preset = STYLE_PRESETS[req.style];
  lines.push(preset
    ? `风格：${preset.name}（推荐材料 ${preset.material}，饰面 ${preset.finish}，五金 ${preset.hardware}）${preset.description}`
    : '风格：未指定，待选择原木 / 现代 / 工业');

  const items = Array.isArray(req.items) ? req.items : [];
  lines.push(items.length
    ? '物品清单：' + items.map(i => `${i.label} ×${i.count}${i.unit}（${i.w}×${i.h}×${i.d} mm，${(i.orientation || ITEM_CATALOG[i.kind]?.orientation || '').split('，')[0]}）`).join('；')
    : '物品清单：未指定具体物品（按通用收纳规划）');

  const facets = [hasErgonomics, Boolean(preset), items.length > 0].filter(Boolean).length;
  const missing = [!hasErgonomics && '身高', !preset && '风格', !items.length && '物品清单'].filter(Boolean);
  lines.push(`解析置信：${facets === 3 ? '高' : facets === 2 ? '中' : facets === 1 ? '较低' : '仅基础约束'}（识别 ${facets}/3 项定制信息）`);
  if (missing.length) lines.push(`未识别提示：${missing.join('、')}未明确，已按默认配置处理`);
  if (Array.isArray(req.parsedFacts) && req.parsedFacts.length) lines.push('解析依据：' + req.parsedFacts.join('；'));
  return lines;
}
