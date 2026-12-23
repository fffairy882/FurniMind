/**
 * FurniMind 三维工作台视口：把真实板件、物品与五金转换为 3D 图元，
 * 交给 renderer3d 做带阴影与 z-buffer 的渲染，再叠加工程标注。
 */
import { makeBox, makeDisc, render3D } from './renderer3d.js';

const hash = s => { let v = 0; for (const ch of String(s || '')) v = (v * 31 + ch.charCodeAt(0)) | 0; return Math.abs(v); };
const STEEL = [166, 175, 181], CHROME = [208, 215, 219], DARK = [88, 97, 103];
const BRASS = [186, 158, 108];

const ITEM_RGB = {
  book: [176, 86, 72], laptop: [68, 78, 90], monitor: [56, 64, 74], desktop: [80, 86, 92],
  box: [194, 168, 130], printer: [222, 222, 216], plant: [88, 146, 96], file: [96, 124, 142],
  figure: [206, 138, 120], keyboard: [88, 94, 102]
};
const BOOK_COLORS = [[176, 86, 72], [96, 126, 148], [196, 152, 88], [104, 138, 112], [142, 108, 140]];

/** 门绕铰链旋转（与 renderer3d 使用同一变换）。 */
function rotatePoint(x, y, z, rotY) {
  if (!rotY) return [x, y, z];
  const dx = x - rotY.px, dz = z - rotY.pz;
  const ca = Math.cos(rotY.angle), sa = Math.sin(rotY.angle);
  return [rotY.px + dx * ca - dz * sa, y, rotY.pz + dx * sa + dz * ca];
}

export const MAX_DOOR_ANGLE = 1.75; // 约 100°，对应 110° 液压铰链的可用开度
const hingeOf = p => p.hingeSide || (hash(p.id) % 2 === 0 ? 'left' : 'right');

/** 屏幕坐标凸包（单调链），用于把三维门板/抽屉面板变成可拾取的二维多边形。 */
function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

export function drawViewport(canvas, state, cur, req, pal) {
  if (!canvas || !cur || !req) return { hits: [] };
  const W = req.width, H = req.height, D = req.depth;
  const design = cur.design;
  const bays = Math.max(1, design?.bays || 1);
  const t = design?.thickness || 18;
  const clear = (W - (bays + 1) * t) / bays;
  const bayCenter = i => -W / 2 + t + clear / 2 + i * (clear + t);
  const deskPart = cur.parts.find(p => p.name === '桌板');
  const deskBay = deskPart ? Math.round((deskPart.x - (-W / 2 + t + clear / 2)) / (clear + t)) : -1;
  const deskY = deskPart ? deskPart.y + deskPart.h / 2 : null;
  const sceneActive = state.showScene && state.assemblyStep < 0 && state.view !== 'explode';
  const hwActive = state.showHardware && state.assemblyStep < 0 && state.view !== 'explode';
  // 轴测与正视都允许开合（爆炸图与装配演示时保持闭合，便于识别板件）
  const openActive = state.assemblyStep < 0 && state.view !== 'explode';
  const doorAngle = openActive ? Math.max(0, Math.min(MAX_DOOR_ANGLE, state.doorOpen ?? 0.58)) : 0;
  const drawerMax = Math.min(280, D * 0.62);
  const drawerPull = openActive ? Math.max(0, Math.min(1, state.drawerOpen ?? 0)) * drawerMax : 0;
  const hitSeeds = [];

  let allowed = null, highlight = null;
  const asm = cur.assembly;
  if (state.assemblyStep >= 0 && asm?.steps[state.assemblyStep]) {
    allowed = new Set();
    for (let i = 0; i <= state.assemblyStep; i++) asm.steps[i].parts.forEach(id => allowed.add(id));
    highlight = new Set(asm.steps[state.assemblyStep].parts);
  }

  const parts = cur.parts.filter(p => !allowed || allowed.has(p.id));
  const prims = [];
  const extraBounds = [];
  const add = p => prims.push(p);
  const transformed = new Map();

  for (const p of parts) {
    let x = p.x, y = p.y, z = p.z;
    if (state.view === 'explode') {
      const bay = Math.round((x + W / 2) / (W / Math.max(1, design.bays || 2)));
      x += (bay - (design.bays - 1) / 2) * 130;
      z += (y / H) * 160;
    }
    const isDesk = p.name === '桌板';
    const isDoor = p.name === '柜门' || p.name === '衣柜门';
    const isDrawer = p.name === '抽屉面板';
    const isDrawerBox = /^drawer-/.test(p.id);
    let rotY = null;
    if (isDoor && doorAngle > 0.001) {
      const hingeSide = hingeOf(p);
      const angle = hingeSide === 'left' ? doorAngle : -doorAngle;
      rotY = { angle, px: hingeSide === 'left' ? x - p.w / 2 : x + p.w / 2, pz: D / 2 };
    }
    if (isDrawerBox && drawerPull > 0) {
      const m = /^drawer-(?:front|side|bottom|back)-(\d+)-(\d+)/.exec(p.id);
      if (m) z += drawerPull;
    }
    const hl = highlight?.has(p.id);
    let rgb, ao = 0.95, grain = 'auto';
    if (hl) { rgb = [232, 186, 110]; ao = 1.06; }
    else if (isDesk) { rgb = [pal.dark[0] * 0.80, pal.dark[1] * 0.75, pal.dark[2] * 0.70]; ao = 0.98; grain = 'h'; }
    else if (isDoor || isDrawer) { rgb = [pal.face[0] * 0.97, pal.face[1] * 0.96, pal.face[2] * 0.94]; ao = 1.03; grain = 'v'; }
    else if (p.name === '背板') { rgb = [pal.dark[0] * 0.92, pal.dark[1] * 0.92, pal.dark[2] * 0.92]; ao = 0.82; grain = 'v'; }
    else if (p.name === '挂衣杆') { rgb = STEEL; ao = 0.96; grain = 'none'; }
    else if (isDrawerBox) { rgb = [pal.face[0] * 0.93, pal.face[1] * 0.91, pal.face[2] * 0.88]; ao = 0.93; grain = p.h > p.w ? 'v' : 'h'; }
    else if (p.name === '层板' || p.name === '底板' || p.name === '顶板') { rgb = pal.face; ao = 0.95; grain = 'h'; }
    else { rgb = pal.face; ao = 0.97; grain = 'v'; }
    const prim = makeBox(x, y, z, p.w, p.h, p.d, {
      rgb, ao, grain, rotY, id: p.id, label: p.name, highlight: hl,
      kind: p.name === '挂衣杆' ? 'metal' : 'wood', bevel: isDoor || isDrawer ? 2.2 : 1.6
    });
    add(prim);
    transformed.set(p.id, { p, x, y, z, rotY, prim });
    if (openActive && (isDoor || isDrawer)) {
      hitSeeds.push(isDoor
        ? { type: 'door', id: p.id, p, x, y, z, rotY, hingeSide: hingeOf(p) }
        : { type: 'drawer', id: p.id, p, x, y, z, rotY: null });
    }

    // 门板/抽屉面板的铣型凹框：用细木线在面板正面造成真实的凹凸层次
    if ((isDoor || isDrawer) && p.w > 180 && p.h > 180 && state.view !== 'explode') {
      const inset = 42, frameT = 3.2, fz = p.d / 2 + 0.9;
      const lx = -p.w / 2 + inset, rx = p.w / 2 - inset;
      const by = -p.h / 2 + inset, ty = p.h / 2 - inset;
      const bars = [
        [lx, by, rx, by], [lx, ty, rx, ty], [lx, by, lx, ty], [rx, by, rx, ty]
      ];
      for (const [u1, v1, u2, v2] of bars) {
        const pt = rotatePoint(x + (u1 + u2) / 2, y + (v1 + v2) / 2, z + fz, rotY);
        add(makeBox(pt[0], pt[1], pt[2],
          Math.abs(u2 - u1) + frameT, Math.abs(v2 - v1) + frameT, 1.2, {
            rgb: [pal.dark[0] * 0.88, pal.dark[1] * 0.86, pal.dark[2] * 0.83],
            ao: 1.04, grain: 'none', id: p.id + '-frame', label: '门板造型线',
            kind: 'wood', bevel: 0
          }));
      }
    }
  }

  // ---------------- 真实五金几何：按安装规范定位，全部纳入 z-buffer ----------------
  if (hwActive) {
    const uprightX = [];
    for (let i = 0; i <= bays; i++) uprightX.push(-W / 2 + t / 2 + i * (clear + t));
    const frontZ = D / 2, backZ = -D / 2 + (design?.backPanel ? 6 : 0);

    // 1. 三合一偏心轮：位于竖隔板内侧，距前缘 37mm（32mm 系统标准）
    for (const p of cur.parts) {
      if (!['层板', '底板', '顶板', '桌板'].includes(p.name)) continue;
      const lo = p.x - p.w / 2, hi = p.x + p.w / 2;
      const sides = uprightX.filter(ux => Math.abs(ux - lo) < t || Math.abs(ux - hi) < t);
      for (const ux of sides) {
        const inner = ux < p.x ? ux + t / 2 : ux - t / 2;
        const dir = ux < p.x ? 1 : -1;
        for (const z of [frontZ - 37, backZ + 42]) {
          add(makeDisc(inner + dir * 0.9, p.y, z, 15, 1.6, 'x', {
            rgb: CHROME, kind: 'metal', ao: 0.94, label: '三合一偏心轮'
          }));
          add(makeDisc(inner + dir * 1.9, p.y, z, 7.5, 0.6, 'x', {
            rgb: DARK, kind: 'metal', ao: 0.94, label: '偏心轮调节槽'
          }));
        }
      }
    }

    // 2. 层板托销：每块活动层板四角各一枚，Ø5×12
    for (const p of cur.parts) {
      if (p.name !== '层板') continue;
      const lo = p.x - p.w / 2, hi = p.x + p.w / 2;
      const sides = uprightX.filter(ux => Math.abs(ux - lo) < t || Math.abs(ux - hi) < t);
      for (const ux of sides) {
        const inner = ux < p.x ? ux + t / 2 : ux - t / 2;
        const dir = ux < p.x ? 1 : -1;
        for (const z of [frontZ - 38, backZ + 45]) {
          add(makeDisc(inner + dir * 6, p.y - p.h / 2 - 5, z, 5, 12, 'x', {
            rgb: DARK, kind: 'metal', ao: 0.92, label: '层板托销'
          }));
        }
      }
    }

    // 3. 背板自攻螺丝：沿四角固定，Ø4.5 沉头
    if (design?.backPanel) {
      for (let i = 0; i < bays; i++) {
        const cx = bayCenter(i), lo = cx - clear / 2, hi = cx + clear / 2;
        for (const sx of [lo + 28, hi - 28]) for (const sy of [t + 28, H - t - 28]) {
          add(makeDisc(sx, sy, backZ + 0.8, 4.5, 1.2, 'z', {
            rgb: STEEL, kind: 'metal', ao: 0.86, label: '沉头自攻螺丝'
          }));
        }
      }
    }

    // 4. 柜门铰链（上下各一只 110° 液压铰链 + 固定座 + 座螺丝）与门拉手
    for (const [id, info] of transformed) {
      const { p, x, y, z, rotY } = info;
      const isDoor = p.name === '柜门' || p.name === '衣柜门';
      const isDrawer = p.name === '抽屉面板';
      if (!isDoor && !isDrawer) continue;
      const hingeSide = p.hingeSide || (hash(p.id) % 2 === 0 ? 'left' : 'right');
      if (isDoor) {
        const offset = Math.min(115, p.h * 0.24);
        const dir = hingeSide === 'left' ? 1 : -1;
        // 侧板内侧面：左铰链时门板左缘压住左立板一半，内侧面在门缘向内 t/2 处
        const innerX = hingeSide === 'left' ? x - p.w / 2 + t / 2 : x + p.w / 2 - t / 2;
        const plateX = innerX + dir * 2.2;
        const pivotX = hingeSide === 'left' ? x - p.w / 2 : x + p.w / 2;
        for (const hy of [y - p.h / 2 + offset, y + p.h / 2 - offset]) {
          const hx = x + (hingeSide === 'left' ? -p.w / 2 + 22 : p.w / 2 - 22);
          const cupZ = z - p.d / 2 - 2;
          // 35mm 铰链杯（嵌入门板背面，随门转动）
          add(makeDisc(hx, hy, cupZ, 35, 3.2, 'z', {
            rgb: STEEL, kind: 'metal', ao: 0.98, rotY, label: '35mm 铰链杯'
          }));
          // 固定座：贴在侧板内侧面上，距柜体前缘 36mm（不随门转动）
          add(makeBox(plateX, hy, frontZ - 36, 4.4, 46, 16, {
            rgb: DARK, kind: 'metal', ao: 0.95, bevel: 0.4, label: '铰链固定座'
          }));
          add(makeBox(plateX, hy, frontZ - 12, 4.4, 20, 42, {
            rgb: STEEL, kind: 'metal', ao: 0.96, bevel: 0.4, label: '铰链底座臂'
          }));
          // 活动铰链臂：从铰链杯伸到门缘铰链轴，随门一起绕铰链旋转
          add(makeBox((hx + pivotX) / 2, hy, frontZ - 2, Math.abs(hx - pivotX) + 8, 12, 10, {
            rgb: STEEL, kind: 'metal', ao: 1.0, bevel: 0.4, rotY, label: '液压铰链臂'
          }));
          // 固定座两枚安装螺丝（朝向柜内，钉在侧板内侧面）
          for (const dy of [-14, 14]) {
            add(makeDisc(innerX + dir * 4.9, hy + dy, frontZ - 36, 4.5, 1.2, 'x', {
              rgb: CHROME, kind: 'metal', ao: 0.95, label: '铰链座螺丝'
            }));
          }
        }
        // 竖向拉手：靠近开启侧，距门上沿约 1/4 高度
        const hSide = p.handleSide || (hingeSide === 'left' ? 'right' : 'left');
        const hx = x + (hSide === 'left' ? -p.w / 2 + 42 : p.w / 2 - 42);
        const hy = y + Math.min(p.h * 0.24, 210);
        const barLen = Math.min(180, p.h * 0.32);
        const front = z + p.d / 2;
        add(makeBox(hx, hy, front + 22, 12, barLen, 10, {
          rgb: CHROME, kind: 'metal', ao: 1.04, rotY, bevel: 0.8, label: '不锈钢拉手'
        }));
        for (const dy of [-barLen / 2 + 18, barLen / 2 - 18]) {
          add(makeDisc(hx, hy + dy, front + 11, 10, 22, 'z', {
            rgb: BRASS, kind: 'metal', ao: 1.0, rotY, label: '拉手立柱'
          }));
        }
      } else {
        // 抽屉横向拉手
        const front = z + p.d / 2;
        add(makeBox(x, y + p.h * 0.1, front + 20, 160, 11, 10, {
          rgb: CHROME, kind: 'metal', ao: 1.04, bevel: 0.8, label: '抽屉拉手'
        }));
        for (const dx of [-62, 62]) {
          add(makeDisc(x + dx, y + p.h * 0.1, front + 10, 9, 20, 'z', {
            rgb: BRASS, kind: 'metal', ao: 1.0, label: '拉手立柱'
          }));
        }
      }
    }

    // 5. 抽屉缓冲滑轨：位于抽屉侧板与柜体侧板之间
    for (const p of cur.parts) {
      if (p.name !== '抽屉侧板') continue;
      const d = /^drawer-side-(\d+)-(\d+)/.exec(p.id);
      const drawerCenter = d ? bayCenter(Number(d[1])) : p.x;
      const dir = p.x < drawerCenter ? -1 : 1;
      const z = p.z + drawerPull;
      add(makeBox(p.x + dir * (p.w / 2 + 1.6), p.y + p.h / 2 - 15, z, 3, 14, p.d * 0.86, {
        rgb: CHROME, kind: 'metal', ao: 1.02, bevel: 0, label: '三节缓冲滑轨'
      }));
    }

    // 6. 挂衣杆托
    for (const p of cur.parts) {
      if (p.name !== '挂衣杆') continue;
      for (const sx of [p.x - p.w / 2 + 6, p.x + p.w / 2 - 6]) {
        add(makeDisc(sx, p.y, p.z, 28, 4, 'x', {
          rgb: BRASS, kind: 'metal', ao: 0.92, label: '挂衣杆法兰托'
        }));
      }
    }
  }

  // ---------------- 场景物品与座椅 ----------------
  if (sceneActive && deskPart && deskBay >= 0) {
    const bx = bayCenter(deskBay), left = bx - clear / 2, right = bx + clear / 2;
    extraBounds.push([left + 24, 0, -D / 2 + 8], [right - 24, deskY - deskPart.h, -D / 2 + 8]);
    const chairZ = D / 2 + 255, seatY = Math.max(420, Math.round(deskY * 0.6));
    const chairRgb = [116, 130, 138], legRgb = [76, 84, 90];
    add(makeBox(bx, seatY, chairZ, 400, 38, 380, { rgb: chairRgb, kind: 'fabric', ao: 0.96, label: 'item' }));
    add(makeBox(bx, seatY + 165, chairZ + 170, 380, 290, 34, { rgb: chairRgb, kind: 'fabric', ao: 0.96, label: 'item' }));
    for (const dx of [-180, 180]) for (const dz of [-165, 165])
      add(makeBox(bx + dx, seatY / 2 - 10, chairZ + dz, 36, Math.max(100, seatY - 20), 36,
        { rgb: legRgb, kind: 'metal', ao: 0.92, label: 'item' }));
    extraBounds.push([bx + 210, seatY + 320, chairZ + 190]);
  }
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
        const spec = cur.itemCatalog?.[place.kind] ||
          { w: 200, h: 200, d: 180 }[place.kind] || { w: 200, h: 200, d: 180 };
        const rgb = ITEM_RGB[place.kind] || [150, 150, 150];
        const baseY = slot.shelfY;
        if (place.kind === 'book') {
          const unitW = Math.max(22, Math.min(spec.w, spec.d));
          const fit = Math.max(0, Math.min(slot.count, Math.floor((limitX - x) / (unitW + 1))));
          for (let k = 0; k < fit; k++) {
            add(makeBox(x + unitW / 2, baseY + spec.h / 2, zFront - 92, unitW, spec.h, 150,
              { rgb: BOOK_COLORS[k % BOOK_COLORS.length], kind: 'matte', ao: 0.94, label: 'item' }));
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
              add(makeBox(cx, baseY + 9, z + 40, 360, 18, 240, { rgb, kind: 'metal', ao: 0.96, label: 'item' }));
              add(makeBox(cx, baseY + 125, z - 80, 360, 230, 12, { rgb: [64, 74, 86], kind: 'metal', ao: 0.96, label: 'item' }));
              add(makeBox(cx, baseY + 125, z - 72, 320, 190, 2, { rgb: [72, 108, 132], kind: 'screen', ao: 1.05, label: 'item' }));
            } else if (place.kind === 'monitor') {
              add(makeBox(cx, baseY + 55, z - 60, 70, 110, 60, { rgb, kind: 'metal', ao: 0.96, label: 'item' }));
              add(makeBox(cx, baseY + 290, z - 60, Math.min(610, span), 360, 24, { rgb, kind: 'metal', ao: 0.96, label: 'item' }));
              add(makeBox(cx, baseY + 290, z - 46, Math.min(570, span - 40), 310, 2, { rgb: [62, 100, 124], kind: 'screen', ao: 1.06, label: 'item' }));
            } else if (place.kind === 'plant') {
              add(makeBox(cx, baseY + 85, z, 170, 170, 170, { rgb: [174, 126, 92], kind: 'matte', ao: 0.96, label: 'item' }));
              add(makeDisc(cx, baseY + 265, z, 200, 200, 'y', { rgb, kind: 'matte', ao: 1.0, label: 'item' }));
            } else {
              add(makeBox(cx, baseY + spec.h / 2, z, span, spec.h, Math.min(spec.d, 320),
                { rgb, kind: 'matte', ao: 0.94, label: 'item' }));
            }
            x += span + 20;
          }
        }
        occupied.set(key, x + 16);
      }
    }
  } else if (sceneActive && deskPart && deskBay >= 0 && !cur.storagePlan) {
    const zFront = D / 2 - (design?.backPanel ? 6 : 0);
    add(makeBox(bayCenter(deskBay), deskY + 9, zFront - 160, 360, 18, 240, { rgb: [68, 78, 90], kind: 'metal', ao: 0.96, label: 'item' }));
    add(makeBox(bayCenter(deskBay), deskY + 125, zFront - 280, 360, 230, 12, { rgb: [68, 78, 90], kind: 'metal', ao: 0.96, label: 'item' }));
  }

  if (state.showHuman) {
    const hh = state.mode === 'v3' ? (req.userHeight || 170) * 10 : 1700;
    extraBounds.push([-W / 2 - 440, 0, D / 2 + 140], [-W / 2 - 360, hh, D / 2 + 140]);
  }
  if (state.showDims) {
    extraBounds.push([-W / 2, H + 120, 0], [W / 2, H + 120, 0], [-W / 2 - 160, 0, 0], [-W / 2 - 160, H, 0]);
  }
  if (sceneActive && deskPart && deskBay >= 0) {
    extraBounds.push([W / 2 + 380, deskY + 140, D / 2 + 60]);
  }
  // 取景包络始终包含柜门/抽屉的「全开」位置：拖动开合时相机不跟着缩放跳动
  if (openActive) {
    for (const s of hitSeeds) {
      const p = s.p;
      if (s.type === 'door') {
        const pivotX = s.hingeSide === 'left' ? s.x - p.w / 2 : s.x + p.w / 2;
        const sign = s.hingeSide === 'left' ? 1 : -1;
        for (const a of [0, 0.45, 0.9, 1.35, MAX_DOOR_ANGLE]) {
          for (const u of [-p.w / 2, p.w / 2]) for (const dz of [-p.d / 2, p.d / 2]) {
            extraBounds.push(rotatePoint(s.x + u, s.y + p.h / 2, s.z + dz,
              { angle: sign * a, px: pivotX, pz: D / 2 }));
          }
        }
      } else {
        for (const u of [-p.w / 2, p.w / 2]) {
          extraBounds.push([s.x + u, s.y + p.h / 2, s.z + p.d / 2 + drawerMax]);
        }
      }
    }
  }

  // 微小五金与造型线不参与阴影贴图，避免细长金属件出现阴影条纹
  for (const p of prims) {
    if (p.label === '门板造型线' || (p.kind === 'metal' && p.label !== 'item')) p.noShadow = true;
  }

  const view = render3D(canvas, prims, {
    yaw: state.yaw, pitch: state.pitch, zoom: state.zoom, view: state.view
  }, extraBounds);
  const { ctx, width: cw, height: ch, dpr: rdpr, project } = view;
  ctx.setTransform(rdpr, 0, 0, rdpr, 0, 0);
  const w = cw / rdpr, h = ch / rdpr;
  // renderer3d 的 project 返回内部分辨率坐标，标注层统一换算到 CSS 像素
  const P = (x, y, z) => { const q = project([x, y, z]); return [q[0] / rdpr, q[1] / rdpr, q[2]]; };
  ctx.lineJoin = 'round';

  // ---------------- 三维直接操作拾取信息：柜门 / 抽屉面板 ----------------
  // 每块门板/抽屉面板投影为屏幕凸包（取前后 8 角点的凸包，门开大时仍可抓住），
  // 并记录单位开合量对应的屏幕拖动方向与像素灵敏度，用于 1:1 跟手拖动。
  const hits = [];
  for (const s of hitSeeds) {
    const p = s.p, corners = [];
    for (const u of [-p.w / 2, p.w / 2]) for (const v of [-p.h / 2, p.h / 2]) for (const dz of [-p.d / 2, p.d / 2]) {
      const q = P(...rotatePoint(s.x + u, s.y + v, s.z + dz, s.rotY));
      corners.push(q);
    }
    const poly = convexHull(corners.map(c => [c[0], c[1]]));
    if (poly.length < 3) continue;
    let depth = 0;
    for (const c of corners) depth += c[2];
    depth /= corners.length;
    if (s.type === 'door') {
      const hSide = p.handleSide || (s.hingeSide === 'left' ? 'right' : 'left');
      const pivotX = s.hingeSide === 'left' ? s.x - p.w / 2 : s.x + p.w / 2;
      const sign = s.hingeSide === 'left' ? 1 : -1;
      const hx = s.x + (hSide === 'left' ? -p.w / 2 + 42 : p.w / 2 - 42);
      const hy = s.y + Math.min(p.h * 0.24, 210);
      const handleAt = a => P(...rotatePoint(hx, hy, s.z + p.d / 2 + 10, { angle: sign * a, px: pivotX, pz: D / 2 }));
      const q0 = handleAt(doorAngle), q1 = handleAt(doorAngle + 0.08);
      const dx = q1[0] - q0[0], dy = q1[1] - q0[1], len = Math.hypot(dx, dy);
      hits.push({
        type: 'door', id: p.id, label: p.name, poly, depth,
        dir: len > 0.3 ? [dx / len, dy / len] : [s.hingeSide === 'left' ? -1 : 1, 0],
        // 灵敏度下限 90px/rad：门把手朝相机方向摆动时屏幕位移很小，避免轻点就甩到全开
        pxPerUnit: Math.max(90, len > 0.3 ? len / 0.08 : 0),
        max: MAX_DOOR_ANGLE
      });
    } else {
      const h0 = P(s.x, s.y, s.z + p.d / 2 + 10);
      const h1 = P(s.x, s.y, s.z + p.d / 2 + 10 + 0.08 * drawerMax);
      const dx = h1[0] - h0[0], dy = h1[1] - h0[1], len = Math.hypot(dx, dy);
      hits.push({
        type: 'drawer', id: p.id, label: p.name, poly, depth,
        dir: len > 0.3 ? [dx / len, dy / len] : [0, 1],
        pxPerUnit: Math.max(110, len > 0.3 ? len / 0.08 : 0),
        max: 1
      });
    }
  }

  // ---------------- 2D 工程标注 ----------------
  if (state.showHuman) {
    const hh = state.mode === 'v3' ? (req.userHeight || 170) * 10 : 1700;
    // 人体标尺放在垂直尺寸线外侧，避免身高与 2400mm 标注文字互相压盖
    const hx = -W / 2 - 360, hz = D / 2 + 140;
    const base = P(hx, 0, hz), head = P(hx, hh, hz), shoulder = P(hx, hh * 0.82, hz), hip = P(hx, hh * 0.53, hz);
    const sc = view.scale / rdpr;
    ctx.strokeStyle = '#90a39a'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(base[0], base[1]); ctx.lineTo(head[0], head[1]); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(head[0], head[1] + 52 * sc, 52 * sc, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#70887d'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`${hh / 10} cm`, head[0], head[1] - 5); ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(150,175,162,.20)'; ctx.strokeStyle = 'rgba(105,135,120,.50)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(shoulder[0] - 105 * sc, shoulder[1]); ctx.lineTo(shoulder[0] + 105 * sc, shoulder[1]);
    ctx.lineTo(hip[0] + 72 * sc, hip[1]); ctx.lineTo(hip[0] - 72 * sc, hip[1]);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    if (state.mode === 'v3' && req.ergonomics) {
      const lo = P(hx - 60, req.ergonomics.comfortableShelfMin, hz);
      const hi = P(hx - 60, req.ergonomics.comfortableShelfMax, hz);
      ctx.strokeStyle = '#5c9d7b'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(lo[0], lo[1]); ctx.lineTo(hi[0], hi[1]); ctx.stroke();
      // 文字右对齐贴在标尺外侧，不再压到柜体或尺寸线上
      ctx.fillStyle = '#3f7a5c'; ctx.font = '9.5px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText('舒适取物区', Math.min(lo[0], hi[0]) - 9, (lo[1] + hi[1]) / 2 + 3);
      ctx.textAlign = 'left';
    }
  }

  if (sceneActive && deskPart && deskBay >= 0) {
    const bx = bayCenter(deskBay), left = bx - clear / 2, right = bx + clear / 2;
    const knee = [P(left + 24, 0, -D / 2 + 8), P(right - 24, 0, -D / 2 + 8),
      P(right - 24, deskY - deskPart.h, -D / 2 + 8), P(left + 24, deskY - deskPart.h, -D / 2 + 8)];
    ctx.fillStyle = 'rgba(74,150,112,.09)'; ctx.strokeStyle = 'rgba(74,150,112,.68)';
    ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
    ctx.beginPath(); knee.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
    const kp = P(bx, Math.min(300, deskY * .42), -D / 2 + 10);
    ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    const kw = ctx.measureText('腿部活动空间').width + 12;
    ctx.fillStyle = 'rgba(255,254,250,.78)';
    ctx.beginPath(); ctx.roundRect(kp[0] - kw / 2, kp[1] - 11, kw, 16, 8); ctx.fill();
    ctx.fillStyle = '#3e7d5f'; ctx.fillText('腿部活动空间', kp[0], kp[1] + 1); ctx.textAlign = 'left';

    const anchor = P(right, deskY, D / 2);
    const tag = P(W / 2 + 160, deskY + 90, D / 2 + 40);
    const txt = `书桌区 · ${Math.round(deskY)}mm`;
    ctx.strokeStyle = 'rgba(45,106,80,.78)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(anchor[0], anchor[1]); ctx.lineTo(tag[0], tag[1]); ctx.stroke();
    ctx.font = 'bold 10.5px sans-serif';
    const tw = ctx.measureText(txt).width + 14;
    ctx.fillStyle = 'rgba(45,106,80,.94)';
    ctx.beginPath(); ctx.roundRect(tag[0], tag[1] - 12, tw, 20, 10); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(txt, tag[0] + tw / 2, tag[1] + 2);
    ctx.textAlign = 'left';
  }

  if (state.showDims) {
    const d1 = P(-W / 2, H + 90, 0), d2 = P(W / 2, H + 90, 0);
    const d3 = P(-W / 2 - 140, 0, 0), d4 = P(-W / 2 - 140, H, 0);
    const line = (a, b, text, vertical) => {
      ctx.strokeStyle = '#6f8578'; ctx.fillStyle = '#466052'; ctx.lineWidth = 1; ctx.font = '11px sans-serif';
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      if (vertical) {
        // 高度数字右对齐贴在尺寸线外侧，避让人体标尺
        ctx.textAlign = 'right';
        ctx.fillText(text, Math.min(a[0], b[0]) - 7, (a[1] + b[1]) / 2 + 4);
        ctx.textAlign = 'left';
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(text, (a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 6);
        ctx.textAlign = 'left';
      }
    };
    line(d1, d2, W + ' mm'); line(d3, d4, H + ' mm', true);
    const desk = cur.parts.find(p => p.name === '桌板');
    if (desk) {
      const dd = P(-W / 2 - 140, desk.y + desk.h / 2, 0);
      ctx.fillStyle = '#2d6a50'; ctx.font = 'bold 10.5px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(`桌面 ${Math.round(desk.y + desk.h / 2)}mm`, dd[0] - 7, dd[1] + 3);
      ctx.textAlign = 'left';
    }
  }
  return { hits };
}
