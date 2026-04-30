#!/usr/bin/env node
/**
 * Sui WASM toolchain parity harness.
 *
 * Compares WASM build output against the pinned upstream Sui CLI oracle for each
 * fixture under test/integration/fixtures/. Cached CLI dumps live alongside each
 * fixture as `expected.<sui-version>.json` and are reused when the pinned version
 * has not advanced, keeping PR feedback fast (research decision 5).
 *
 * Comparison checks (US1 + US2 + US3):
 *   - module bytes (base64) and order
 *   - dependency identifiers and order
 *   - 32-byte package digest
 *   - Move.lock V4 text (byte-for-byte)
 *   - bundle-size budget (delegated to scripts/check-bundle-size.mjs)
 *   - quarantine reasons present on any skipped fixture
 *
 * Environment variables: see CLI_PIPELINE.md.
 */

import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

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

function runCli(cliPath, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cliPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    child.stdout.on('data', (b) => stdout.push(b));
    child.stderr.on('data', (b) => stderr.push(b));
    child.on('exit', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString('utf8'));
      } else {
        reject(new Error(`sui CLI failed (${code}): ${Buffer.concat(stderr).toString('utf8')}`));
      }
    });
    child.on('error', reject);
  });
}

async function loadOrCaptureCliOracle(fixture, pinned, cliPath) {
  const cacheFile = join(fixture.path, `expected.${pinned.version}.json`);
  if (existsSync(cacheFile)) {
    return readJson(cacheFile);
  }
  if (!cliPath) {
    throw new Error(
      `No cached CLI dump for ${fixture.class}/${fixture.name} at version ${pinned.version}, and SUI_CLI is not set. Cannot establish oracle.`,
    );
  }
  const dump = await runCli(
    cliPath,
    ['move', 'build', '--dump-bytecode-as-base64', '--path', fixture.path],
    fixture.path,
  );
  const parsed = JSON.parse(dump);
  await writeFile(cacheFile, JSON.stringify(parsed, null, 2) + '\n');
  return parsed;
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function compareFixture(fixture, pinned, opts) {
  if (fixture.config.skipCliParity) {
    if (!fixture.config.blocker) {
      throw new Error(`Quarantined fixture ${fixture.class}/${fixture.name} missing blocker text.`);
    }
    console.log(`[parity] QUARANTINE ${fixture.class}/${fixture.name}: ${fixture.config.blocker}`);
    return { fixture, status: 'quarantine' };
  }

  const oracle = await loadOrCaptureCliOracle(fixture, pinned, opts.cliPath);
  const actual = await runFixtureViaWasm(fixture, opts.bundle);

  const failures = [];
  if (!arraysEqual(actual.modules, oracle.modules)) failures.push('modules');
  if (!arraysEqual(actual.dependencies, oracle.dependencies)) failures.push('dependencies');
  if (actual.digest !== oracle.digest) failures.push('digest');
  if ((actual.moveLock ?? '') !== (oracle.moveLock ?? '')) failures.push('moveLock');

  if (failures.length > 0) {
    console.error(`[parity] FAIL ${fixture.class}/${fixture.name}: ${failures.join(', ')}`);
    if (opts.artifactDir) {
      await mkdir(opts.artifactDir, { recursive: true });
      await writeFile(
        join(opts.artifactDir, `${fixture.class}-${fixture.name}.json`),
        JSON.stringify({ failures, actual, oracle }, null, 2),
      );
    }
    return { fixture, status: 'fail', failures };
  }
  console.log(`[parity] OK   ${fixture.class}/${fixture.name}`);
  return { fixture, status: 'pass' };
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
    cliPath: process.env.SUI_CLI,
    artifactDir: process.env.PARITY_ARTIFACT_DIR,
  };
  const results = [];
  for (const fx of fixtures) {
    results.push(await compareFixture(fx, pinned, opts));
  }
  const failed = results.filter((r) => r.status === 'fail');
  console.log(
    `[parity] summary: ${results.length} fixtures, ${results.filter((r) => r.status === 'pass').length} pass, ${failed.length} fail, ${results.filter((r) => r.status === 'quarantine').length} quarantine`,
  );
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`[parity] ERROR: ${err.message}`);
  process.exit(1);
});
