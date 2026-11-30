import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
// sql.js is a dependency of @spotless/core, so resolve it from that package's location
const require = createRequire(path.resolve(root, '../../packages/core/package.json'));

// 1. Bundle preload as CJS for sandboxed Electron renderer
await build({
  entryPoints: [path.join(root, 'src/preload.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: path.join(distDir, 'preload.cjs'),
});

// 2. Bundle main.ts into a self-contained ESM bundle (bundling @spotless/core, @spotless/llm, zod, sql.js, fast-glob)
await build({
  entryPoints: [path.join(root, 'src/main.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  external: ['electron'],
  banner: {
    js: "import { createRequire as __tidyrCreateRequire } from 'node:module'; import { fileURLToPath as __tidyrFileURLToPath } from 'node:url'; import { dirname as __tidyrDirname } from 'node:path'; const require = __tidyrCreateRequire(import.meta.url); const __filename = __tidyrFileURLToPath(import.meta.url); const __dirname = __tidyrDirname(__filename);",
  },
  outfile: path.join(distDir, 'main.js'),
});

// 3. Copy sql-wasm.wasm next to dist/main.js for portable packaged runs
const wasmSrc = require.resolve('sql.js/dist/sql-wasm.wasm');
fs.copyFileSync(wasmSrc, path.join(distDir, 'sql-wasm.wasm'));

// 4. Copy packages/rules/rules/* into dist/rules/ so packaged builds are self-contained
const rulesSrc = path.resolve(root, '../../packages/rules/rules');
const rulesDest = path.join(distDir, 'rules');
fs.mkdirSync(rulesDest, { recursive: true });
for (const file of fs.readdirSync(rulesSrc)) {
  fs.copyFileSync(path.join(rulesSrc, file), path.join(rulesDest, file));
}

console.log('Bundled main.js, preload.cjs, sql-wasm.wasm, and rules/');
