import { writeFile } from 'node:fs/promises';
import { parseIntent, optimize } from '../src/optimizer.js';
import { buildGeometry, exportBOM, exportSTL, exportSVG } from '../src/geometry.js';

const request = parseIntent('');
const result = optimize(request);
const candidate = result.solutions[0];
const geometry = buildGeometry(request, candidate.design);
const files = {
  'design.json': JSON.stringify({ request, candidate, geometry }, null, 2),
  'optimization.json': JSON.stringify({ history: result.history, baseline: result.baseline, solutions: result.solutions }, null, 2),
  'parts.csv': exportBOM(geometry.bom),
  'model.stl': exportSTL(geometry.parts),
  'drawing.svg': exportSVG(geometry.parts, request),
};

for (const [name, content] of Object.entries(files)) {
  await writeFile(new URL(name, import.meta.url), content, 'utf8');
}
console.log(`Generated ${Object.keys(files).length} artifacts, score ${candidate.score}, ${geometry.parts.length} parts.`);
