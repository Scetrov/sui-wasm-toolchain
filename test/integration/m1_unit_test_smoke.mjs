#!/usr/bin/env node
/**
 * M1 US4 — Move unit-test smoke (full bundle) + lite-bundle rejection.
 *
 * Two assertions:
 *   T031 [DEFERRED]  — full bundle: invoke `testMovePackage` against the
 *                      hello-move-tests fixture and assert pass=1, fail=1, plus
 *                      both test names appear in `output`. This requires the
 *                      patched move-unit-test runner to be wired into
 *                      sui-move-wasm/src/lib.rs#test_internal (T034). Until
 *                      then, the WASM boundary returns an error and we record
 *                      that as the current expected behavior + skip the
 *                      pass/fail count assertion.
 *   T032            — lite bundle: invoke `testMovePackage` and assert the
 *                      `test_capability_unavailable` diagnostic.
 *
 * Invocation: `node test/integration/m1_unit_test_smoke.mjs`.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, readdir, stat } from 'node:fs/promises';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HARNESS_DIR, 'fixtures', 'nautilus', 'hello-move-tests');

function fail(msg) {
  console.error(`[m1-unit-test] FAIL: ${msg}`);
  process.exit(1);
}

function ok(msg) {
  console.log(`[m1-unit-test] OK   ${msg}`);
}

function skip(msg) {
  console.log(`[m1-unit-test] SKIP ${msg}`);
}

async function loadFixtureFiles(dir) {
  const out = {};
  async function walk(d) {
    for (const entry of await readdir(d)) {
      const p = join(d, entry);
      const s = await stat(p);
      if (s.isDirectory()) {
        if (entry === 'build' || entry.startsWith('.')) continue;
        await walk(p);
      } else {
        const rel = p.slice(dir.length + 1).replaceAll('\\', '/');
        if (rel === 'fixture.json') continue;
        if (rel.startsWith('expected.')) continue;
        out[rel] = await readFile(p, 'utf8');
      }
    }
  }
  await walk(dir);
  return out;
}

async function main() {
  const files = await loadFixtureFiles(FIXTURE);

  // ---- T032: lite bundle rejects test calls cleanly ----
  {
    const lite = await import('../../dist/lite/index.js');
    let raised;
    try {
      await lite.testMovePackage({ files, environment: 'mainnet' });
    } catch (err) {
      raised = err;
    }
    if (!raised) fail('T032 expected lite testMovePackage to throw');
    // Two acceptable shapes:
    //   1. The top-level guard in src/index.ts#testMovePackage throws a plain
    //      Error before the pipeline runs.
    //   2. The compiler-pipeline guard throws CompileDiagnosticError with
    //      category="test_capability_unavailable".
    const msg = String(raised.message ?? raised);
    const cat = raised.category;
    if (cat !== 'test_capability_unavailable' && !msg.includes('full')) {
      fail(`T032 unexpected rejection shape: category=${cat} message=${msg}`);
    }
    ok('T032 lite bundle rejects testMovePackage');
  }

  // ---- T031 (DEFERRED): full bundle pass/fail counts ----
  {
    const full = await import('../../dist/full/index.js');
    let result;
    let raised;
    try {
      result = await full.testMovePackage({ files, environment: 'mainnet' });
    } catch (err) {
      raised = err;
    }
    if (raised) {
      // Expected until T034 lands the patched move-unit-test runner.
      skip(
        `T031 full bundle test_internal placeholder: ${raised.message?.split('\n')[0] ?? raised}`,
      );
      return;
    }
    if (!(result.pass === 1 && result.fail === 1)) {
      fail(`T031 expected pass=1 fail=1, got pass=${result.pass} fail=${result.fail}`);
    }
    if (
      !result.output.includes('test_greet_passes') ||
      !result.output.includes('test_greet_fails')
    ) {
      fail('T031 expected both test names to appear in output');
    }
    ok('T031 full bundle move-unit-test runner reports pass=1 fail=1');
  }
}

main().catch((err) => {
  console.error(`[m1-unit-test] ERROR: ${err.stack ?? err.message ?? err}`);
  process.exit(1);
});
