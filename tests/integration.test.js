import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIntent,optimize,evaluate} from '../src/optimizer.js';
import {buildGeometry,exportSTL,exportBOM,exportSVG} from '../src/geometry.js';
const req=parseIntent('');
test('default feasible search, deterministic and cross-module area agreement',()=>{
  const run=optimize(req);
  assert.deepEqual(run,optimize(req));
  assert.equal(run.history.length,25);
  assert.ok(run.solutions.length>=3);
  assert.ok(run.solutions[0].score>=run.baseline.score);
  for(const solution of run.solutions){
    assert.ok(solution.feasible && solution.metrics.cost<=req.budget);
    assert.deepEqual(evaluate(req,solution.design),solution.metrics);
    const {parts,bom}=buildGeometry(req,solution.design);
    const area=parts.reduce((sum,p)=>{const lengths=[p.w,p.h,p.d].sort((a,b)=>b-a);return sum+lengths[0]*lengths[1]/1e6;},0);
    assert.ok(Math.abs(area-solution.metrics.materialArea)<.0011);
    assert.equal((exportSTL(parts).match(/facet normal/g)||[]).length,parts.length*12);
    assert.ok(exportBOM(bom).includes('板件名称'));
    assert.ok(exportSVG(parts,req).includes('1800 mm'));
  }
});
test('tight and infeasible budgets',()=>{
  assert.ok(optimize({...req,budget:1000}).solutions[0].feasible);
  const impossible=optimize({...req,budget:300});
  assert.ok(impossible.solutions.every(x=>!x.feasible && x.metrics.violations.length));
});
test('input parsing and invalid limits',()=>{
  const parsed=parseIntent('宽1.8米 高2.4米 深50厘米 预算1千元 不需要书桌 省钱');
  assert.equal(parsed.width,1800);assert.equal(parsed.height,2400);assert.equal(parsed.depth,500);assert.equal(parsed.budget,1000);assert.equal(parsed.needs.desk,false);
  assert.ok(parsed.weights.cost>parsed.weights.storage);
  assert.throws(()=>optimize({...req,width:100}),RangeError);
  assert.throws(()=>optimize({...req,weights:{foo:1,bar:1,baz:1}}),RangeError);
});
