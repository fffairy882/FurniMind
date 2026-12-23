/**
 * FurniMind 软件三维渲染器（Canvas 2D 后端）。
 * 提供真正的 z-buffer 遮挡、方向光阴影贴图、半球环境光、Blinn-Phong 高光、
 * 程序化木纹、板件倒角与自动取景，保证五金与板件之间不会出现浮空或穿模。
 * 坐标单位 mm，y 向上，z 朝向观察者。
 */

const CAM_DIST = 9000;
const SHADOW_SIZE = 512;

const norm = v => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];

/** 轴对齐（或绕 Y 轴旋转）长方体。 */
export function makeBox(x, y, z, w, h, d, opts = {}) {
  return {
    center: [x, y, z],
    axis: 'z',
    contour: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]],
    depth: d,
    rotY: opts.rotY || null,
    rgb: opts.rgb || [210, 180, 140],
    kind: opts.kind || 'wood',
    grain: opts.grain || 'auto',
    ao: opts.ao ?? 1,
    bevel: opts.bevel ?? 1.6,
    label: opts.label || '',
    id: opts.id || '',
    highlight: !!opts.highlight
  };
}

/** 圆柱/圆盘，axis 为圆柱轴线方向。用于偏心轮、托销、螺丝头、铰链杯。 */
export function makeDisc(x, y, z, diameter, thickness, axis = 'z', opts = {}) {
  const r = diameter / 2, n = opts.sides || 12;
  const contour = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + (opts.phase || 0);
    contour.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return {
    center: [x, y, z],
    axis, contour, depth: thickness,
    rotY: opts.rotY || null,
    rgb: opts.rgb || [170, 178, 182],
    kind: opts.kind || 'metal',
    grain: 'none',
    ao: opts.ao ?? 1,
    bevel: 0,
    label: opts.label || '',
    id: opts.id || '',
    highlight: !!opts.highlight
  };
}

/** 将旋转应用到世界坐标点。 */
function xform(p, rotY) {
  if (!rotY) return p;
  const dx = p[0] - rotY.px, dz = p[2] - rotY.pz;
  const ca = Math.cos(rotY.angle), sa = Math.sin(rotY.angle);
  return [rotY.px + dx * ca - dz * sa, p[1], rotY.pz + dx * sa + dz * ca];
}

function localToWorld(u, v, w, prim) {
  const [cx, cy, cz] = prim.center;
  let p;
  if (prim.axis === 'z') p = [cx + u, cy + v, cz + w];
  else if (prim.axis === 'y') p = [cx + u, cy + w, cz + v];
  else p = [cx + w, cy + v, cz + u];
  return xform(p, prim.rotY);
}

/** 生成带外法向的凸棱柱面片。 */
function primitiveFaces(prim) {
  const c = prim.contour, n = c.length, h = prim.depth / 2;
  const world = c.map(([u, v]) => [localToWorld(u, v, h, prim), localToWorld(u, v, -h, prim)]);
  const center = xform(prim.center, prim.rotY);
  const faces = [];
  const addFace = (raw, uv, poly) => {
    const centroid = raw.reduce((s, p) => [s[0] + p[0] / raw.length, s[1] + p[1] / raw.length, s[2] + p[2] / raw.length], [0, 0, 0]);
    let normal = norm(cross([raw[1][0] - raw[0][0], raw[1][1] - raw[0][1], raw[1][2] - raw[0][2]],
      [raw[2][0] - raw[0][0], raw[2][1] - raw[0][1], raw[2][2] - raw[0][2]]));
    let verts = raw, vuv = uv;
    if (dot(normal, [centroid[0] - center[0], centroid[1] - center[1], centroid[2] - center[2]]) < 0) {
      verts = [...raw].reverse();
      vuv = [...uv].reverse();
      normal = normal.map(v => -v);
    }
    faces.push({ verts, uv: vuv, poly, normal, prim, centroid });
  };
  addFace(world.map(p => p[0]), c.map(q => [...q]), c);
  addFace(world.map(p => p[1]), c.map(q => [...q]), c);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len = Math.hypot(c[j][0] - c[i][0], c[j][1] - c[i][1]);
    const sidePoly = [[0, 0], [len, 0], [len, prim.depth], [0, prim.depth]];
    addFace([world[i][1], world[j][1], world[j][0], world[i][0]],
      sidePoly.map(q => [...q]), sidePoly);
  }
  return faces;
}

/** 面内点到多边形边界的最小距离（用于倒角高光）。 */
function edgeDistance(uv, contour) {
  let best = Infinity;
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i], b = contour[(i + 1) % contour.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const dist = Math.abs((uv[0] - a[0]) * dy - (uv[1] - a[1]) * dx) / len;
    if (dist < best) best = dist;
  }
  return best;
}

function cameraBasis(yaw, pitch) {
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw), cosP = Math.cos(pitch), sinP = Math.sin(pitch);
  const toView = p => {
    const x1 = p[0] * cosY - p[2] * sinY;
    const z1 = p[0] * sinY + p[2] * cosY;
    return [x1, p[1] * cosP - z1 * sinP, p[1] * sinP + z1 * cosP];
  };
  const viewDir = norm([sinY * cosP, sinP, cosY * cosP]); // 指向相机
  return { toView, viewDir };
}

function buildShadowMap(faces, bounds) {
  const L = norm([-0.52, 0.86, 0.62]); // 指向光源：左前上方
  const right = norm(cross([0, 1, 0], L));
  const up = norm(cross(L, right));
  const center = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
  const span = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) * 1.15 + 200;
  const toLight = p => {
    const d = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
    return [dot(d, right) / span + 0.5, dot(d, up) / span + 0.5, dot(d, L)];
  };
  const buf = new Float32Array(SHADOW_SIZE * SHADOW_SIZE);
  buf.fill(-1e9);
  const raster = (a, b, c) => {
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) * SHADOW_SIZE));
    const x1 = Math.min(SHADOW_SIZE - 1, Math.ceil(Math.max(a[0], b[0], c[0]) * SHADOW_SIZE));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) * SHADOW_SIZE));
    const y1 = Math.min(SHADOW_SIZE - 1, Math.ceil(Math.max(a[1], b[1], c[1]) * SHADOW_SIZE));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-10) return;
    const s = 1 / area;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = (x + 0.5) / SHADOW_SIZE, py = (y + 0.5) / SHADOW_SIZE;
        const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) * s;
        const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) * s;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const idx = y * SHADOW_SIZE + x;
        if (z > buf[idx]) buf[idx] = z;
      }
    }
  };
  for (const f of faces) {
    if (f.prim.noShadow || dot(f.normal, L) <= 0.02) continue; // 背光面与微小五金不投阴影
    const v = f.verts.map(toLight);
    raster(v[0], v[1], v[2]);
    for (let k = 3; k < v.length; k++) raster(v[0], v[k - 1], v[k]);
  }
  const sample = (p) => {
    const q = toLight(p);
    const sx = Math.floor(q[0] * SHADOW_SIZE), sy = Math.floor(q[1] * SHADOW_SIZE);
    if (sx < 1 || sy < 1 || sx >= SHADOW_SIZE - 1 || sy >= SHADOW_SIZE - 1) return 1;
    const bias = span / SHADOW_SIZE * 3.2 + 6;
    let lit = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const d = buf[(sy + dy) * SHADOW_SIZE + (sx + dx)];
      lit += (d < q[2] - bias || d < -1e8) ? 1 : 0.42;
    }
    return lit / 9;
  };
  return { L, sample };
}

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }

/**
 * 渲染场景。返回 { ctx, width, height, project, stats } 供后续 2D 标注层使用。
 */
export function render3D(canvas, primitives, camera = {}, extraBounds = null) {
  const rect = canvas.getBoundingClientRect();
  const cw = Math.max(1, rect.width), ch = Math.max(1, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
  const scaleDpr = Math.min(dpr, 1100 / Math.max(cw, ch));
  const W = Math.max(1, Math.round(cw * scaleDpr)), H = Math.max(1, Math.round(ch * scaleDpr));
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  const yaw = camera.view === 'front' ? 0 : (camera.yaw ?? -0.58);
  const pitch = camera.view === 'front' ? 0.02 : (camera.pitch ?? 0.30);
  const zoom = camera.zoom ?? 1;
  const { toView, viewDir } = cameraBasis(yaw, pitch);
  const L = norm([-0.52, 0.86, 0.62]);
  const Hv = norm([L[0] + viewDir[0], L[1] + viewDir[1], L[2] + viewDir[2]]);

  const faces = [];
  const bounds = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
  for (const prim of primitives) {
    const fs = primitiveFaces(prim);
    for (const f of fs) {
      faces.push(f);
      for (const v of f.verts) {
        for (let k = 0; k < 3; k++) {
          if (v[k] < bounds.min[k]) bounds.min[k] = v[k];
          if (v[k] > bounds.max[k]) bounds.max[k] = v[k];
        }
      }
    }
  }
  if (!faces.length) return { ctx, width: W, height: H, project: () => [0, 0], stats: { faces: 0 } };

  // 自动取景：按实际三维投影包围盒缩放，确保完整入画不裁切
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  const consider = p => {
    const v = toView(p);
    const per = CAM_DIST / (CAM_DIST - v[2]);
    const rx = v[0] * per, ry = -v[1] * per;
    if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry; if (ry > maxY) maxY = ry;
  };
  for (const f of faces) f.verts.forEach(consider);
  if (extraBounds) extraBounds.forEach(consider);
  const padX = W * 0.085, padY = H * 0.075;
  const scale = Math.min((W - 2 * padX) / Math.max(1, maxX - minX),
    (H - 2 * padY) / Math.max(1, maxY - minY)) * zoom;
  const cx = W / 2 - (minX + maxX) / 2 * scale;
  const cy = H / 2 - (minY + maxY) / 2 * scale;
  const project = p => {
    const v = toView(p);
    const per = CAM_DIST / (CAM_DIST - v[2]);
    return [cx + v[0] * scale * per, cy - v[1] * scale * per, v[2]];
  };

  // 背景：墙面与地面的渐变、踢脚线、真实方向投影
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fbfaf7'); bg.addColorStop(0.62, '#f3efe7'); bg.addColorStop(1, '#eae4d8');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const floorA = project([bounds.min[0] - 600, 0, bounds.min[2] - 600]);
  const floorB = project([bounds.max[0] + 600, 0, bounds.max[2] + 900]);
  const fg = ctx.createLinearGradient(0, Math.min(floorA[1], floorB[1]) - 20, 0, H);
  fg.addColorStop(0, 'rgba(214,205,189,.42)'); fg.addColorStop(1, 'rgba(232,225,213,.10)');
  ctx.fillStyle = fg; ctx.fillRect(0, Math.max(0, floorA[1] - 12), W, H);
  // 沿光源方向投射的地面阴影（先画，被柜体遮住的部分自然覆盖）
  const shadowProj = p => {
    const t = Math.max(0, p[1]) / Math.max(0.2, L[1]);
    return project([p[0] - L[0] * t * 0.85, 0, p[2] - L[2] * t * 0.85]);
  };
  const hull = [];
  for (const prim of primitives) {
    if (prim.kind === 'hardware' || prim.label === 'item') continue;
    const [x, y, z] = prim.center;
    const hw = prim.axis === 'x' ? prim.depth : (prim.contour[1]?.[0] - prim.contour[0]?.[0] || 0);
    const hd = prim.axis === 'z' ? prim.depth : (prim.contour[2]?.[1] - prim.contour[0]?.[1] || 0);
    hull.push(shadowProj([x - hw / 2, y, z - hd / 2]), shadowProj([x + hw / 2, y, z + hd / 2]));
  }
  if (hull.length) {
    let sx0 = Math.min(...hull.map(p => p[0])), sx1 = Math.max(...hull.map(p => p[0]));
    let sy0 = Math.min(...hull.map(p => p[1])), sy1 = Math.max(...hull.map(p => p[1]));
    const sg = ctx.createRadialGradient((sx0 + sx1) / 2, (sy0 + sy1) / 2, 4,
      (sx0 + sx1) / 2, (sy0 + sy1) / 2, Math.max(20, (sx1 - sx0) * 0.62));
    sg.addColorStop(0, 'rgba(66,55,42,.24)'); sg.addColorStop(0.6, 'rgba(66,55,42,.10)');
    sg.addColorStop(1, 'rgba(66,55,42,0)');
    ctx.save(); ctx.translate((sx0 + sx1) / 2, (sy0 + sy1) / 2); ctx.scale(1, 0.42);
    ctx.translate(-(sx0 + sx1) / 2, -(sy0 + sy1) / 2);
    ctx.fillStyle = sg; ctx.beginPath();
    ctx.ellipse((sx0 + sx1) / 2, (sy0 + sy1) / 2, Math.max(20, (sx1 - sx0) * 0.62),
      Math.max(12, (sy1 - sy0) * 0.8), 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }

  const shadow = buildShadowMap(faces, bounds);
  const zbuf = new Float32Array(W * H);
  // 以已绘制的背景与地面阴影为底图，再做光栅化覆盖，避免清空背景
  const img = ctx.getImageData(0, 0, W, H);
  const data = img.data;
  const visibleFaces = [];

  const shadePixel = (u, v, wx, wy, wz, face) => {
    const prim = face.prim, n = face.normal;
    const ndl = Math.max(0, dot(n, L));
    const sh = prim.noShadow ? 1 : shadow.sample([wx, wy, wz]);
    // 半球环境光（天空冷白 / 地面暖灰）+ 方向光 + 镜面高光
    const hemi = 0.43 + 0.15 * (n[1] * 0.5 + 0.5);
    const diffuse = 0.58 * ndl * (0.34 + 0.66 * sh);
    const specK = prim.kind === 'metal' ? 0.45 : prim.kind === 'glass' ? 0.52 : prim.kind === 'screen' ? 0.18 : prim.kind === 'fabric' ? 0.02 : 0.07;
    const shin = prim.kind === 'metal' ? 62 : prim.kind === 'glass' ? 88 : prim.kind === 'screen' ? 45 : 22;
    const spec = specK * Math.pow(Math.max(0, dot(n, Hv)), shin) * sh;
    // 垂直环境遮蔽：越靠近地面与柜体深处越暗
    const heightAO = 0.93 + 0.07 * Math.min(1, Math.max(0, wy / 2400));
    let factor = (hemi + diffuse) * prim.ao * heightAO;
    let col = prim.rgb;
    // 程序化木纹：沿板材长轴，横向按面法向选取，避免侧板出现斜向摩尔纹
    if (prim.kind === 'wood' && prim.grain !== 'none') {
      const vertical = prim.grain === 'v' || (prim.grain === 'auto' && Math.abs(n[1]) < 0.5 && Math.abs(wy) > Math.abs(wx));
      const along = vertical ? wy : wx;
      const across = vertical ? (Math.abs(n[0]) > 0.5 ? wz : wx)
        : (Math.abs(n[2]) > 0.5 ? wz : wx);
      const seed = face.centroid[0] * 0.017 + face.centroid[2] * 0.011;
      const warp = Math.sin(along * 0.0014 + seed) * 0.7;
      const g = Math.sin((across + warp) * 0.024) * 0.55
        + Math.sin((across + warp * 0.5) * 0.009 + seed) * 0.30
        + Math.sin(along * 0.004 + across * 0.011) * 0.15;
      factor *= 1 + g * 0.020 * (Math.abs(n[0]) > 0.5 ? 0.5 : 1);
      col = [col[0], col[1] * 0.996, col[2] * 0.985];
    }
    // 板件倒角：靠近边缘产生细亮/暗带，呈现封边厚度
    if (prim.bevel > 0 && face.poly.length === 4) {
      const d = edgeDistance([u, v], face.poly);
      if (d < prim.bevel) {
        const edgeT = 1 - d / prim.bevel;
        factor *= 1 + (n[1] > 0.5 || n[2] > 0.5 ? 0.14 : -0.10) * edgeT;
      }
    }
    const warm = 1 + 0.012 * (1 - n[1]);
    return [clamp255(col[0] * factor * warm + spec * 255),
      clamp255(col[1] * factor + spec * 255),
      clamp255(col[2] * factor / warm + spec * 240)];
  };

  for (const face of faces) {
    if (dot(face.normal, viewDir) <= 0.001) continue;
    const pr = face.verts.map(v => {
      const vw = toView(v);
      const per = CAM_DIST / (CAM_DIST - vw[2]);
      return [cx + vw[0] * scale * per, cy - vw[1] * scale * per, 1 / (CAM_DIST - vw[2])];
    });
    const tri = (i0, i1, i2) => {
      const a = [pr[i0][0], pr[i0][1], pr[i0][2], face.uv[i0][0], face.uv[i0][1], ...face.verts[i0]];
      const b = [pr[i1][0], pr[i1][1], pr[i1][2], face.uv[i1][0], face.uv[i1][1], ...face.verts[i1]];
      const c = [pr[i2][0], pr[i2][1], pr[i2][2], face.uv[i2][0], face.uv[i2][1], ...face.verts[i2]];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-6) return;
      const inv = 1 / area;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) * inv;
          const w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
          const iz = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const idx = y * W + x;
          if (iz <= zbuf[idx]) continue;
          zbuf[idx] = iz;
          const q0 = w0 * a[2], q1 = w1 * b[2], q2 = w2 * c[2];
          const rgb = shadePixel(
            (q0 * a[3] + q1 * b[3] + q2 * c[3]) / iz,
            (q0 * a[4] + q1 * b[4] + q2 * c[4]) / iz,
            (q0 * a[5] + q1 * b[5] + q2 * c[5]) / iz,
            (q0 * a[6] + q1 * b[6] + q2 * c[6]) / iz,
            (q0 * a[7] + q1 * b[7] + q2 * c[7]) / iz, face);
          const o = idx * 4;
          data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 255;
        }
      }
    };
    tri(0, 1, 2);
    for (let k = 3; k < pr.length; k++) tri(0, k - 1, k);
    visibleFaces.push({ pr, face });
  }
  ctx.putImageData(img, 0, 0);

  // 精细线稿：仅绘制未被遮挡的面轮廓，增强板件接缝层次
  const lineScale = Math.max(1, W / cw);
  ctx.lineJoin = 'round';
  for (const { pr, face } of visibleFaces) {
    const prim = face.prim;
    const dark = prim.kind === 'metal' ? 'rgba(42,50,56,.42)' : 'rgba(72,54,36,.34)';
    ctx.strokeStyle = face.prim.highlight ? 'rgba(196,120,34,.92)' : dark;
    ctx.lineWidth = (face.prim.highlight ? 1.8 : prim.kind === 'metal' ? 0.55 : 0.8) * lineScale;
    for (let i = 0; i < pr.length; i++) {
      const a = pr[i], b = pr[(i + 1) % pr.length];
      let visible = true;
      for (const u of [0.25, 0.5, 0.75]) {
        const mx = Math.round(a[0] + (b[0] - a[0]) * u), my = Math.round(a[1] + (b[1] - a[1]) * u);
        if (mx < 0 || my < 0 || mx >= W || my >= H) { visible = false; break; }
        const iz = a[2] + (b[2] - a[2]) * u;
        if (iz < zbuf[my * W + mx] - iz * 0.002) { visible = false; break; }
      }
      if (!visible) continue;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
  }
  return { ctx, width: W, height: H, scale, dpr: scaleDpr, project, stats: { faces: faces.length } };
}
