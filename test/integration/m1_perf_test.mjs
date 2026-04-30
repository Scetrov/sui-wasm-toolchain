#!/usr/bin/env node
/**
 * M1 Polish — performance budgets harness (T041a).
 *
 * Measures three numbers against the `nautilus/hello-move` fixture using the
 * `lite` bundle on the host Node runtime:
 *
 *   - coldStartMs       — `performance.now()` delta around the first
 *                         `compile_package` call after `WebAssembly.instantiate`.
 *   - warmCompileMs     — mean wall-clock of N≥5 subsequent `compile_package`
 *                         calls on the same instance.
 *   - peakMemoryBytes   — `WebAssembly.Memory#buffer.byteLength` snapshot
 *                         after the warm runs (proxy for peak linear memory).
 *
 * Writes the result to `dist/perf/m1.json` in the schema:
 *   { coldStartMs, warmCompileMs, peakMemoryBytes, nodeVersion, commit }
 *
 * The CI workflow [.github/workflows/fidelity.yml] uploads this file as an
 * artifact and asserts the SC-009 budgets:
 *   coldStartMs <= 2000, warmCompileMs <= 1000, peakMemoryBytes <= 256 MB.
 *
 * Invocation: `node test/integration/m1_perf_test.mjs`.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { execSync } from 'node:child_process';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HARNESS_DIR, '..', '..');
const FIXTURE = join(HARNESS_DIR, 'fixtures', 'nautilus', 'hello-move');
const OUT_DIR = join(ROOT, 'dist', 'perf');
const OUT_FILE = join(OUT_DIR, 'm1.json');
const WARM_RUNS = 5;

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

function gitCommit() {
  try {
    return execSync('git rev-parse HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function main() {
  const mod = await import('../../dist/lite/index.js');
  const handle = await mod.initMoveCompiler({ bundle: 'lite' });
  const files = await loadFixtureFiles(FIXTURE);
  const opts = { files, environment: 'mainnet' };

  const t0 = performance.now();
  await mod.buildMovePackage(opts);
  const coldStartMs = performance.now() - t0;

  const warmTimes = [];
  for (let i = 0; i < WARM_RUNS; i++) {
    const s = performance.now();
    await mod.buildMovePackage(opts);
    warmTimes.push(performance.now() - s);
  }
  const warmCompileMs = warmTimes.reduce((a, b) => a + b, 0) / warmTimes.length;

  // Best-effort peak memory: prefer the WASM linear memory if exposed by the
  // shim; fall back to process.memoryUsage().rss as a coarse proxy.
  let peakMemoryBytes = 0;
  const wasm = handle.wasm;
  if (wasm && wasm.memory && wasm.memory.buffer) {
    peakMemoryBytes = wasm.memory.buffer.byteLength;
  } else {
    peakMemoryBytes = process.memoryUsage().rss;
  }

  const report = {
    coldStartMs: Number(coldStartMs.toFixed(3)),
    warmCompileMs: Number(warmCompileMs.toFixed(3)),
    peakMemoryBytes,
    warmRuns: WARM_RUNS,
    nodeVersion: process.version,
    commit: gitCommit(),
    capturedAt: new Date().toISOString(),
  };

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_FILE, JSON.stringify(report, null, 2) + '\n');

  console.log(`[m1-perf] cold-start    : ${report.coldStartMs} ms`);
  console.log(`[m1-perf] warm-compile  : ${report.warmCompileMs} ms (mean of ${WARM_RUNS})`);
  console.log(`[m1-perf] peak-memory   : ${report.peakMemoryBytes} bytes`);
  console.log(`[m1-perf] wrote ${OUT_FILE}`);

  // SC-009 budgets — fail loudly if exceeded so local runs catch regressions
  // even before CI does.
  const COLD_BUDGET_MS = 2000;
  const WARM_BUDGET_MS = 1000;
  const MEM_BUDGET_BYTES = 256 * 1024 * 1024;
  let exit = 0;
  if (report.coldStartMs > COLD_BUDGET_MS) {
    console.error(`[m1-perf] FAIL coldStartMs ${report.coldStartMs} > ${COLD_BUDGET_MS} (SC-009)`);
    exit = 1;
  }
  if (report.warmCompileMs > WARM_BUDGET_MS) {
    console.error(
      `[m1-perf] FAIL warmCompileMs ${report.warmCompileMs} > ${WARM_BUDGET_MS} (SC-009)`,
    );
    exit = 1;
  }
  if (report.peakMemoryBytes > MEM_BUDGET_BYTES) {
    console.error(
      `[m1-perf] FAIL peakMemoryBytes ${report.peakMemoryBytes} > ${MEM_BUDGET_BYTES} (SC-009)`,
    );
    exit = 1;
  }
  process.exit(exit);
}

main().catch((err) => {
  console.error(`[m1-perf] ERROR: ${err.stack ?? err.message ?? err}`);
  process.exit(1);
});
