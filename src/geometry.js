/**
 * Furniture geometry uses millimeters, y up and z toward the user.
 * Each panel is an axis-aligned box with its own center and dimensions.
 */
export function buildGeometry(req, design) {
  const { width: W, height: H, depth: D } = req;
  const { bays, deskBay, shelves, thickness: t, material, backPanel } = design;
  const clear = (W - (bays + 1) * t) / bays;
  const innerDepth = D - (backPanel ? 6 : 0);
  const hasDeskHeight = design.deskHeight !== undefined && design.deskHeight !== null;
  const dh = hasDeskHeight ? design.deskHeight : 740;
  if (hasDeskHeight && (!Number.isFinite(dh) || dh < 700 || dh > 800)) {
    throw new RangeError('桌面高度 deskHeight 必须介于 700 和 800 mm 之间');
  }
  const MODULE_TYPES = new Set(['open','desk','door','drawer','wardrobe','tv']);
  const DOOR_STYLES = new Set(['panel','frame','glass','louver']);
  const validZone = z => Array.isArray(z) && z.length === 2 &&
    Number.isFinite(z[0]) && Number.isFinite(z[1]) && z[0] >= 0 && z[1] <= 1 && z[1] - z[0] >= 0.12;
  const modules = design.modules === undefined || design.modules === null ? null : design.modules;
  if (modules && (!Array.isArray(modules) || modules.length !== bays ||
      !modules.every(m => m && typeof m === 'object' && MODULE_TYPES.has(m.type) &&
        (m.shelves === undefined || (Number.isInteger(m.shelves) && m.shelves >= 0)) &&
        (m.doorStyle === undefined || DOOR_STYLES.has(m.doorStyle)) &&
        (m.zone === undefined || validZone(m.zone)) &&
        (m.stack === undefined || (Array.isArray(m.stack) && m.stack.length > 0 &&
          m.stack.every(s => s && MODULE_TYPES.has(s.type) &&
            (s.doorStyle === undefined || DOOR_STYLES.has(s.doorStyle)) &&
            (s.shelves === undefined || Number.isInteger(s.shelves)) &&
            (s.zone === undefined || validZone(s.zone)))))))) {
    throw new RangeError('模块配置无效：需为长度等于 bays 的合法模块数组');
  }
  const shelfCount = i => {
    if (!modules) return shelves[i];
    const m = modules[i];
    if (m.stack) return m.shelves ?? shelves[i];
    if (m.type === 'drawer') return 0; // 抽屉模块的 shelves 表示抽屉个数
    if (m.type === 'wardrobe' || m.type === 'tv') return m.shelves ?? 0;
    return m.shelves ?? shelves[i];
  };
  if (modules && !Array.from({length:bays},(_,i)=>shelfCount(i))
      .every(n => Number.isInteger(n) && n >= 0)) {
    throw new RangeError('模块层板数量无效');
  }
  if (![W,H,D,t,clear,innerDepth].every(Number.isFinite) ||
      clear <= 0 || H <= 2*t || innerDepth <= 0 || t <= 0 ||
      !Number.isInteger(bays) || bays < 1 ||
      !Array.isArray(shelves) || shelves.length !== bays ||
      !shelves.every(n => Number.isInteger(n) && n >= 0) ||
      !Number.isInteger(deskBay) || deskBay < -1 || deskBay >= bays ||
      (deskBay >= 0 && (dh-t <= t || dh >= H-t))) {
    throw new RangeError('家具几何参数无效，无法生成板件');
  }
  if (hasDeskHeight) {
    for (let i = 0; i < bays; i++) {
      const start = i === deskBay || modules?.[i]?.type === 'desk' ? dh : t;
      if ((H-t-start)/(shelfCount(i)+1) <= t+1) {
        throw new RangeError('家具几何参数无效，无法生成板件');
      }
    }
  }

  const parts = [];
  function add(id, name, x, y, z, w, h, d) {
    const part = { id, name, x, y, z, w, h, d, material };
    parts.push(part);
    return part;
  }
  for (let i = 0; i <= bays; i++) {
    const x = -W/2 + t/2 + i*(clear+t);
    add('upright-'+i, i===0 || i===bays ? '侧板' : '竖隔板', x, H/2, 0, t, H, D);
  }

  for (let i = 0; i < bays; i++) {
    const x = -W/2 + t + clear/2 + i*(clear+t);
    const z = backPanel ? 3 : 0;
    const panel = (id, name, y) => add(id+'-'+i, name, x,y,z,clear,t,innerDepth);
    panel('bottom', '底板', t/2);
    panel('top', '顶板', H-t/2);

    const isDesk = i === deskBay || modules?.[i]?.type === 'desk';
    if (isDesk) panel('worktop', '桌板', dh-t/2);
    const shelfStart = isDesk ? dh : t;
    const nShelves = shelfCount(i);
    // 抽屉分区内不布层板，让「上柜 + 开放格 + 下抽屉」的分段形状真实成立
    const modI = modules?.[i];
    const drawerZones = modI
      ? (modI.stack ?? [modI]).filter(s => s.type === 'drawer')
        .map(s => s.zone ?? modI.zone ?? [t/H, (H-t)/H])
      : [];
    for (let j = 1; j <= nShelves; j++) {
      const center = shelfStart + (H-t-shelfStart)*j/(nShelves+1);
      if (drawerZones.some(([lo, hi]) => center/H > lo - 0.012 && center/H < hi + 0.012)) continue;
      panel('shelf-'+j, '层板', center);
    }
    if (backPanel) add('back-'+i, '背板', x,H/2,-D/2+3,clear,H-2*t,6);
  }

  // 模块附加板件：柜门、抽屉盒、挂衣杆、电视背板，均位于柜体外侧或空腔内，零体积重叠。
  if (modules) {
    for (let i = 0; i < bays; i++) {
      const mod = modules[i];
      const left = -W/2 + t + i*(clear+t), right = left + clear, cx = left + clear/2;
      const frontZ = D/2, backZ = backPanel ? -D/2 + 6 : -D/2;
      const horizontalY = parts.filter(p =>
        (p.name === '底板' || p.name === '顶板' || p.name === '层板' || p.name === '桌板') &&
        p.x - p.w/2 >= left - 0.01 && p.x + p.w/2 <= right + 0.01)
        .map(p => [p.y - p.h/2, p.y + p.h/2]).sort((a,b) => a[0] - b[0]);
      const gaps = [];
      let cursor = t;
      for (const [lo,hi] of horizontalY) {
        if (lo > cursor) gaps.push([cursor, lo]);
        cursor = Math.max(cursor, hi);
      }
      if (H - t > cursor) gaps.push([cursor, H - t]);
      const widestGap = gaps.sort((a,b) => (b[1]-b[0]) - (a[1]-a[0]))[0] ?? [t, H-t];
      // 一个开间可由多个竖直分段模块叠加（上柜 / 开放格 / 下柜抽屉），形成真实形态差异
      const segments = Array.isArray(mod.stack) && mod.stack.length ? mod.stack : [mod];
      let drawerSeq = 0, doorSeq = 0;

      // 真实柜门按高度分段（单扇不超过约 1250mm）并保留 2.5mm 门缝，
      // 铰链侧由开间位置与对开关系确定，避免门板跨格重叠或随机换向。
      const addDoors = (prefix, yBottom, yTop, style) => {
        const gap = 2.5;
        const shelfTops = horizontalY.map(([, hi]) => hi)
          .filter(y => y > yBottom + 220 && y < yTop - 220);
        let split = null;
        if (shelfTops.length && yTop - yBottom > 950) {
          split = shelfTops.reduce((best, y) =>
            Math.abs(y - 980) < Math.abs(best - 980) ? y : best, shelfTops[0]);
        } else if (yTop - yBottom > 1250) {
          split = yBottom + (yTop - yBottom) * 0.48;
        }
        const sections = split ? [[yBottom, split], [split, yTop]] : [[yBottom, yTop]];
        const leaves = clear + t > 700 ? 2 : 1;
        const totalW = clear + t - 4;
        const leafW = leaves === 1 ? totalW : (totalW - gap) / 2;
        let seq = 0;
        for (const [s0, s1] of sections) {
          for (let k = 0; k < leaves; k++) {
            const x0 = left - t/2 + 2 + k*(leafW + gap);
            const hingeSide = leaves === 2 ? (k === 0 ? 'left' : 'right')
              : (i === 0 ? 'left' : 'right');
            const door = add(prefix+'-'+i+'-'+(++doorSeq), '柜门',
              x0 + leafW/2, (s0+s1)/2, frontZ + t/2,
              leafW, s1 - s0 - 2*gap, t);
            door.hingeSide = hingeSide;
            door.handleSide = hingeSide === 'left' ? 'right' : 'left';
            door.doorStyle = style;
          }
        }
      };

      for (const seg of segments) {
        const type = seg.type;
        if (type !== 'door' && type !== 'drawer' && type !== 'wardrobe' && type !== 'tv') continue;
        // 模块只覆盖指定高度带，其余高度露出层板/开放格，形成上柜、下柜、中柜等真实形态差异
        const [zLo, zHi] = seg.zone ?? mod.zone ?? [t/H, (H-t)/H];
        const zoneBottom = Math.max(t, zLo * H), zoneTop = Math.min(H - t, zHi * H);
        const doorStyle = seg.doorStyle ?? mod.doorStyle ?? 'frame';

        if (type === 'door') addDoors('door', zoneBottom, zoneTop, doorStyle);
        if (type === 'wardrobe') {
          const [g0,g1] = widestGap;
          if (g1 - g0 >= 60) add('rod-'+i, '挂衣杆', cx, (g0+g1)/2, 0, clear, 25, 25);
          addDoors('wardrobe-door', zoneBottom, zoneTop, doorStyle);
        }
        if (type === 'drawer') {
          const n = Math.max(1, Math.min(4, seg.shelves ?? mod.shelves ?? 2));
          const slotH = (zoneTop - zoneBottom) / n;
          const zFront = frontZ - 2;
          // 真实抽屉不占满柜深，后部预留滑轨与走线空间，同时降低用材
          const boxD = Math.max(120, Math.min(zFront - (backZ + 6), (D - 6) * 0.74));
          const zBack = zFront - boxD;
          for (let k = 0; k < n; k++) {
            const seq = ++drawerSeq;
            const slotBottom = zoneBottom + k*slotH, slotTop = slotBottom + slotH;
            const panelH = slotH - 6, py = (slotBottom + slotTop) / 2;
            const front = add('drawer-front-'+i+'-'+seq, '抽屉面板', cx, py, frontZ + t/2, clear + t - 4, panelH, t);
            front.doorStyle = doorStyle;
            const sideX = [left + 4 + t/2, right - 4 - t/2];
            sideX.forEach((sx, si) => add('drawer-side-'+i+'-'+seq+'-'+si, '抽屉侧板',
              sx, py, (zBack + zFront)/2, t, panelH, boxD));
            const innerW = clear - 8 - 2*t;
            if (innerW > 20 && boxD > 2*t + 20) {
              add('drawer-bottom-'+i+'-'+seq, '抽屉底板', cx, slotBottom + 3 + t/2,
                (zBack + zFront)/2, innerW, t, boxD - 2*t);
              add('drawer-back-'+i+'-'+seq, '抽屉背板', cx, py, zBack + t/2, innerW, panelH, t);
            }
          }
        }
        if (type === 'tv') {
          const [g0,g1] = widestGap;
          const panelH = Math.min(900, g1 - g0 - 20);
          if (panelH >= 200) add('tv-back-'+i, '电视背板', cx, (g0+g1)/2, backZ + t/2, clear, panelH, t);
        }
      }
    }
  }

  const grouped = new Map();
  for (const p of parts) {
    const key = JSON.stringify([p.name,p.w,p.h,p.d,p.material]);
    if (!grouped.has(key)) {
      grouped.set(key, {name:p.name,w:p.w,h:p.h,d:p.d,material:p.material,quantity:0});
    }
    grouped.get(key).quantity++;
  }
  return { parts, bom:[...grouped.values()] };
}

// Handedness-preserving axis conversion to the usual STL z-up convention.
const toSTL = ([x,y,z]) => [x,-z,y];
function vertices(p) {
  const x = p.x-p.w/2, y = p.y-p.h/2, z = p.z-p.d/2;
  return [
    [x,y,z], [x+p.w,y,z], [x+p.w,y+p.h,z], [x,y+p.h,z],
    [x,y,z+p.d], [x+p.w,y,z+p.d], [x+p.w,y+p.h,z+p.d], [x,y+p.h,z+p.d],
  ].map(toSTL);
}
const faces = [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2]];
function normal(a,b,c) {
  const u=b.map((n,i)=>n-a[i]), v=c.map((n,i)=>n-a[i]);
  const cross=[u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
  const length=Math.hypot(...cross);
  return cross.map(n=>n/length);
}
function stlNumber(n) { return String(Number(n.toFixed(6))); }

export function exportSTL(parts) {
  const lines=['solid FurniMind_mm'];
  for (const p of parts) {
    const v=vertices(p);
    for (const [a,b,c,d] of faces) {
      for (const ids of [[a,b,c],[a,c,d]]) {
        const triangle=ids.map(i=>v[i]);
        const n=normal(...triangle);
        lines.push('  facet normal '+n.map(stlNumber).join(' '), '    outer loop');
        triangle.forEach(point=>lines.push('      vertex '+point.map(stlNumber).join(' ')));
        lines.push('    endloop', '  endfacet');
      }
    }
  }
  lines.push('endsolid FurniMind_mm');
  return lines.join('\n')+'\n';
}

const csvField=value=>'"'+String(value).replaceAll('"','""')+'"';
const measure=value=>Number(value.toFixed(3));
export function exportBOM(bom) {
  const rows=[['板件名称','X宽(mm)','Y高(mm)','Z深(mm)','材料','数量','单件展开面积(m²)','总展开面积(m²)']];
  for (const p of bom) {
    const [a,b] = [p.w,p.h,p.d].sort((a,b)=>b-a);
    const area = a*b/1e6;
    rows.push([p.name,measure(p.w),measure(p.h),measure(p.d),p.material,p.quantity,
      area.toFixed(4),(area*p.quantity).toFixed(4)]);
  }
  return '\uFEFF'+rows.map(row=>row.map(csvField).join(',')).join('\r\n')+'\r\n';
}

const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export function exportSVG(parts, req) {
  const {width:W,height:H,depth:D}=req;
  const pageW=1100, pageH=760, s=Math.min(480/H, 570/W, 180/D);
  const frontX=100, frontY=130, sideX=805;
  const frontLeft=frontX, frontRight=frontX+W*s, bottom=frontY+H*s;
  const line=(x1,y1,x2,y2,attrs='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${attrs}/>`;
  const label=(x,y,text,attrs='')=>`<text x="${x}" y="${y}" ${attrs}>${xml(text)}</text>`;
  const rect=(x,y,w,h,p)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${p.name==='背板'?'#dfebf0':p.name==='桌板'?'#94c2a7':'#f5f2eb'}" stroke="#243f4c" stroke-width="1"><title>${xml(p.name)} ${p.w.toFixed(1)} × ${p.h.toFixed(1)} × ${p.d.toFixed(1)} mm</title></rect>`;
  const dimension=(x1,y1,x2,y2,tx,ty,v)=>line(x1,y1,x2,y2,'stroke="#315e68" marker-start="url(#arrow)" marker-end="url(#arrow)"')+label(tx,ty,v,'text-anchor="middle" font-size="14" fill="#315e68"');
  // Render backing behind front-facing boards; hide internal lines in the side view.
  const sorted=[...parts].sort((a,b)=>a.z-b.z);
  let drawings='';
  for (const p of sorted) drawings+=rect(frontX+(p.x-p.w/2+W/2)*s,frontY+(H-p.y-p.h/2)*s,p.w*s,p.h*s,p);
  const sideParts=parts.filter(p=>p.id.startsWith('upright-') && p.x>0);
  for (const p of sideParts.slice(-1)) drawings+=rect(sideX+(p.z-p.d/2+D/2)*s,frontY+(H-p.y-p.h/2)*s,p.d*s,p.h*s,p);
  const guide='stroke="#9bacae" stroke-dasharray="3 4"';
  drawings+=line(frontLeft,frontY,frontLeft,frontY-36,guide)+line(frontRight,frontY,frontRight,frontY-36,guide);
  drawings+=dimension(frontLeft,frontY-30,frontRight,frontY-30,(frontLeft+frontRight)/2,frontY-38,W+' mm');
  drawings+=line(frontLeft,frontY,frontLeft-40,frontY,guide)+line(frontLeft,bottom,frontLeft-40,bottom,guide);
  drawings+=dimension(frontLeft-36,frontY,frontLeft-36,bottom,frontLeft-46,(frontY+bottom)/2,H+' mm');
  drawings+=line(sideX,frontY,sideX,frontY-36,guide)+line(sideX+D*s,frontY,sideX+D*s,frontY-36,guide);
  drawings+=dimension(sideX,frontY-30,sideX+D*s,frontY-30,sideX+D*s/2,frontY-38,D+' mm');
  const desktop=parts.find(p=>p.name==='桌板');
  if(desktop){
    const x=frontX+(desktop.x+W/2)*s, y=frontY+(H-desktop.y-desktop.h/2)*s;
    const deskTop=Number((desktop.y+desktop.h/2).toFixed(1));
    drawings+=line(x,y,x,bottom,'stroke="#527e69" stroke-dasharray="3 3"')+label(x+6,y+20,deskTop+' mm','fill="#527e69" font-size="12"');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}" height="${pageH}" viewBox="0 0 ${pageW} ${pageH}"><title>FurniMind 家具正视与侧视尺寸图</title><defs><marker id="arrow" markerWidth="5" markerHeight="5" refX="2.5" refY="2.5" orient="auto-start-reverse"><path d="M0,0 L5,2.5 L0,5" fill="#315e68"/></marker></defs><rect width="100%" height="100%" fill="white"/><g font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif" fill="#243f4c">${label(50,40,'FurniMind | 家具尺寸图','font-size="23" font-weight="bold"')}${label(50,66,'单位 mm · 组合板件 · 概念设计图','font-size="13"')}${drawings}${label((frontLeft+frontRight)/2,bottom+35,'正视图','text-anchor="middle" font-size="16"')}${label(sideX+D*s/2,bottom+35,'右视图','text-anchor="middle" font-size="16"')}${label(50,700,'板件总数：'+parts.length+'  ·  比例 '+s.toFixed(3)+' px/mm','font-size="14"')}${label(50,725,'供方案比较与建模复核；加工前需确认连接、封边、公差与结构安全。','font-size="12"')}</g></svg>`;
}
