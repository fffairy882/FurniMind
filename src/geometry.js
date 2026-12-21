/**
 * Furniture geometry uses millimeters, y up and z toward the user.
 * Each panel is an axis-aligned box with its own center and dimensions.
 */
export function buildGeometry(req, design) {
  const { width: W, height: H, depth: D } = req;
  const { bays, deskBay, shelves, thickness: t, material, backPanel } = design;
  const clear = (W - (bays + 1) * t) / bays;
  const innerDepth = D - (backPanel ? 6 : 0);
  if (![W,H,D,t,clear,innerDepth].every(Number.isFinite) ||
      clear <= 0 || H <= 2*t || innerDepth <= 0 || t <= 0 ||
      !Number.isInteger(bays) || bays < 1 ||
      !Array.isArray(shelves) || shelves.length !== bays ||
      !shelves.every(n => Number.isInteger(n) && n >= 0) ||
      !Number.isInteger(deskBay) || deskBay < -1 || deskBay >= bays ||
      (deskBay >= 0 && (740-t <= t || 740 >= H-t))) {
    throw new RangeError('家具几何参数无效，无法生成板件');
  }

  const parts = [];
  function add(id, name, x, y, z, w, h, d) {
    parts.push({ id, name, x, y, z, w, h, d, material });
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

    const isDesk = i === deskBay;
    if (isDesk) panel('worktop', '桌板', 740-t/2);
    const shelfStart = isDesk ? 740 : t;
    for (let j = 1; j <= shelves[i]; j++) {
      const center = shelfStart + (H-t-shelfStart)*j/(shelves[i]+1);
      panel('shelf-'+j, '层板', center);
    }
    if (backPanel) add('back-'+i, '背板', x,H/2,-D/2+3,clear,H-2*t,6);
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
    drawings+=line(x,y,x,bottom,'stroke="#527e69" stroke-dasharray="3 3"')+label(x+6,y+20,'740 mm','fill="#527e69" font-size="12"');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pageW}" height="${pageH}" viewBox="0 0 ${pageW} ${pageH}"><title>FurniMind 家具正视与侧视尺寸图</title><defs><marker id="arrow" markerWidth="5" markerHeight="5" refX="2.5" refY="2.5" orient="auto-start-reverse"><path d="M0,0 L5,2.5 L0,5" fill="#315e68"/></marker></defs><rect width="100%" height="100%" fill="white"/><g font-family="Microsoft YaHei, Noto Sans CJK SC, sans-serif" fill="#243f4c">${label(50,40,'FurniMind | 家具尺寸图','font-size="23" font-weight="bold"')}${label(50,66,'单位 mm · 组合板件 · 概念设计图','font-size="13"')}${drawings}${label((frontLeft+frontRight)/2,bottom+35,'正视图','text-anchor="middle" font-size="16"')}${label(sideX+D*s/2,bottom+35,'右视图','text-anchor="middle" font-size="16"')}${label(50,700,'板件总数：'+parts.length+'  ·  比例 '+s.toFixed(3)+' px/mm','font-size="14"')}${label(50,725,'供方案比较与建模复核；加工前需确认连接、封边、公差与结构安全。','font-size="12"')}</g></svg>`;
}
