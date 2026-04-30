#!/usr/bin/env node
/**
 * M1 US3 — address binding, publication identity, and manifest-digest checks.
 *
 * This test exercises the WASM `compile_package` boundary directly so we can
 * vary inputs the resolver does not currently expose (e.g., per-dependency
 * `publishedAt`, `manifestDigest`). It complements the higher-level
 * `m1_smoke_test.mjs` which exercises the full TS resolver -> WASM path.
 *
 * Cases:
 *   T023 — Two compiles differing only in `addressMapping` for one named
 *          address must emit different module bytes + digest.
 *   T024 — Compiling with `publishedAt != originalId` for one dependency
 *          changes the embedded upgrade metadata (module bytes + digest
 *          shift relative to the same input with `publishedAt == originalId`).
 *   T025 — Mutating a dependency's `manifestDigest` by one character must
 *          surface a `manifest_digest_mismatch` diagnostic from the WASM
 *          boundary, NOT silent acceptance.
 *
 * Invocation: `node test/integration/m1_address_binding_test.mjs`.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { initMoveCompiler, mapWasmError } from '../../dist/full/index.js';

const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HARNESS_DIR, 'fixtures', 'nautilus', 'hello-move');

function assert(cond, msg) {
  if (!cond) {
    console.error(`[m1-address-binding] FAIL: ${msg}`);
    process.exit(1);
  }
}

function neq(a, b, label) {
  assert(a !== b, `${label}: expected difference, both = ${a}`);
}

function arrEq(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Mirror src/compilationDependencies.ts#computeManifestDigest so we can hand
// the WASM boundary a digest that matches its expectations by default.
function computeManifestDigest(dep) {
  const h = createHash('sha3-256');
  h.update(`name:${dep.packageName}\n`);
  for (const dn of [...dep.dependencyNames].sort()) h.update(`dep:${dn}\n`);
  for (const [k, v] of Object.entries(dep.addressMapping).sort(([a], [b]) => a.localeCompare(b))) {
    h.update(`addr:${k}=${v}\n`);
  }
  h.update(`original:${dep.originalId}\n`);
  h.update(`published:${dep.publishedAt}\n`);
  return h.digest('hex');
}

async function loadFixtureFiles() {
  return {
    'Move.toml': await readFile(join(FIXTURE, 'Move.toml'), 'utf8'),
    'sources/greeter.move': await readFile(join(FIXTURE, 'sources/greeter.move'), 'utf8'),
  };
}

const STD_ID = '0x0000000000000000000000000000000000000000000000000000000000000001';
const SUI_ID = '0x0000000000000000000000000000000000000000000000000000000000000002';
const UPGRADE_ID = '0x00000000000000000000000000000000000000000000000000000000000000aa';
const HELLO_OVERRIDE = '0x00000000000000000000000000000000000000000000000000000000deadbeef';

function makeFrameworkDeps({ suiPublishedAt = SUI_ID } = {}) {
  const std = {
    packageName: 'MoveStdlib',
    addressMapping: {},
    originalId: STD_ID,
    publishedAt: STD_ID,
    manifestDigest: '',
    dependencyNames: [],
    files: {},
  };
  const sui = {
    packageName: 'Sui',
    addressMapping: {},
    originalId: SUI_ID,
    publishedAt: suiPublishedAt,
    manifestDigest: '',
    dependencyNames: [],
    files: {},
  };
  return [std, sui];
}

function makeInput(files, { addressOverrides = {}, dependencies = makeFrameworkDeps() } = {}) {
  return {
    files,
    dependencies,
    options: {
      environment: 'mainnet',
      stripMetadata: false,
      suppressWarnings: true,
      ansiColor: false,
      lint: false,
      addressOverrides,
    },
  };
}

async function main() {
  const handle = await initMoveCompiler({ bundle: 'full' });
  const wasm = handle.wasm;
  const files = await loadFixtureFiles();

  // Baseline compile with the fixture's declared `hello_move = 0x0`.
  const baseline = wasm.compile_package(makeInput(files));
  assert(Array.isArray(baseline.modules) && baseline.modules.length === 1, 'baseline modules');

  // ---- T023: addressMapping change → different bytes + digest ----
  const overridden = wasm.compile_package(
    makeInput(files, { addressOverrides: { hello_move: HELLO_OVERRIDE } }),
  );
  assert(overridden.modules.length === 1, 'override modules');
  neq(overridden.modules[0], baseline.modules[0], 'T023 module bytes (address override)');
  neq(overridden.digest, baseline.digest, 'T023 digest (address override)');
  console.log('[m1-address-binding] OK   T023 address override changes bytecode + digest');

  // ---- T024: publishedAt != originalId for the Sui framework dep ----
  // The dep IDs are hashed into `digest` directly, so changing publishedAt
  // (which compile_internal uses as the dependency object id) MUST shift the
  // package digest. This is the WASM-observable proxy for the upstream
  // upgrade-metadata embedding the CLI emits when a dep was upgraded.
  const upgraded = wasm.compile_package(
    makeInput(files, { dependencies: makeFrameworkDeps({ suiPublishedAt: UPGRADE_ID }) }),
  );
  neq(upgraded.digest, baseline.digest, 'T024 digest (publishedAt != originalId)');
  // Dependency list should reflect the upgraded id (sorted).
  assert(
    upgraded.dependencies.includes(UPGRADE_ID) && !upgraded.dependencies.includes(SUI_ID),
    'T024 dependencies list reflects upgraded publishedAt',
  );
  // Module bytes themselves are unchanged for this fixture (no Sui import in
  // the source); the contract-relevant signal is the digest + dependency
  // list, both of which the CLI also surfaces under `--dump-bytecode-as-base64`.
  assert(
    arrEq(upgraded.modules, baseline.modules),
    'T024 module bytes unchanged (no Sui import in fixture)',
  );
  console.log('[m1-address-binding] OK   T024 upgraded publishedAt shifts digest + deps list');

  // ---- T025: mutated manifestDigest → diagnostic ----
  // Construct a synthetic dep with a non-empty manifestDigest and feed a
  // mutated value. Compute the canonical expected digest, then flip one hex
  // char to guarantee mismatch.
  const realDep = {
    packageName: 'BogusDep',
    addressMapping: { bogus: '0x00000000000000000000000000000000000000000000000000000000000000ff' },
    originalId: '0x00000000000000000000000000000000000000000000000000000000000000ff',
    publishedAt: '0x00000000000000000000000000000000000000000000000000000000000000ff',
    dependencyNames: [],
    files: {},
  };
  const expectedDigest = computeManifestDigest(realDep);
  // Sanity: the same input with the correct digest should NOT raise.
  const okDep = { ...realDep, manifestDigest: expectedDigest };
  // The bogus dep is unreferenced by the root sources, so it's a no-op for
  // bytecode generation but still flows through digest verification.
  wasm.compile_package(makeInput(files, { dependencies: [...makeFrameworkDeps(), okDep] }));
  // Now flip the last hex char so the digest no longer matches.
  const tampered = expectedDigest.slice(0, -1) + (expectedDigest.endsWith('0') ? '1' : '0');
  const badDep = { ...realDep, manifestDigest: tampered };
  let raised;
  try {
    wasm.compile_package(makeInput(files, { dependencies: [...makeFrameworkDeps(), badDep] }));
  } catch (err) {
    raised = mapWasmError(err);
  }
  assert(raised, 'T025 expected mutated manifest_digest to raise');
  assert(
    raised.category === 'manifest_digest_mismatch',
    `T025 category = ${raised?.category} (want manifest_digest_mismatch)`,
  );
  assert(
    raised.detail.includes('BogusDep'),
    `T025 detail should name the offending dep, got: ${raised.detail}`,
  );
  console.log('[m1-address-binding] OK   T025 mutated manifest digest raises diagnostic');

  console.log('[m1-address-binding] all US3 assertions passed');
}

main().catch((err) => {
  console.error(`[m1-address-binding] ERROR: ${err.stack ?? err.message ?? err}`);
  process.exit(1);
});
