/**
 * 将 V3 源码与样式内联为双击可运行的离线单文件工作台。
 * 每个模块编译为独立块作用域，通过 NS 命名空间解析 import/export，避免同名辅助函数冲突。
 * 使用：node build-offline.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const order = [
  'src/optimizer.js',
  'src/geometry.js',
  'src/requirements.js',
  'src/manufacturing.js',
  'src/design-v3.js',
  'src/renderer3d.js',
  'src/viewport.js',
  'src/app.js'
];

function compileModule(code) {
  const exported = new Set();
  let out = code
    .replace(/^import\s+\{([^}]*)\}\s+from\s+['"][^'"]+['"];?\s*$/gm, (_, names) => `const {${names.trim()}} = NS;`)
    .replace(/^export\s+\{([^}]*)\};?\s*$/gm, (_, names) => {
      names.split(',').map(s => s.trim()).filter(Boolean).forEach(n => exported.add(n));
      return '';
    })
    .replace(/^export\s+(function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
      exported.add(name);
      return `${kind} ${name}`;
    });
  const bridge = exported.size ? `\nObject.assign(NS, { ${[...exported].join(', ')} });` : '';
  return `{\n${out}${bridge}\n}`;
}

const bundle = 'const NS = {};\n' + order.map(f => `\n/* ===== ${f} ===== */\n` + compileModule(readFileSync(join(root, f), 'utf8'))).join('\n');
const css = readFileSync(join(root, 'style.css'), 'utf8');
const html = readFileSync(join(root, 'index.html'), 'utf8')
  .replace('<link rel="stylesheet" href="style.css">', `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="src/app.js"></script>', `<script type="module">\n${bundle.replace(/<\/script>/gi, '<\\/script>')}\n</script>`);

const out = join(root, '离线设计工作台.html');
writeFileSync(out, html, 'utf8');
console.log('Offline workbench built:', out, `(${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
