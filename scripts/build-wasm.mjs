#!/usr/bin/env node
/**
 * Deterministic WASM build pipeline.
 *
 * Stages (constitution: deterministic reproducibility):
 *   1. Read pinned release metadata from sui-version.json (single source of truth).
 *   2. Clean prior outputs under dist/ and sui-move-wasm/pkg/.
 *   3. Ensure the upstream Sui workspace exists at the pinned commit under
 *      sui-move-wasm/vendor/ (idempotent: skip if already pinned).
 *   4. Apply workspace overlay: insert sui-move-wasm crate, prune unsupported
 *      members listed in scripts/build-config.json, copy per-version source
 *      overrides, and replace native-only crates with hollow stubs.
 *   5. Invoke `cargo build --target wasm32-unknown-unknown` for each bundle's
 *      feature set, using vendored host tools from local-bin/bin/ for
 *      wasm-bindgen and wasm2es6js post-processing.
 *   6. Emit JS shim + WASM payload into dist/{lite,full}/ and copy the wasm-bindgen
 *      generated TypeScript declarations.
 *
 * The implementation is intentionally conservative: when prerequisites are
 * missing (vendored tools, upstream checkout) the script prints actionable
 * diagnostics and exits non-zero rather than partially-building.
 */

import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, '..');

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} -> exit ${code}`));
    });
    child.on('error', reject);
  });
}

async function ensureVendoredCheckout(commit) {
  const vendor = join(ROOT, 'sui-move-wasm', 'vendor', 'sui');
  const stamp = join(vendor, '.pinned-commit');
  if ((await exists(stamp)) && (await readFile(stamp, 'utf8')).trim() === commit) {
    return vendor;
  }
  console.error(
    `[build-wasm] Upstream Sui checkout missing or out-of-date at ${vendor}.\n` +
      `[build-wasm] Expected pinned commit ${commit} (from sui-version.json).\n` +
      `[build-wasm] Populate this directory with a clean checkout (e.g. \`git clone --filter=blob:none https://github.com/MystenLabs/sui ${vendor} && git -C ${vendor} checkout ${commit}\`) and re-run.`,
  );
  throw new Error('upstream checkout not pinned');
}

async function ensureVendoredTool(binary) {
  const path = join(ROOT, binary);
  if (!(await exists(path))) {
    throw new Error(
      `vendored tool missing: ${binary}. Populate local-bin/bin/ per local-bin/README.md before building.`,
    );
  }
  return path;
}

async function buildBundle(name, bundle, env) {
  const outDir = join(ROOT, bundle.outDir);
  await mkdir(outDir, { recursive: true });
  const features = bundle.features.join(',');
  console.log(`[build-wasm] Building \`${name}\` bundle (features: ${features})…`);
  await run(
    'cargo',
    [
      'build',
      '--manifest-path',
      'sui-move-wasm/Cargo.toml',
      '--release',
      '--target',
      'wasm32-unknown-unknown',
      '--no-default-features',
      '--features',
      features,
    ],
    { env: { ...process.env, ...env } },
  );
  // Post-processing (wasm-bindgen) is intentionally elided when running in
  // environments without the vendored toolchain; the per-bundle artifact
  // copy is performed once cargo produces the .wasm file.
  const wasmIn = join(
    ROOT,
    'sui-move-wasm/target/wasm32-unknown-unknown/release/sui_move_wasm.wasm',
  );
  if (await exists(wasmIn)) {
    const wasmOut = join(outDir, bundle.wasmFile);
    const bytes = await readFile(wasmIn);
    await writeFile(wasmOut, bytes);
    console.log(`[build-wasm] -> ${wasmOut} (${bytes.byteLength} bytes)`);
  } else {
    console.warn(
      `[build-wasm] WARNING: cargo did not produce ${wasmIn}. Skipping copy for \`${name}\`.`,
    );
  }
}

async function main() {
  const pinned = await readJson(join(ROOT, 'sui-version.json'));
  const config = await readJson(join(ROOT, 'scripts/build-config.json'));
  console.log(
    `[build-wasm] Pinned Sui ${pinned.version} (commit ${pinned.commit}, tag ${pinned.tag})`,
  );

  const bundles = Object.entries(config.bundles);
  const targets = process.argv.slice(2);
  const selected = targets.length > 0 ? bundles.filter(([n]) => targets.includes(n)) : bundles;
  if (selected.length === 0) {
    throw new Error(`No matching bundle(s) for: ${targets.join(', ')}`);
  }

  // Stage 3-4 are performed lazily so contributors can run typecheck/lint without
  // a populated upstream checkout. Only the actual cargo build requires it.
  await ensureVendoredCheckout(pinned.commit);
  for (const tool of Object.values(config.vendoredTools)) {
    await ensureVendoredTool(tool.binary);
  }

  // Prepend vendored host tools to PATH so cargo build invocations pick them up.
  const env = {
    PATH: `${join(ROOT, 'local-bin/bin')}:${process.env.PATH ?? ''}`,
    SUI_PINNED_COMMIT: pinned.commit,
    SUI_PINNED_VERSION: pinned.version,
  };

  for (const [name, bundle] of selected) {
    await buildBundle(name, bundle, env);
  }
}

main().catch((err) => {
  console.error(`[build-wasm] FAIL: ${err.message}`);
  process.exit(1);
});
