import assert from 'node:assert/strict';
import {buildGeometry,exportSTL,exportBOM,exportSVG} from '../src/geometry.js';
let cases=0;
const req={width:1800,height:2400,depth:500,budget:1500};
for (let bays=1;bays<=5;bays++) {
  for (const backPanel of [false,true]) {
    for (const deskBay of [-1,0,bays-1]) {
      const design={bays,deskBay,shelves:Array(bays).fill(3),thickness:18,material:'plywood',backPanel};
      const {parts,bom}=buildGeometry(req,design);
      const expected=bays+1+2*bays+3*bays+(deskBay>=0?1:0)+(backPanel?bays:0);
      assert.equal(parts.length,expected);
      assert.equal(bom.reduce((acc,p)=>acc+p.quantity,0),expected);
      assert.equal(new Set(parts.map(p=>p.id)).size,expected);
      const eps=1e-6;
      for (const p of parts) {
        assert.ok(p.w>0 && p.h>0 && p.d>0);
        assert.ok(Math.abs(p.x)+p.w/2<=req.width/2+eps);
        assert.ok(p.y-p.h/2>=-eps && p.y+p.h/2<=req.height+eps);
        assert.ok(Math.abs(p.z)+p.d/2<=req.depth/2+eps);
      }
      for(let a=0;a<parts.length;a++)for(let b=a+1;b<parts.length;b++){
        const p=parts[a],q=parts[b];
        const overlaps=['x','y','z'].every((axis,i)=>Math.abs(p[axis]-q[axis])<(p[['w','h','d'][i]]+q[['w','h','d'][i]])/2-eps);
        assert.equal(overlaps,false,'volume overlap '+p.id+' '+q.id);
      }
      if(deskBay>=0) {
        const desk=parts.find(p=>p.name==='桌板');
        assert.equal(desk.y+desk.h/2,740);
      }
      const stl=exportSTL(parts);
      assert.equal((stl.match(/facet normal/g)||[]).length,12*expected);
      assert.ok(stl.startsWith('solid FurniMind_mm'));
      assert.ok(!/NaN|Infinity/.test(stl));
      const coordinates=[...stl.matchAll(/vertex (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)/g)].map(m=>m.slice(1).map(Number));
      assert.equal(Math.max(...coordinates.map(p=>p[2])),req.height);
      assert.equal(Math.min(...coordinates.map(p=>p[2])),0);
      assert.ok(exportBOM(bom).includes('总展开面积'));
      const svg=exportSVG(parts,req);
      assert.ok(svg.includes('1800 mm')&&svg.includes('2400 mm')&&svg.includes('500 mm'));
      assert.ok(svg.startsWith('<svg')&&svg.endsWith('</svg>'));
      cases++;
    }
  }
}
assert.throws(()=>buildGeometry({...req,width:10},{bays:3,deskBay:-1,shelves:[1,1,1],thickness:18,material:'MDF',backPanel:true}),RangeError);
console.log('Geometry tests passed: '+cases+' complete panel/export combinations, one invalid case. BOM quantities, unique IDs, envelope, non-overlap, STL facet count/z-up extents and SVG dimensions verified.');
