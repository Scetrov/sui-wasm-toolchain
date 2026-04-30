#!/usr/bin/env node
/**
 * M1 US5 — syscall audit driver.
 *
 * Two assertions:
 *   T037 — Run `scripts/check-wasm-imports.mjs` for both shipped bundles
 *          (`dist/lite`, `dist/full`) and assert exit code 0.
 *   T038 — Run the same scanner against a synthetic .wasm fixture that
 *          deliberately imports `tokio::spawn` (committed at
 *          `test/integration/fixtures/synthetic/native-import.wasm.b64` as
 *          base64) and assert exit code != 0 with a diagnostic naming the
 *          offending import.
 *
 * Invocation: `node test/integration/m1_syscall_audit.mjs`.
 */

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HARNESS_DIR, '..', '..');
const SCANNER = join(ROOT, 'scripts', 'check-wasm-imports.mjs');
const SYNTHETIC_B64 = join(HARNESS_DIR, 'fixtures', 'synthetic', 'native-import.wasm.b64');

function fail(msg) {
  console.error(`[m1-syscall-audit] FAIL: ${msg}`);
  process.exit(1);
}

function ok(msg) {
  console.log(`[m1-syscall-audit] OK   ${msg}`);
}

function runScanner(args = []) {
  const res = spawnSync(process.execPath, [SCANNER, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return { code: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

async function main() {
  // T037 — clean run against the shipped bundles (no args -> default targets).
  {
    const { code, stdout, stderr } = runScanner();
    if (code !== 0) {
      fail(`T037 expected exit 0 from check-wasm-imports.mjs, got ${code}\n${stdout}\n${stderr}`);
    }
    ok(`T037 default-target scan exit 0`);
  }

  // T038 — negative test against the synthetic native-import fixture.
  {
    const b64 = (await readFile(SYNTHETIC_B64, 'utf8')).trim();
    const dir = await mkdtemp(join(tmpdir(), 'sui-wasm-audit-'));
    const target = join(dir, 'native-import.wasm');
    await writeFile(target, Buffer.from(b64, 'base64'));
    const { code, stdout, stderr } = runScanner([target]);
    const combined = `${stdout}\n${stderr}`;
    if (code === 0) fail(`T038 expected non-zero exit, got 0\n${combined}`);
    if (!/tokio/.test(combined)) {
      fail(`T038 expected diagnostic to name the offending import "tokio", got:\n${combined}`);
    }
    ok(`T038 synthetic disallowed import surfaces diagnostic (exit ${code})`);
  }

  console.log('[m1-syscall-audit] all US5 assertions passed');
}

main().catch((err) => {
  console.error(`[m1-syscall-audit] ERROR: ${err.stack ?? err.message ?? err}`);
  process.exit(1);
});
