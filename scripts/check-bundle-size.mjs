#!/usr/bin/env node
/**
 * Bundle-size enforcement. Reads scripts/build-config.json for per-bundle
 * `maxBytes` budgets and verifies the corresponding artifacts under dist/. Run
 * automatically as part of `pnpm build` and asserted again by the fidelity CI
 * workflow (US3).
 */

import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const config = JSON.parse(await readFile(join(ROOT, 'scripts/build-config.json'), 'utf8'));
  let failed = false;
  for (const [name, bundle] of Object.entries(config.bundles)) {
    const wasmPath = join(ROOT, bundle.outDir, bundle.wasmFile);
    if (!existsSync(wasmPath)) {
      console.warn(`[bundle-size] SKIP ${name}: ${wasmPath} not present (build incomplete).`);
      continue;
    }
    const { size } = await stat(wasmPath);
    const max = bundle.maxBytes;
    const okFmt = `${name}: ${size} bytes / budget ${max}`;
    if (size > max) {
      console.error(`[bundle-size] FAIL ${okFmt}`);
      failed = true;
    } else {
      console.log(`[bundle-size] OK   ${okFmt}`);
    }
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(`[bundle-size] ERROR: ${err.message}`);
  process.exit(1);
});
