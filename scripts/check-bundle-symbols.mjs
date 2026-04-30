#!/usr/bin/env node
/**
 * Bundle symbol scanner.
 *
 * Enforces the M1 invariant from
 * specs/002-m1-wasm-compile-path/contracts/wasm-compile-internal.md:
 *   - The `lite` bundle MUST NOT contain `move_unit_test_*` symbols (FR-009, SC-006).
 *   - The `full` bundle is allowed to (and expected to) contain them.
 *
 * Implementation: scans the WASM module's name section + export section + code
 * section for the literal substring `move_unit_test`. WASM does not retain Rust
 * symbols by default in release mode; we additionally scan the raw byte stream
 * for safety.
 *
 * Usage:
 *   node scripts/check-bundle-symbols.mjs           # scan default targets
 *   node scripts/check-bundle-symbols.mjs <path>    # scan a specific file
 *
 * Exit codes: 0 = clean, 1 = at least one violation.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const FORBIDDEN_IN_LITE = ['move_unit_test'];

function isLiteBundle(path) {
  return basename(path).includes('lite');
}

async function scanFile(path) {
  const buf = await readFile(path);
  const text = buf.toString('latin1'); // preserve byte positions
  const violations = [];
  if (isLiteBundle(path)) {
    for (const needle of FORBIDDEN_IN_LITE) {
      const idx = text.indexOf(needle);
      if (idx !== -1) {
        violations.push(`forbidden symbol "${needle}" found in lite bundle at byte offset ${idx}`);
      }
    }
  }
  return violations;
}

async function defaultTargets() {
  const out = [];
  for (const dir of ['dist/lite', 'dist/full']) {
    const abs = join(ROOT, dir);
    if (!existsSync(abs)) continue;
    for (const name of await readdir(abs)) {
      if (name.endsWith('_bg.wasm') && (await stat(join(abs, name))).isFile()) {
        out.push(join(abs, name));
      }
    }
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const targets = argv.length > 0 ? argv : await defaultTargets();
  if (targets.length === 0) {
    console.error('[check-bundle-symbols] no .wasm targets found (build first)');
    process.exit(1);
  }
  let total = 0;
  for (const t of targets) {
    const v = await scanFile(t);
    if (v.length === 0) {
      console.log(`[check-bundle-symbols] OK   ${t}`);
    } else {
      total += v.length;
      for (const msg of v) console.error(`[check-bundle-symbols] FAIL ${t}: ${msg}`);
    }
  }
  process.exit(total === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`[check-bundle-symbols] ERROR: ${err.message}`);
  process.exit(1);
});
