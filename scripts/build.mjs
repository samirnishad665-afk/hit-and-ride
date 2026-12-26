import { rmSync, mkdirSync, cpSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const texOut = join(dist, 'assets', 'textures');

const POLY_HAVEN_MAPS = [
  ['asphalt_02', 'diff', 'asphalt_diff_1k.jpg'],
  ['asphalt_02', 'nor_gl', 'asphalt_nor_gl_1k.jpg'],
  ['asphalt_02', 'rough', 'asphalt_rough_1k.jpg'],
  ['cliff_side', 'diff', 'rock_diff_1k.jpg'],
  ['cliff_side', 'nor_gl', 'rock_nor_gl_1k.jpg'],
  ['cliff_side', 'rough', 'rock_rough_1k.jpg'],
  ['sparse_grass', 'diff', 'grass_diff_1k.jpg'],
  ['sparse_grass', 'nor_gl', 'grass_nor_gl_1k.jpg'],
  ['sparse_grass', 'rough', 'grass_rough_1k.jpg'],
  ['brushed_concrete_03', 'diff', 'concrete_diff_1k.jpg'],
  ['brushed_concrete_03', 'nor_gl', 'concrete_nor_gl_1k.jpg'],
  ['brushed_concrete_03', 'rough', 'concrete_rough_1k.jpg'],
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(texOut, { recursive: true });

for (const f of ['index.html', 'styles.css']) {
  cpSync(join(root, f), join(dist, f));
}

cpSync(join(root, 'src'), join(dist, 'src'), {
  recursive: true,
  filter: (src) => !src.endsWith('/environment.js') && !src.endsWith('\\environment.js'),
});

// Copy local textures & GLB models if present
if (existsSync(join(root, 'assets'))) {
  cpSync(join(root, 'assets'), join(dist, 'assets'), { recursive: true });
}

// Cloud-build fallback (e.g. Vercel): fetch any missing CC0 1K PBR JPGs directly from Poly Haven
await Promise.all(
  POLY_HAVEN_MAPS.map(async ([id, map, outName]) => {
    const dest = join(texOut, outName);
    if (existsSync(dest)) return;
    const url = `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${id}/${id}_${map}_1k.jpg`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(dest, buf);
    console.log(`Fetched ${outName} (${(buf.length / 1024).toFixed(0)} KB)`);
  })
);

let totalBytes = 0;
let fileCount = 0;
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else {
      fileCount++;
      totalBytes += st.size;
    }
  }
}
walk(dist);
console.log(`Static build ready: ${dist} (${fileCount} files, ${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);
