#!/usr/bin/env node
/**
 * M1 smoke test: drive the real WASM compile path against the
 * `nautilus/hello-move` fixture and assert non-empty bytecode + deterministic
 * repeat behavior + concurrent-call determinism.
 *
 * Acceptance:
 *   - `modules.length >= 1`
 *   - `digest` is a 64-char hex string
 *   - Two consecutive calls return byte-identical results
 *   - Three concurrent calls return byte-identical results (FR-014, SC-007)
 *
 * Invocation: `node test/integration/m1_smoke_test.mjs`.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFixtureViaWasm } from './transactionAnalyzer.mjs';
import { readFile, stat } from 'node:fs/promises';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HARNESS_DIR, '..', '..');

const FIXTURE_PATH = join(HARNESS_DIR, 'fixtures', 'nautilus', 'hello-move');
const BUNDLE = process.env.M1_BUNDLE ?? 'lite';

async function loadFixture() {
  const cfg = JSON.parse(await readFile(join(FIXTURE_PATH, 'fixture.json'), 'utf8'));
  await stat(FIXTURE_PATH);
  return { class: 'nautilus', name: 'hello-move', path: FIXTURE_PATH, config: cfg };
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`[m1-smoke] FAIL: ${msg}`);
    process.exit(1);
  }
}

function isHex(s, len) {
  return typeof s === 'string' && s.length === len && /^[0-9a-f]+$/.test(s);
}

function eqResult(a, b) {
  if (a.modules.length !== b.modules.length) return false;
  for (let i = 0; i < a.modules.length; i++) if (a.modules[i] !== b.modules[i]) return false;
  if (a.digest !== b.digest) return false;
  if ((a.dependencies?.length ?? 0) !== (b.dependencies?.length ?? 0)) return false;
  for (let i = 0; i < (a.dependencies?.length ?? 0); i++) {
    if (a.dependencies[i] !== b.dependencies[i]) return false;
  }
  return true;
}

async function main() {
  const fixture = await loadFixture();
  console.log(`[m1-smoke] using bundle=${BUNDLE} fixture=${fixture.class}/${fixture.name}`);
  console.log(`[m1-smoke] root=${ROOT}`);

  // Sequential repeat (T011)
  const r1 = await runFixtureViaWasm(fixture, BUNDLE);
  assert(Array.isArray(r1.modules) && r1.modules.length >= 1, 'modules.length >= 1');
  assert(isHex(r1.digest, 64), 'digest is 64-char lowercase hex');
  const r2 = await runFixtureViaWasm(fixture, BUNDLE);
  assert(eqResult(r1, r2), 'second call returns byte-identical bytecode + digest');

  // Concurrent (T012)
  const [c1, c2, c3] = await Promise.all([
    runFixtureViaWasm(fixture, BUNDLE),
    runFixtureViaWasm(fixture, BUNDLE),
    runFixtureViaWasm(fixture, BUNDLE),
  ]);
  assert(eqResult(c1, c2) && eqResult(c2, c3), 'three concurrent calls produce identical results');

  console.log(`[m1-smoke] OK modules=${r1.modules.length} digest=${r1.digest}`);
}

main().catch((err) => {
  console.error(`[m1-smoke] ERROR: ${err.stack ?? err.message ?? err}`);
  process.exit(1);
});
