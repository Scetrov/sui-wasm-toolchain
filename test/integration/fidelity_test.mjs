#!/usr/bin/env node
/**
 * Sui WASM toolchain parity harness.
 *
 * Compares WASM build output against the pinned upstream Sui CLI oracle for each
 * fixture under test/integration/fixtures/. Cached CLI dumps live alongside each
 * fixture as `expected.<sui-version>.json` and are produced out-of-band by the
 * `--capture-oracle` flag in transactionAnalyzer.mjs (research decision 5; M1
 * tasks T020/T021).
 *
 * Result shape (per fixture, per data-model.md §Parity Harness Result):
 *   {
 *     fixture: string,
 *     status: "pass" | "fail" | "quarantined" | "oracle_pending",
 *     diffs?: object,         // present when status === "fail"
 *     oracleVersion?: string, // present when an oracle was loaded
 *     pendingReason?: string  // present when status === "oracle_pending"
 *   }
 *
 * `oracle_pending` does NOT cause a non-zero exit (M1 Decision 4 / spec.md US2).
 *
 * Environment variables: see CLI_PIPELINE.md.
 */

import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runFixtureViaWasm } from './transactionAnalyzer.mjs';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HARNESS_DIR, '..', '..');
const FIXTURES = join(HARNESS_DIR, 'fixtures');

async function readJson(p) {
  return JSON.parse(await readFile(p, 'utf8'));
}

async function loadPinned() {
  return readJson(join(ROOT, 'sui-version.json'));
}

async function listFixtures() {
  if (!existsSync(FIXTURES)) return [];
  const out = [];
  for (const cls of await readdir(FIXTURES)) {
    const clsPath = join(FIXTURES, cls);
    if (!(await stat(clsPath)).isDirectory()) continue;
    for (const name of await readdir(clsPath)) {
      const fxPath = join(clsPath, name);
      if (!(await stat(fxPath)).isDirectory()) continue;
      const cfgPath = join(fxPath, 'fixture.json');
      if (!existsSync(cfgPath)) continue;
      out.push({ class: cls, name, path: fxPath, config: await readJson(cfgPath) });
    }
  }
  return out;
}

function fixtureKey(fixture) {
  return `${fixture.class}/${fixture.name}`;
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function compareFixture(fixture, pinned, opts) {
  const key = fixtureKey(fixture);

  if (fixture.config.skipCliParity) {
    if (!fixture.config.blocker) {
      throw new Error(`Quarantined fixture ${key} missing blocker text.`);
    }
    console.log(`[parity] QUARANTINED ${key}: ${fixture.config.blocker}`);
    return { fixture: key, status: 'quarantined' };
  }

  const oraclePath = join(fixture.path, `expected.${pinned.version}.json`);
  if (!existsSync(oraclePath)) {
    const pendingReason =
      `No CLI oracle captured for version ${pinned.version}. Capture via ` +
      `\`node test/integration/transactionAnalyzer.mjs --capture-oracle ${fixture.path}\` ` +
      `with the pinned sui CLI on PATH (or SUI_CLI=...).`;
    console.log(`[parity] ORACLE_PENDING ${key}: ${pendingReason}`);
    return { fixture: key, status: 'oracle_pending', pendingReason };
  }

  const oracle = await readJson(oraclePath);
  const actual = await runFixtureViaWasm(fixture, opts.bundle);

  const diffs = {};
  if (!arraysEqual(actual.modules, oracle.modules)) diffs.modules = true;
  if (!arraysEqual(actual.dependencies, oracle.dependencies)) diffs.dependencies = true;
  if (actual.digest !== oracle.digest) diffs.digest = true;
  if (typeof oracle.moveLock === 'string' && (actual.moveLock ?? '') !== oracle.moveLock) {
    diffs.moveLock = true;
  }

  if (Object.keys(diffs).length > 0) {
    console.error(`[parity] FAIL ${key}: ${Object.keys(diffs).join(', ')}`);
    if (opts.artifactDir) {
      await mkdir(opts.artifactDir, { recursive: true });
      await writeFile(
        join(opts.artifactDir, `${fixture.class}-${fixture.name}.json`),
        JSON.stringify({ diffs, actual, oracle }, null, 2),
      );
    }
    return { fixture: key, status: 'fail', diffs, oracleVersion: pinned.version };
  }

  console.log(`[parity] PASS ${key}`);
  return { fixture: key, status: 'pass', oracleVersion: pinned.version };
}

async function main() {
  const bundle = process.argv[2] ?? 'lite';
  if (bundle !== 'lite' && bundle !== 'full') {
    throw new Error(`Unknown bundle: ${bundle} (expected "lite" or "full")`);
  }
  const pinned = await loadPinned();
  const fixtures = await listFixtures();
  if (fixtures.length === 0) {
    console.log('[parity] No fixtures found; harness is a no-op.');
    return;
  }
  const opts = {
    bundle,
    artifactDir: process.env.PARITY_ARTIFACT_DIR,
  };
  const results = [];
  for (const fx of fixtures) {
    results.push(await compareFixture(fx, pinned, opts));
  }
  const counts = {
    pass: results.filter((r) => r.status === 'pass').length,
    fail: results.filter((r) => r.status === 'fail').length,
    quarantined: results.filter((r) => r.status === 'quarantined').length,
    oracle_pending: results.filter((r) => r.status === 'oracle_pending').length,
  };
  console.log(
    `[parity] summary: ${results.length} fixtures, ${counts.pass} pass, ${counts.fail} fail, ${counts.quarantined} quarantined, ${counts.oracle_pending} oracle_pending`,
  );
  if (counts.fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`[parity] ERROR: ${err.message}`);
  process.exit(1);
});
