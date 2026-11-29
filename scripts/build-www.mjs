import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2]
  ? path.resolve(process.cwd(), process.argv[2])
  : path.join(ROOT, 'www');
const ITEMS = ['index.html', 'css', 'js', 'assets', 'manifest.webmanifest', 'sw.js'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const item of ITEMS) {
  const src = path.join(ROOT, item);
  if (!fs.existsSync(src)) {
    console.warn(`跳过不存在的文件：${item}`);
    continue;
  }
  fs.cpSync(src, path.join(OUT, item), { recursive: true });
}

console.log(`已生成 ${path.relative(ROOT, OUT)}/（用于 Capacitor 与桌面打包）`);
