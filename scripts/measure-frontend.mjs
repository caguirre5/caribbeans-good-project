import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import path from 'node:path';

const manifest = JSON.parse(await readFile('dist/.vite/manifest.json', 'utf8'));
const entries = Object.entries(manifest).filter(([, item]) => item.isEntry);
const visited = new Set();
const files = new Set();
function visit(key) {
  if (visited.has(key)) return;
  visited.add(key);
  const item = manifest[key];
  files.add(item.file);
  for (const file of item.css ?? []) files.add(file);
  for (const dependency of item.imports ?? []) visit(dependency);
}
for (const [key] of entries) visit(key);
const totals = { js: 0, jsGzip: 0, jsBrotli: 0, css: 0 };
const initialFiles = [];
for (const file of files) {
  const bytes = await readFile(path.join('dist', file));
  initialFiles.push({ file, bytes: bytes.length });
  if (file.endsWith('.js')) {
    totals.js += bytes.length;
    totals.jsGzip += gzipSync(bytes).length;
    totals.jsBrotli += brotliCompressSync(bytes).length;
  } else if (file.endsWith('.css')) totals.css += bytes.length;
}
const result = { totals, initialFiles, measurement: 'Static entry and imports; excludes dynamic imports and media. Not a browser timing benchmark.' };
const output = process.argv[2] ?? 'tmp/performance-current.json';
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
