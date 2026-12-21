import { parseIntent, optimize } from './optimizer.js';
import { buildGeometry, exportSTL, exportBOM, exportSVG } from './geometry.js';

const el = id => document.getElementById(id);
const number = v => Number(v).toLocaleString('zh-CN',{maximumFractionDigits:2});
const materials = { MDF:'中密度纤维板', plywood:'多层板', bamboo:'竹集成板' };
const material = key => materials[key] ?? key;
let request, outcome, selection = 0, model;
let yaw = -0.48, pitch = 0.20, zoom = 1;
let dragging, pointerX, pointerY;
const defaults = {width:1800,height:2400,depth:500,budget:1500,weights:{storage:40,cost:30,stability:30},needs:{desk:true,storage:true,display:true},seed:42};

function readRequest() {
  const req = {weights:{},needs:{}};
  for (const key of ['width','height','depth','budget','seed']) req[key] = Number(el(key).value);
  for (const key of ['storage','cost','stability']) req.weights[key] = Number(el(key+'Weight').value);
  for (const key of ['desk','storage','display']) req.needs[key] = el(key).checked;
  if (!Object.values(req.weights).some(v => v > 0)) throw new Error('至少设置一项大于零的评价权重。');
  for (const id of ['width','height','depth','budget','seed']) {
    if (!el(id).value || !el(id).checkValidity()) throw new Error('空间尺寸、预算或种子超出允许范围，请检查输入。');
  }
  return req;
}
function showRequest(req) {
  for (const key of ['width','height','depth','budget','seed']) el(key).value=req[key];
  const weightKeys=['storage','cost','stability'];
  const total=weightKeys.reduce((sum,key)=>sum+Number(req.weights[key]),0);
  for (const key of weightKeys) {
    const weight=total>0?Math.round(Number(req.weights[key])*100/total):0;
    el(key+'Weight').value=weight;
    el(key+'Out').value=weight;
  }
  for (const key of ['desk','storage','display']) el(key).checked=req.needs[key];
}
function showNotice(msg,error=false) {
  el('notice').textContent=msg;
  el('notice').classList.toggle('error',error);
}
function tag(parent,name,text,cls) {
  const node=document.createElement(name);
  if(text!==undefined) node.textContent=text;
  if(cls) node.className=cls;
  parent.append(node);
  return node;
}
function runOptimization() {
  try {
    const nextRequest=readRequest();
    el('run').disabled=true;
    showNotice('智能体正在计算候选方案…');
    setTimeout(()=>{
      try {
        const next=optimize(nextRequest);
        if(!next.solutions?.length) throw new Error('未生成候选方案，请检查参数。');
        request=nextRequest;
        outcome=next;
        selection=0;
        yaw=-0.48; pitch=0.20; zoom=1;
        renderResults();
        showNotice(outcome.solutions.some(s=>s.feasible)?'计算完成，可查看、比较并导出方案。':'当前约束下未找到可行解，已展示近似候选；请调整约束。',!outcome.solutions.some(s=>s.feasible));
      } catch(error) { showNotice(error.message,true); }
      finally { el('run').disabled=false; }
    },20);
  } catch(error) { showNotice(error.message,true); }
}
function renderResults() {
  el('candidateCount').textContent=outcome.solutions.length+' 个方案';
  el('generationCount').textContent=outcome.history.length+' 次记录';
  const log=el('logs');
  log.replaceChildren();
  outcome.logs.forEach(item=>{
    const row=tag(log,'div',undefined,'log');
    tag(row,'b',item.agent);
    tag(row,'div',item.message);
  });
  const baseline=outcome.baseline;
  const improvement=outcome.solutions[0].score-(baseline?.score??0);
  el('improvement').textContent=baseline?'对比初始方案 '+(improvement>=0?'+':'')+improvement.toFixed(1)+' 分':'—';
  renderSelection();
  drawChart();
}
function renderSelection() {
  const list=el('candidates');
  list.replaceChildren();
  outcome.solutions.forEach((sol,index)=>{
    const node=tag(list,'button',undefined,'candidate'+(index===selection?' selected':''));
    node.type='button';node.setAttribute('aria-pressed',index===selection);
    const info=tag(node,'div');
    tag(info,'div','方案 '+String(index+1).padStart(2,'0')+(index===0&&sol.feasible?' · 推荐':''),'candidate-title');
    tag(info,'small',sol.design.bays+' 组模块 · '+material(sol.design.material)+' · '+(sol.feasible?'满足约束':'约束冲突'));
    const score=tag(node,'div',number(sol.score),'candidate-score');
    tag(score,'small','综合得分');
    node.addEventListener('click',()=>{selection=index;renderSelection();});
  });
  const sol=outcome.solutions[selection];
  model=buildGeometry(request,sol.design);
  el('modelTag').textContent='方案 '+String(selection+1).padStart(2,'0')+' · '+material(sol.design.material);
  el('dimensionsSummary').textContent='尺寸 '+request.width+' × '+request.height+' × '+request.depth+' mm';
  el('partSummary').textContent=model.parts.length+' 个部件';
  const details=el('metricDetail');details.replaceChildren();
  const metrics=tag(details,'div',undefined,'metrics');
  for(const [label,value] of [['材料估算','¥'+number(sol.metrics.cost)],['空间利用评分',number(sol.metrics.storage)+'/100'],['结构合理性',number(sol.metrics.stability)+'/100'],['材料面积',number(sol.metrics.materialArea)+' m²']]){
    const box=tag(metrics,'div',undefined,'metric');tag(box,'div',label);tag(box,'b',value);
  }
  const status=tag(details,'div',sol.feasible?'✓ 当前方案通过约束校验':(sol.metrics.violations??[]).join('；'),'violations');
  if(sol.feasible)status.classList.add('passed');
  const body=el('parts');body.replaceChildren();
  model.bom.forEach(part=>{
    const row=tag(body,'tr');
    for(const value of [part.name, [part.w,part.h,part.d].map(number).join(' × '),material(part.material),number(part.quantity)])tag(row,'td',value);
  });
  drawModel();
  for(const id of ['stl','bom','drawing','downloadProject'])el(id).disabled=false;
}
function fitCanvas(canvas){
  const rect=canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return null;
  const ratio=Math.min(window.devicePixelRatio||1,2);
  canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
  const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);
  return {ctx,w:rect.width,h:rect.height};
}
function drawModel(){
  const surface=fitCanvas(el('model')); if(!surface)return;
  const {ctx,w,h}=surface;
  ctx.clearRect(0,0,w,h);
  if(!model){ctx.fillStyle='#748376';ctx.textAlign='center';ctx.fillText('正在生成模型…',w/2,h/2);return;}
  const scale=Math.min((w-84)/(request.width+request.depth*.48),(h-50)/(request.height+request.depth*.3))*zoom;
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  function project([x,y,z]){
    const rx=x*cy+z*sy;
    const rz=-x*sy+z*cy;
    const ry=(y-request.height/2)*cp-rz*sp;
    const depth=(y-request.height/2)*sp+rz*cp;
    return [w*.49+rx*scale,h*.49-ry*scale,depth];
  }
  ctx.strokeStyle='#d2d8c8';ctx.lineWidth=.65;
  const grid=500;
  const plane=Math.max(request.width/2,request.depth)+grid;
  for(let x=-plane;x<=plane;x+=grid){
    const a=project([x,-12,-plane]),b=project([x,-12,plane]);ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
  }
  for(let z=-plane;z<=plane;z+=grid){
    const a=project([-plane,-12,z]),b=project([plane,-12,z]);ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
  }
  const faces=[];
  const indices=[[0,1,2,3],[4,7,6,5],[0,4,5,1],[1,5,6,2],[2,6,7,3],[3,7,4,0]];
  const palette={MDF:['#d7b88b','#ac895f','#ad8a66','#c29a71','#e9d0aa','#b58c65'],plywood:['#d2b894','#a78561','#c7a37a','#b9926b','#e8d6af','#b69772'],bamboo:['#d6bc80','#ad8d4d','#c7a36b','#b89c61','#e8d39a','#ba9d60']};
  for(const part of model.parts){
    const [x,y,z]=[part.x,part.y,part.z],a=part.w/2,b=part.h/2,c=part.d/2;
    const points=[[x-a,y-b,z-c],[x+a,y-b,z-c],[x+a,y+b,z-c],[x-a,y+b,z-c],[x-a,y-b,z+c],[x+a,y-b,z+c],[x+a,y+b,z+c],[x-a,y+b,z+c]].map(project);
    indices.forEach((ids,i)=>{
      const pts=ids.map(j=>points[j]);
      const normal=(pts[1][0]-pts[0][0])*(pts[2][1]-pts[0][1])-(pts[1][1]-pts[0][1])*(pts[2][0]-pts[0][0]);
      if(normal<=0)return;
      const depth=pts.reduce((sum,p)=>sum+p[2],0)/4;
      const colors=palette[part.material]??palette.MDF;
      faces.push({pts,depth,fill:colors[i]});
    });
  }
  faces.sort((a,b)=>a.depth-b.depth);
  ctx.lineJoin='round';
  for(const face of faces){
    ctx.beginPath();face.pts.forEach((point,i)=>i?ctx.lineTo(point[0],point[1]):ctx.moveTo(point[0],point[1]));
    ctx.closePath();ctx.fillStyle=face.fill;ctx.fill();ctx.lineWidth=.65;ctx.strokeStyle='#7d6b51';ctx.stroke();
  }
  const axis=[['X','#a66353',[35,0,0]],['Y','#6b875f',[0,35,0]],['Z','#557e93',[0,0,35]]];
  const origin=[w-36,h-28];
  const start=project([0,0,0]);
  for(const [label,color,point] of axis){
    const p=project(point);
    const end=[origin[0]+(p[0]-start[0])/scale*.6,origin[1]+(p[1]-start[1])/scale*.6];
    ctx.beginPath();ctx.moveTo(...origin);ctx.lineTo(...end);ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.stroke();
    ctx.fillStyle=color;ctx.font='10px sans-serif';ctx.fillText(label,end[0]+2,end[1]-3);
  }
}
function drawChart(){
  const surface=fitCanvas(el('chart')); if(!surface || !outcome)return;
  const {ctx,w,h}=surface,history=outcome.history;
  if(!history.length)return;
  const left=35, right=w-16, top=10, bottom=h-25;
  ctx.font='10px sans-serif';ctx.fillStyle='#879587';ctx.strokeStyle='#e4e9e0';
  for(let score=0;score<=100;score+=25){
    const y=bottom-(bottom-top)*score/100;
    ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.textAlign='right';ctx.fillText(score,left-7,y+3);
  }
  const maxGeneration=history[history.length-1].generation;
  const minGeneration=history[0].generation;
  const px=i=>left+(right-left)*(history[i].generation-minGeneration)/Math.max(1,maxGeneration-minGeneration);
  ctx.textAlign='center';
  [0,Math.floor((history.length-1)/2),history.length-1].forEach(i=>ctx.fillText(history[i].generation,px(i),h-8));
  for(const [key,color] of [['mean','#bf9368'],['best','#2e6c53']]){
    ctx.beginPath();history.forEach((point,i)=>{const y=bottom-(bottom-top)*Math.max(0,Math.min(100,point[key]))/100;i?ctx.lineTo(px(i),y):ctx.moveTo(px(i),y);});ctx.strokeStyle=color;ctx.lineWidth=2.2;ctx.stroke();
  }
}
function download(content,type,ext){
  if(!model)return;
  const blob=new Blob([content],{type});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='FurniMind-方案'+(selection+1)+'.'+ext;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
el('run').addEventListener('click',runOptimization);
el('parse').addEventListener('click',()=>{
  try{ const req=parseIntent(el('intent').value,readRequest());showRequest(req);showNotice('需求解析完成，核对表单后点击生成方案。'); }
  catch(error){showNotice(error.message,true);}
});
for(const key of ['storage','cost','stability'])el(key+'Weight').addEventListener('input',()=>el(key+'Out').value=el(key+'Weight').value);
const canvas=el('model');
canvas.addEventListener('pointerdown',event=>{dragging=true;pointerX=event.clientX;pointerY=event.clientY;canvas.setPointerCapture(event.pointerId);});
canvas.addEventListener('pointerup',()=>dragging=false);
canvas.addEventListener('pointercancel',()=>dragging=false);
canvas.addEventListener('pointermove',event=>{
  if(!dragging)return;
  yaw+=(event.clientX-pointerX)*.008;
  pitch=Math.max(-1.1,Math.min(1.1,pitch+(event.clientY-pointerY)*.007));
  pointerX=event.clientX;pointerY=event.clientY;drawModel();
});
canvas.addEventListener('wheel',event=>{event.preventDefault();zoom=Math.max(.4,Math.min(2.6,zoom*Math.exp(-event.deltaY*.001)));drawModel();},{passive:false});
canvas.addEventListener('keydown',event=>{
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','+','-'].includes(event.key))return;
  event.preventDefault();
  if(event.key==='ArrowUp')pitch=Math.min(1.1,pitch+.1);
  if(event.key==='ArrowDown')pitch=Math.max(-1.1,pitch-.1);
  if(event.key==='ArrowLeft')yaw-=.1;
  if(event.key==='ArrowRight')yaw+=.1;
  if(event.key==='+')zoom=Math.min(2.6,zoom*1.15);
  if(event.key==='-')zoom=Math.max(.4,zoom/1.15);
  drawModel();
});
el('front').addEventListener('click',()=>{yaw=0;pitch=0;zoom=1;drawModel();});
el('iso').addEventListener('click',()=>{yaw=-.48;pitch=.20;zoom=1;drawModel();});
el('zoomIn').addEventListener('click',()=>{zoom=Math.min(2.6,zoom*1.15);drawModel();});
el('zoomOut').addEventListener('click',()=>{zoom=Math.max(.4,zoom/1.15);drawModel();});
el('stl').addEventListener('click',()=>download(exportSTL(model.parts),'model/stl','stl'));
el('bom').addEventListener('click',()=>download(exportBOM(model.bom),'text/csv;charset=utf-8','csv'));
el('drawing').addEventListener('click',()=>download(exportSVG(model.parts,request),'image/svg+xml','svg'));
el('downloadProject').addEventListener('click',()=>download(JSON.stringify({request,selection:outcome.solutions[selection],history:outcome.history,baseline:outcome.baseline,logs:outcome.logs,bom:model.bom},null,2),'application/json','json'));
for(const id of ['stl','bom','drawing','downloadProject'])el(id).disabled=true;
new ResizeObserver(()=>{drawModel();drawChart();}).observe(el('model'));
showRequest(defaults);
runOptimization();



