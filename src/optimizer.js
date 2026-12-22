const MATERIALS = {
  MDF: { price: 80, span: 740, strength: 0.8 },
  plywood: { price: 115, span: 900, strength: 1 },
  bamboo: { price: 150, span: 1000, strength: 1.12 }
};
const DEFAULTS = {
  width: 1800, height: 2400, depth: 500, budget: 1500,
  weights: { storage: 0.4, cost: 0.3, stability: 0.3 },
  needs: { desk: true, storage: true, display: true }, seed: 42
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, places=2) => Number(value.toFixed(places));
const total = array => array.reduce((sum, value) => sum + value, 0);

export function parseIntent(text = '', defaults = {}) {
  const req = { ...DEFAULTS, ...defaults,
    weights: {...DEFAULTS.weights, ...defaults.weights},
    needs: {...DEFAULTS.needs, ...defaults.needs} };
  const input = String(text);
  const size = input.match(/(\d+(?:\.\d+)?)\s*(mm|cm|米|厘米|毫米|m)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|米|厘米|毫米|m)?(?:\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|米|厘米|毫米|m)?)?/);
  const mm = (value, unit) => Number(value) * (['m','米'].includes(unit) ? 1000 : ['cm','厘米'].includes(unit) ? 10 : unit ? 1 : Number(value)<10 ? 1000 : 1);
  if (size) {
    req.width = mm(size[1],size[2] || size[4] || size[6]);
    req.height = mm(size[3],size[4] || size[2] || size[6]);
    if (size[5]) req.depth = mm(size[5],size[6] || size[4] || size[2]);
  }
  for (const [key, terms] of Object.entries({ width:'宽度?|width',height:'高度?|height',depth:'深度?|depth' })) {
    const match = input.match(new RegExp('(?:'+terms+')\\s*(?:约|为|:|：|=)?\\s*(\\d+(?:\\.\\d+)?)\\s*(毫米|厘米|米|mm|cm|m)?','i'));
    if (match) req[key] = mm(match[1],match[2]);
  }
  const budget = input.match(/(?:预算|budget)\s*(?:约|为|不超过|控制在|:|：|=)?\s*[¥￥]?\s*(\d+(?:\.\d+)?)\s*(千|万)?/i);
  if (budget) req.budget = Number(budget[1]) * (budget[2]==='千'?1000:budget[2]==='万'?10000:1);
  for (const [key, words] of Object.entries({ desk:'书桌|工作台|办公|学习|桌面|desk',storage:'收纳|储物|书架|存放|storage',display:'展示|陈列|display' })) {
    if (new RegExp(words,'i').test(input)) req.needs[key] = true;
    if (new RegExp('(?:不需要|不考虑|不要|无需|取消|without\\s+)(?:设置)?(?:'+words+')','i').test(input)) req.needs[key] = false;
  }
  if (/省钱|低成本|成本优先|性价比|cost.first/i.test(input)) req.weights = {storage:.2,cost:.6,stability:.2};
  if (/大容量|收纳优先|容量优先|storage.first/i.test(input)) req.weights = {storage:.65,cost:.15,stability:.2};
  if (/稳固|稳定优先|安全优先|stability.first/i.test(input)) req.weights = {storage:.2,cost:.15,stability:.65};
  return req;
}

function validate(req) {
  for (const [key,min,max] of [['width',900,3000],['height',1200,2600],['depth',300,800],['budget',300,15000]]) {
    if (!Number.isFinite(req[key]) || req[key] < min || req[key] > max)
      throw new RangeError(key + ' 必须介于 '+min+' 和 '+max+' 之间');
  }
  const weights = ['storage','cost','stability'].map(key=>req.weights?.[key]);
  if (weights.length !== 3 || weights.some(v=>!Number.isFinite(v)||v<0) || !total(weights))
    throw new RangeError('目标权重必须非负且总和大于零');
  if (!req.needs || ['desk','storage','display'].some(key=>typeof req.needs[key] !== 'boolean'))
    throw new RangeError('功能需求必须为布尔值');
}

export function evaluate(req, design) {
  const {width:W,height:H,depth:D,budget,needs}=req;
  const {bays:b,deskBay,shelves,thickness:t,material,backPanel}=design;
  const mat=MATERIALS[material];
  if (!mat || !Number.isInteger(b) || b<1 || b>5 || shelves.length!==b || ![15,18,21].includes(t) ||
     !Number.isInteger(deskBay) || deskBay < -1 || deskBay>=b || shelves.some(s=>!Number.isInteger(s)||s<0||s>6)) {
    throw new RangeError('设计基因超出约定范围');
  }
  const clear=(W-(b+1)*t)/b, panelDepth=D-(backPanel?6:0);
  const areaUprights=(b+1)*H*D/1e6;
  const horizontalCount=2*b+total(shelves)+(deskBay>=0?1:0);
  const horizontalArea=horizontalCount*clear*panelDepth/1e6;
  const backArea=backPanel?b*clear*(H-2*t)/1e6:0;
  const cost=(areaUprights+horizontalArea)*mat.price*t/18 + backArea*mat.price*.45+
    (horizontalCount*5 + (b+1)*4 + (deskBay>=0?28:0));
  const violations=[];
  if (clear<260) violations.push('单格净宽不足260mm');
  if (clear>mat.span*t/18) violations.push('板材教学跨度阈值超限');
  if (needs.desk && deskBay<0) violations.push('缺少桌面');
  if (deskBay>=0 && (clear<600 || panelDepth<400)) violations.push('桌面净宽或进深不足');
  if (needs.storage && total(shelves)<2) violations.push('收纳层板不足2块');
  if (needs.display && total(shelves)<1) violations.push('缺少可展示层板');
  for (let i=0;i<b;i++) {
    const usableH=i===deskBay?H-t-740:H-2*t;
    if (usableH/(shelves[i]+1)-t<220) violations.push('第'+(i+1)+'格层间净高不足220mm');
  }
  if (cost>budget) violations.push('估算成本超预算 '+round(cost-budget)+' 元');
  const usableShelfArea=(total(shelves)+b)*Math.max(clear,0)*panelDepth/1e6;
  const referenceArea=W*D/1e6*4.5;
  const storage=100*clamp(usableShelfArea/referenceArea,0,1);
  const spanMargin=clamp(1-clear/(mat.span*t/18),0,1);
  const proportions=clamp(D/H/.26,0,1);
  const stability=clamp(20+30*proportions+12*spanMargin+15*(backPanel?1:0)+12*(t/21)+8*mat.strength,0,100);
  return {cost:round(cost),storage:round(storage),stability:round(stability),materialArea:round(areaUprights+horizontalArea+backArea,3),violations};
}

function randomGenerator(seed) {
  let state=(Number.isFinite(Number(seed)) ? Number(seed) : 42) >>> 0;
  return () => {state=(Math.imul(state,1664525)+1013904223)>>>0; return state/4294967296;};
}
function copy(design) {return {...design,shelves:[...design.shelves]};}
const signature = design=>JSON.stringify(design);
function dominates(a,b) {
  if (a.feasible!==b.feasible) return a.feasible;
  if (!a.feasible && a.penalty!==b.penalty) return a.penalty<b.penalty;
  const am=a.metrics,bm=b.metrics;
  return am.cost<=bm.cost && am.storage>=bm.storage && am.stability>=bm.stability &&
    (am.cost<bm.cost || am.storage>bm.storage || am.stability>bm.stability);
}
function assignRanks(population) {
  const dominated=population.map(()=>[]);
  const counts=population.map(()=>0);
  let front=[];
  for (let i=0;i<population.length;i++) for(let j=i+1;j<population.length;j++){
    if(dominates(population[i],population[j])) {dominated[i].push(j);counts[j]++;}
    else if(dominates(population[j],population[i])) {dominated[j].push(i);counts[i]++;}
  }
  counts.forEach((n,i)=>{if(!n)front.push(i);});
  const fronts=[];
  while(front.length) {
    const next=[];
    const members=front.map(i=>population[i]);
    members.forEach(m=>{m.rank=fronts.length;m.crowding=0;});
    for(const key of ['cost','storage','stability']) {
      const ordered=[...members].sort((a,b)=>a.metrics[key]-b.metrics[key]);
      const range=ordered.at(-1).metrics[key]-ordered[0].metrics[key];
      if (range===0) continue;
      ordered[0].crowding=Infinity;ordered.at(-1).crowding=Infinity;
      for(let i=1;i<ordered.length-1;i++) ordered[i].crowding+=(ordered[i+1].metrics[key]-ordered[i-1].metrics[key])/range;
    }
    front.forEach(i=>dominated[i].forEach(j=>{if(--counts[j]===0)next.push(j);}));
    fronts.push(members);front=next;
  }
  return fronts;
}
function compare(a,b){return a.rank-b.rank || b.crowding-a.crowding || b.score-a.score;}

export function optimize(req, options={}) {
  validate(req);
  const random=randomGenerator(req.seed);
  const int=(min,max)=>min+Math.floor(random()*(max-min+1));
  const choose=values=>values[int(0,values.length-1)];
  for (const key of ['populationSize','generations','solutionCount']) {
    if(options[key]!==undefined && (!Number.isFinite(options[key]) || options[key]<1)) throw new RangeError(key+' 必须是正数');
  }
  const populationSize=clamp(Math.round(options.populationSize??48),12,100);
  const generations=clamp(Math.round(options.generations??24),1,100);
  const maxBays=clamp(Math.floor(req.width/280),1,5);
  const materials=Object.keys(MATERIALS);
  const logs=[{agent:'需求分析 Agent',message:'结构化约束：'+req.width+'×'+req.height+'×'+req.depth+' mm；预算 ¥'+req.budget+'。'}];
  function newDesign() {
    const bays=int(1,maxBays);
    return {bays,deskBay:req.needs.desk?int(0,bays-1): -1,shelves:Array.from({length:bays},()=>int(0,5)),
      thickness:choose([15,18,21]),material:choose(materials),backPanel:random()<.5};
  }
  function makeCandidate(design) {
    const metrics=evaluate(req,design);
    const w=req.weights, denominator=w.storage+w.cost+w.stability;
    const costScore=100*clamp(1-metrics.cost/req.budget,0,1);
    const raw=(w.storage*metrics.storage+w.cost*costScore+w.stability*metrics.stability)/denominator;
    const score=round(metrics.violations.length?Math.max(0,raw-15*metrics.violations.length):raw);
    const penalty=metrics.violations.length+Math.max(0,metrics.cost-req.budget)/req.budget;
    return {design,metrics,score,feasible:metrics.violations.length===0,penalty};
  }
  const baseBays=clamp(Math.round(req.width/740),1,maxBays);
  const baselineSpan=(req.width-(baseBays+1)*18)/baseBays;
  const baselineMaterial=materials.find(name=>MATERIALS[name].span>=baselineSpan)??'bamboo';
  const baseline=makeCandidate({bays:baseBays,deskBay:req.needs.desk?0:-1,shelves:Array(baseBays).fill(2),thickness:18,material:baselineMaterial,backPanel:false});
  let population=[baseline,...Array.from({length:populationSize-1},()=>makeCandidate(newDesign()))];
  logs.push({agent:'方案生成 Agent',message:'建立 '+populationSize+' 个候选基因，采用板材、分格、层板、桌位与背板组合。'});
  function mate(a,b) {
    const child=copy(choose([a,b]));
    if (a.bays===b.bays) child.shelves=child.shelves.map((_,i)=>choose([a.shelves[i],b.shelves[i]]));
    if(random()<.5)child.material=choose([a.material,b.material]);
    if(random()<.5)child.thickness=choose([a.thickness,b.thickness]);
    if(random()<.5)child.backPanel=choose([a.backPanel,b.backPanel]);
    if(random()<.15) {child.bays=clamp(child.bays+choose([-1,1]),1,maxBays);child.shelves=Array.from({length:child.bays},(_,i)=>child.shelves[i]??int(0,3));}
    if(random()<.45){const i=int(0,child.bays-1);child.shelves[i]=clamp(child.shelves[i]+choose([-1,1]),0,6);}
    if(random()<.2)child.material=choose(materials);
    if(random()<.2)child.thickness=choose([15,18,21]);
    if(random()<.2)child.backPanel=!child.backPanel;
    child.deskBay=req.needs.desk?(random()<.3?int(0,child.bays-1):clamp(child.deskBay,0,child.bays-1)):-1;
    return child;
  }
  const history=[];
  for(let generation=0;generation<=generations;generation++) {
    assignRanks(population);
    const feasible=population.filter(c=>c.feasible);
    const pool=feasible.length?feasible:population;
    history.push({generation,best:Math.max(...pool.map(c=>c.score)),mean:round(total(pool.map(c=>c.score))/pool.length)});
    if(generation===generations)break;
    function tournament(){const a=choose(population),b=choose(population);return compare(a,b)<=0?a:b;}
    const offspring=Array.from({length:populationSize},()=>makeCandidate(mate(tournament().design,tournament().design)));
    const unique=new Map();
    for(const member of [...population,...offspring])unique.set(signature(member.design),member);
    let combined=[...unique.values()];
    while(combined.length<populationSize) combined.push(makeCandidate(newDesign()));
    const fronts=assignRanks(combined);
    population=fronts.flatMap(front=>front.sort(compare)).slice(0,populationSize);
  }
  const fronts=assignRanks(population);
  const feasible=population.filter(c=>c.feasible);
  const ordered=(feasible.length?feasible:population).sort((a,b)=>a.rank-b.rank||b.score-a.score);
  const uniqueObjectives=new Set();
  const solutions=[];
  for(const item of ordered) {
    const key=[item.metrics.cost,item.metrics.storage,item.metrics.stability].join('/');
    if(uniqueObjectives.has(key))continue;
    uniqueObjectives.add(key);solutions.push(item);
    if(solutions.length>=Math.max(3,options.solutionCount??6))break;
  }
  logs.push({agent:'设计评估 Agent',message:'最终 '+feasible.length+'/'+populationSize+' 可行；首层非支配解 '+fronts[0].length+' 个。'});
  logs.push({agent:'优化决策 Agent',message:feasible.length?'完成 '+generations+' 代进化；按 Pareto 等级与加权得分输出 '+solutions.length+' 个方案。':'约束下未找到可行方案；输出综合违规惩罚较低的候选并提示冲突。'});
  return {solutions,history,logs,baseline};
}

// V3 增量导出（不改变 1.0 的 parseIntent / evaluate / optimize 行为）
export { MATERIALS };
export const MODULE_TYPES = Object.freeze(['open', 'desk', 'door', 'drawer', 'wardrobe', 'tv']);

