// Prepares the static assets MediaPipe needs at runtime, so the deployed site
// serves everything itself (no runtime calls to a CDN or Google):
//   1. Copies the tasks-vision WASM runtime out of node_modules (always matches
//      the installed package version). Only the classic-script variant is
//      copied; FilesetResolver.forVisionTasks() loads it by default.
//   2. Downloads the pose landmarker models once and verifies SHA-256 hashes.
// Output goes to public/mediapipe/ (git-ignored). Runs before `dev` and `build`.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'mediapipe');

const MODEL_BASE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker';
// float16, version 1. Bump hashes deliberately if the models are ever updated.
const MODELS = {
  lite: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  full: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
  heavy: '64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b',
};

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function copyWasm() {
  const src = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
  const dest = join(outDir, 'wasm');
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
    await copyFile(join(src, f), join(dest, f));
  }
  console.log('[assets] copied WASM runtime');
}

async function ensureModel(name, expected) {
  const file = join(outDir, 'models', `pose_landmarker_${name}.task`);
  if (existsSync(file) && sha256(await readFile(file)) === expected) return;

  const url = `${MODEL_BASE}/pose_landmarker_${name}/float16/1/pose_landmarker_${name}.task`;
  console.log(`[assets] downloading ${name} model…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const actual = sha256(buf);
  if (actual !== expected) {
    throw new Error(`Hash mismatch for ${name} model: expected ${expected}, got ${actual}`);
  }
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, buf);
  await rename(`${file}.tmp`, file);
}

await copyWasm();
for (const [name, hash] of Object.entries(MODELS)) await ensureModel(name, hash);
console.log('[assets] ready');
