/**
 * 复现 V3 真实定制需求的完整工程交付样例（真实计算，不写死结果）。
 * 运行：node examples/generate-v3.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseRequirements, describeRequirements, planStorage } from '../src/requirements.js';
import { generateLayouts, evaluateCustom, verifySolution } from '../src/design-v3.js';
import { buildGeometry, exportSTL, exportBOM, exportSVG } from '../src/geometry.js';
import {
  nestPanels, planConnectors, planAssembly, manufacturingCost,
  exportNestingSVG, exportConnectorCSV, exportAssemblyJSON, exportManufacturingReportHTML,
  exportCutList, exportHardware, exportDrillingSVG
} from '../src/manufacturing.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'examples', 'v3-demo');
mkdirSync(outDir, { recursive: true });

const promptText = '我身高165厘米，想在1.8米宽的空间里设计一个带书桌、书架和储物柜的组合家具，能够放置电脑和30本书，喜欢原木色，预算2000元。';
const req = parseRequirements(promptText);
const plans = generateLayouts(req);
const chosen = plans.slice().sort((a, b) => b.verification.score - a.verification.score)[0];
const parts = buildGeometry(req, chosen.design).parts;
const bom = buildGeometry(req, chosen.design).bom;
const storagePlan = planStorage(req, parts);
const nesting = nestPanels(parts, req);
const connectors = planConnectors(parts, chosen.design, req);
const assembly = planAssembly(parts, connectors.connectors, chosen.design);
const mfg = manufacturingCost(req, chosen.design, parts, nesting, connectors, assembly);
const metrics = evaluateCustom(req, chosen.design, { parts, storagePlan, nesting, connectors, assembly, mfg });
const verification = verifySolution(req, chosen.design, { parts, storagePlan, metrics, nesting, ergonomics: req.ergonomics });

const files = {
  'requirement.json': JSON.stringify({ prompt: promptText, request: req, parsedFacts: describeRequirements(req) }, null, 2),
  'layouts.json': JSON.stringify(plans.map(p => ({
    id: p.id, name: p.name, layout: p.layout, design: p.design,
    metrics: p.metrics, verification: p.verification, description: p.description
  })), null, 2),
  'design.json': JSON.stringify({ request: req, selected: chosen.name, design: chosen.design, metrics, verification, storagePlan, parts, bom }, null, 2),
  'optimization.json': JSON.stringify({ layouts: plans.map(p => ({ name: p.name, layout: p.layout, score: p.verification.score, feasible: p.feasible })), manufacturing: mfg }, null, 2),
  'model.stl': exportSTL(parts),
  'parts.csv': exportBOM(bom),
  'cut-list.csv': exportCutList(bom, req, chosen.design),
  'hardware.csv': exportConnectorCSV(connectors),
  'drawing.svg': exportSVG(parts, req),
  'nesting.svg': exportNestingSVG(nesting, req),
  'drilling.svg': exportDrillingSVG(parts, req, chosen.design),
  'assembly.json': exportAssemblyJSON(assembly),
  'manufacturing-report.html': exportManufacturingReportHTML(req, chosen.design,
    { metrics, verification, parts, nesting, connectors, assembly, mfg })
};

for (const [name, content] of Object.entries(files)) writeFileSync(join(outDir, name), content, 'utf8');
console.log(`Generated ${Object.keys(files).length} V3 artifacts in examples/v3-demo/`);
console.log(`Selected: ${chosen.name} | net ¥${metrics.cost} | manufacturing ¥${mfg.total} | sheets ${nesting.sheetCount} | utilization ${(nesting.utilization * 100).toFixed(1)}% | assembly ${assembly.totalSteps} steps`);
