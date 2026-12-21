import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const base = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.json':'application/json' };
createServer(async (req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const target = path.resolve(base, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!target.startsWith(base + path.sep) || target.split(path.sep).includes('.git')) { res.writeHead(403); res.end(); return; }
    if (!(await stat(target)).isFile()) throw Error('not a file');
    res.writeHead(200, {'Content-Type':types[path.extname(target)] || 'application/octet-stream'});
    res.end(await readFile(target));
  } catch {res.writeHead(404);res.end('Not found');}
}).listen(4173,'127.0.0.1', () => console.log('FurniMind: http://127.0.0.1:4173'));
