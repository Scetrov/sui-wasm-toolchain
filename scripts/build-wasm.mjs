#!/usr/bin/env node
/**
 * Deterministic WASM build pipeline (M1 real-compile-path implementation).
 *
 * Stages (constitution: deterministic reproducibility):
 *   1. Read pinned release metadata from sui-version.json (single source of truth).
 *   2. Clean prior outputs under dist/.
 *   3. Ensure the upstream Sui workspace exists at the pinned commit under
 *      sui-move-wasm/vendor/sui via tarball download + SHA-256 verify + extract.
 *   4. Apply workspace overlay deterministically (insert/prune members, copy
 *      per-version overrides, register stub crates) and write `.overlay-applied`
 *      sentinel containing the overlay hash.
 *   5. Invoke `cargo build --target wasm32-unknown-unknown` for each bundle's
 *      feature set against the patched upstream workspace.
 *   6. Copy the raw `.wasm` artifact into dist/<bundle.outDir>/<bundle.wasmFile>.
 *
 * On any Stage 4 sub-step failure: remove `.overlay-applied` only, leave the
 * broken tree on disk for inspection, and surface a `[build-wasm] stage-4: ...`
 * diagnostic. The next run treats a missing sentinel as a re-vendor trigger.
 */

import {
  readFile,
  writeFile,
  mkdir,
  access,
  rm,
  cp,
  readdir,
  rename,
  stat,
} from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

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

function sha256OfBytes(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function sha256OfFile(path) {
  const buf = await readFile(path);
  return sha256OfBytes(buf);
}

async function walkFiles(dir) {
  const out = [];
  async function rec(p) {
    let entries;
    try {
      entries = await readdir(p, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(p, e.name);
      if (e.isDirectory()) await rec(full);
      else if (e.isFile()) out.push(full);
    }
  }
  await rec(dir);
  return out;
}

// -------- Stage 3: vendor via tarball + SHA-256 --------

async function downloadAndVerifyTarball(commit, expectedSha, destFile) {
  const url = `https://codeload.github.com/MystenLabs/sui/tar.gz/${commit}`;
  console.log(`[build-wasm] stage-3: downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`stage-3: download failed: HTTP ${res.status}`);
  }
  await mkdir(dirname(destFile), { recursive: true });
  const tmpFile = `${destFile}.partial`;
  const sink = createWriteStream(tmpFile);
  await pipeline(Readable.fromWeb(res.body), sink);
  const actualSha = await sha256OfFile(tmpFile);
  if (actualSha !== expectedSha) {
    await rm(tmpFile, { force: true });
    throw new Error(
      `stage-3: tarball SHA-256 mismatch (expected ${expectedSha}, got ${actualSha})`,
    );
  }
  await rename(tmpFile, destFile);
  console.log(`[build-wasm] stage-3: verified SHA-256=${actualSha}`);
}

async function extractTarball(tarballPath, destDir) {
  console.log(
    `[build-wasm] stage-3: extracting ${relative(ROOT, tarballPath)} -> ${relative(ROOT, destDir)}`,
  );
  await mkdir(destDir, { recursive: true });
  // System tar; tarball has single root `sui-<commit>/`, strip it.
  await run('tar', ['-xzf', tarballPath, '-C', destDir, '--strip-components=1']);
}

async function ensureVendoredCheckout(pinned) {
  const vendorDir = join(ROOT, 'sui-move-wasm', 'vendor', 'sui');
  const stamp = join(vendorDir, '.pinned-commit');
  const overlaySentinel = join(vendorDir, '.overlay-applied');
  const expectedSha = pinned.tarball?.sha256;
  if (!expectedSha) {
    throw new Error('stage-3: sui-version.json#tarball.sha256 missing; required for M1 builds');
  }

  const stampMatches =
    (await exists(stamp)) && (await readFile(stamp, 'utf8')).trim() === pinned.commit;
  const sentinelPresent = await exists(overlaySentinel);
  // Per contracts/build-pipeline.md Stage 3: a present pinned-commit + present
  // sentinel is the only signal we can fast-path; missing sentinel means the
  // tree may have been mutated by a half-applied overlay and MUST be
  // re-vendored from scratch before re-overlay.
  if (stampMatches && sentinelPresent) {
    return { vendorDir, overlaySentinel, alreadyVendored: true };
  }

  if (await exists(vendorDir)) {
    console.log(`[build-wasm] stage-3: removing stale vendor tree at ${relative(ROOT, vendorDir)}`);
    await rm(vendorDir, { recursive: true, force: true });
  }
  const tarballPath = join(ROOT, 'sui-move-wasm', 'vendor', `sui-${pinned.commit}.tar.gz`);
  if (!(await exists(tarballPath)) || (await sha256OfFile(tarballPath)) !== expectedSha) {
    await downloadAndVerifyTarball(pinned.commit, expectedSha, tarballPath);
  } else {
    console.log(`[build-wasm] stage-3: re-using cached tarball ${relative(ROOT, tarballPath)}`);
  }
  await extractTarball(tarballPath, vendorDir);
  await writeFile(stamp, pinned.commit + '\n');
  return { vendorDir, overlaySentinel, alreadyVendored: false };
}

// -------- Stage 4: overlay --------

async function computeOverlayHash(pinned, config, overrideDir) {
  const h = createHash('sha256');
  h.update(`commit=${pinned.commit}\n`);
  h.update(`patches=${JSON.stringify(config.patches)}\n`);
  h.update(`stubs=${JSON.stringify(config.stubs)}\n`);
  // Include this script's own hash so changes to overlay/stub-registry logic
  // invalidate the sentinel and force a re-overlay on the next build.
  h.update(`build-wasm.mjs=${await sha256OfFile(__filename)}\n`);
  if (await exists(overrideDir)) {
    const files = await walkFiles(overrideDir);
    for (const f of files) {
      const rel = relative(overrideDir, f);
      const sha = await sha256OfFile(f);
      h.update(`override:${rel}=${sha}\n`);
    }
  }
  // Hash the in-tree sui-move-wasm crate sources so edits to lib.rs / Cargo.toml
  // invalidate the overlay sentinel and force a re-copy on the next build.
  const crateDir = join(ROOT, 'sui-move-wasm');
  const crateSkip = new Set(['vendor', 'target', 'pkg']);
  async function recHash(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.isDirectory() && crateSkip.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) await recHash(full);
      else if (e.isFile()) {
        const rel = relative(crateDir, full);
        const sha = await sha256OfFile(full);
        h.update(`crate:${rel}=${sha}\n`);
      }
    }
  }
  await recHash(crateDir);
  return h.digest('hex');
}

async function patchRootCargoToml(vendorDir, patches) {
  const cargoToml = join(vendorDir, 'Cargo.toml');
  let text = await readFile(cargoToml, 'utf8');
  const wsMatch = text.match(/\[workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]/m);
  if (!wsMatch) {
    throw new Error(
      'stage-4(sub-1): could not locate [workspace] members array in upstream Cargo.toml',
    );
  }
  const original = wsMatch[1];
  const items = original
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((l) => l.replace(/,$/, '').trim())
    .map((l) => l.replace(/^"|"$/g, ''))
    .filter(Boolean);
  const set = new Set(items);
  for (const remove of patches.removeWorkspaceMembers ?? []) set.delete(remove);
  for (const add of patches.workspaceMembers ?? []) set.add(add);
  const sorted = Array.from(set).sort();
  const rendered = sorted.map((m) => `    "${m}",`).join('\n');
  const newBlock = wsMatch[0].replace(original, '\n' + rendered + '\n');
  text = text.replace(wsMatch[0], newBlock);
  await writeFile(cargoToml, text);
  console.log(
    `[build-wasm] stage-4(sub-1+2): rewrote workspace members (${sorted.length} entries; +${
      patches.workspaceMembers?.length ?? 0
    } / -${patches.removeWorkspaceMembers?.length ?? 0})`,
  );
}

async function copyOverrides(overrideDir, vendorDir) {
  if (!(await exists(overrideDir))) {
    console.log(
      `[build-wasm] stage-4(sub-3): no overrides for this version (${relative(
        ROOT,
        overrideDir,
      )} absent)`,
    );
    return;
  }
  const files = await walkFiles(overrideDir);
  for (const src of files) {
    const rel = relative(overrideDir, src);
    const dest = join(vendorDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await cp(src, dest, { force: true });
  }
  console.log(`[build-wasm] stage-4(sub-3): copied ${files.length} override file(s)`);
}

async function copyWasmCrate(vendorDir) {
  const src = join(ROOT, 'sui-move-wasm');
  const dest = join(vendorDir, 'sui-move-wasm');
  const skipDirs = new Set(['vendor', 'target', 'pkg']);
  async function recCopy(s, d) {
    const entries = await readdir(s, { withFileTypes: true });
    for (const e of entries) {
      if (e.isDirectory() && skipDirs.has(e.name)) continue;
      const ss = join(s, e.name);
      const dd = join(d, e.name);
      if (e.isDirectory()) {
        await mkdir(dd, { recursive: true });
        await recCopy(ss, dd);
      } else if (e.isFile()) {
        await cp(ss, dd, { force: true });
      }
    }
  }
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  await recCopy(src, dest);

  // Rewrite the vendored crate's Cargo.toml to consume the upstream
  // workspace's `move-*` paths and shared workspace deps instead of the
  // out-of-tree `vendor/...` placeholders used for rust-analyzer in the
  // source repo.
  const vendoredManifest = join(dest, 'Cargo.toml');
  let manifest = await readFile(vendoredManifest, 'utf8');
  const workspaceInherits = [
    'move-package',
    'move-compiler',
    'move-symbol-pool',
    'move-core-types',
    'move-binary-format',
    'base64',
    'anyhow',
  ];
  for (const name of workspaceInherits) {
    const re = new RegExp(`^${name}\\s*=.*$`, 'm');
    manifest = manifest.replace(re, `${name} = { workspace = true, optional = true }`);
  }
  await writeFile(vendoredManifest, manifest);
  console.log(`[build-wasm] stage-4(sub-1): copied sui-move-wasm crate into vendor tree`);
}

async function registerStubs(vendorDir, stubs) {
  if (!stubs || stubs.length === 0) return;
  // Apply the stub registry to the OUTER root workspace and to any nested
  // workspace manifests (e.g. external-crates/move/Cargo.toml) so that
  // [patch.crates-io] redirects take effect regardless of which workspace
  // resolves a given upstream member's transitive deps.
  const targets = [join(vendorDir, 'Cargo.toml')];
  const innerMoveWs = join(vendorDir, 'external-crates', 'move', 'Cargo.toml');
  if (await exists(innerMoveWs)) targets.push(innerMoveWs);
  for (const cargoToml of targets) {
    let text = await readFile(cargoToml, 'utf8');
    const stubLines = ['# --- BEGIN sui-wasm-toolchain stub registry (Stage 4 sub-4) ---'];
    for (const s of stubs) {
      const stubAbs = join(ROOT, s.stubPath);
      stubLines.push(`${s.crate} = { path = "${stubAbs}" }`);
    }
    stubLines.push('# --- END sui-wasm-toolchain stub registry ---');
    // Cargo allows only one [patch.crates-io] table per manifest. If upstream
    // already declares one, inject our entries inside it (right after the
    // header line) instead of appending a duplicate header.
    const headerRe = /^\[patch\.crates-io\][^\n]*\n/m;
    if (headerRe.test(text)) {
      text = text.replace(headerRe, (m) => m + stubLines.join('\n') + '\n');
    } else {
      text = text + '\n[patch.crates-io]\n' + stubLines.join('\n') + '\n';
    }
    await writeFile(cargoToml, text);
    console.log(
      `[build-wasm] stage-4(sub-4): registered ${stubs.length} stub crate(s) via [patch.crates-io] in ${relative(ROOT, cargoToml)}`,
    );
  }
}

async function applyOverlay(pinned, config, vendorDir, overlaySentinel) {
  const overrideDir = join(ROOT, 'sui-move-wasm', 'overrides', pinned.version);
  const expectedHash = await computeOverlayHash(pinned, config, overrideDir);
  if (await exists(overlaySentinel)) {
    const got = (await readFile(overlaySentinel, 'utf8')).trim();
    if (got === expectedHash) {
      console.log(`[build-wasm] stage-4: overlay already applied (sentinel match)`);
      return;
    }
    // Sentinel hash differs: the upstream tree was mutated by an earlier
    // overlay run and re-applying on top would corrupt it (duplicate keys,
    // double-patched stub registry, etc.). Re-extract from the cached tarball
    // before re-applying.
    await rm(overlaySentinel, { force: true });
    console.log('[build-wasm] stage-4: overlay hash changed; re-extracting upstream tree');
    const tarballPath = join(ROOT, 'sui-move-wasm', 'vendor', `sui-${pinned.commit}.tar.gz`);
    if (!(await exists(tarballPath))) {
      throw new Error(`stage-4: cached tarball missing at ${tarballPath}; cannot re-extract`);
    }
    await rm(vendorDir, { recursive: true, force: true });
    await extractTarball(tarballPath, vendorDir);
    await writeFile(join(vendorDir, '.pinned-commit'), pinned.commit + '\n');
  }
  try {
    await copyWasmCrate(vendorDir);
    await patchRootCargoToml(vendorDir, config.patches);
    await copyOverrides(overrideDir, vendorDir);
    await registerStubs(vendorDir, config.stubs);
    await writeFile(overlaySentinel, expectedHash + '\n');
    console.log(`[build-wasm] stage-4: overlay applied (hash=${expectedHash.slice(0, 12)}…)`);
  } catch (err) {
    // T007 rollback: remove sentinel; leave broken tree for inspection.
    await rm(overlaySentinel, { force: true });
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`stage-4: overlay step failed: ${detail}`);
  }
}

// -------- Stage 5: cargo build per bundle --------

async function ensureVendoredTool(binary) {
  const path = join(ROOT, binary);
  if (!(await exists(path))) {
    console.warn(
      `[build-wasm] vendored tool optional for M1: ${binary} (post-processing is M2; raw .wasm is sufficient).`,
    );
  }
  return path;
}

const DISALLOWED_NATIVE_DEPS = new Set([
  'rocksdb',
  'librocksdb-sys',
  'tokio-rustls',
  'native-tls',
  'openssl-sys',
  'fastcrypto-zkp',
  'mio',
  'tonic',
  'reqwest',
]);

function detectDisallowedNativeDep(stderr) {
  // FR-013: surface a stub-registry-pointing diagnostic when cargo failed
  // because of a known disallowed native dep. Only trigger on hallmarks of
  // dependency-resolution / linker failures so we don't shadow ordinary Rust
  // compile errors that merely happen to mention a stubbed crate name (e.g.
  // the `[patch.crates-io]` block we just inserted).
  const looksLikeDepFailure =
    /failed to select a version|failed to resolve|could not find native static library|undefined reference to|cannot find -l|linking with `cc` failed/i.test(
      stderr,
    );
  if (!looksLikeDepFailure) return null;
  for (const crate of DISALLOWED_NATIVE_DEPS) {
    const re = new RegExp(`\\b${crate.replace(/-/g, '[-_]')}\\b`, 'i');
    if (re.test(stderr)) return crate;
  }
  return null;
}

async function buildBundle(name, bundle, env, vendorDir, config) {
  const outDir = join(ROOT, bundle.outDir);
  await mkdir(outDir, { recursive: true });
  const features = bundle.features.join(',');
  console.log(`[build-wasm] stage-5: building \`${name}\` bundle (features: ${features})…`);
  // Capture stderr so we can produce the FR-013 diagnostic on failure.
  const stderrChunks = [];
  await new Promise((resolve, reject) => {
    const child = spawn(
      'cargo',
      [
        'build',
        '--manifest-path',
        join(vendorDir, 'sui-move-wasm', 'Cargo.toml'),
        '--release',
        '--target',
        'wasm32-unknown-unknown',
        '--no-default-features',
        '--features',
        features,
      ],
      { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['inherit', 'inherit', 'pipe'] },
    );
    child.stderr.on('data', (b) => {
      process.stderr.write(b);
      stderrChunks.push(b);
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else {
        const stderr = Buffer.concat(stderrChunks).toString('utf8');
        const offending = detectDisallowedNativeDep(stderr);
        if (offending) {
          reject(
            new Error(
              `stage-5: disallowed native dep: ${offending}; add a stub under scripts/stubs/${offending}/ and register it in scripts/build-config.json#stubs`,
            ),
          );
        } else {
          reject(new Error(`stage-5: cargo build exited ${code}`));
        }
      }
    });
    child.on('error', reject);
  });
  const wasmIn = join(
    vendorDir,
    'target',
    'wasm32-unknown-unknown',
    'release',
    'sui_move_wasm.wasm',
  );
  if (await exists(wasmIn)) {
    const wasmOut = join(outDir, bundle.wasmFile);
    // Prefer wasm-bindgen post-processing when the CLI is available so the
    // raw `.wasm` plus the generated JS shim land together. wasm-bindgen
    // names outputs `<stem>.js` + `<stem>_bg.wasm`; we rename to match the
    // bundle's configured wasm filename so the loader picks them up.
    const stemTarget = bundle.wasmFile.replace(/_bg\.wasm$/, '');
    const wasmBindgenBin = join(ROOT, config.vendoredTools.wasmBindgen.binary);
    const bindgen = spawnSync(
      wasmBindgenBin,
      ['--target', 'web', '--out-dir', outDir, '--out-name', stemTarget, '--no-typescript', wasmIn],
      { stdio: ['inherit', 'inherit', 'pipe'], encoding: 'utf8' },
    );
    if (bindgen.error || bindgen.status !== 0) {
      console.warn(
        `[build-wasm] stage-6: wasm-bindgen unavailable or failed (${
          bindgen.error?.code ?? bindgen.status
        }); falling back to raw .wasm copy. Smoke tests requiring the JS shim will not run.`,
      );
      const bytes = await readFile(wasmIn);
      await writeFile(wasmOut, bytes);
      console.log(
        `[build-wasm] stage-6: -> ${relative(ROOT, wasmOut)} (${bytes.byteLength} bytes, raw)`,
      );
    } else {
      const sizes = await stat(wasmOut)
        .then((s) => s.size)
        .catch(() => 0);
      console.log(
        `[build-wasm] stage-6: wasm-bindgen -> ${relative(
          ROOT,
          wasmOut,
        )} (${sizes} bytes) + ${stemTarget}.js`,
      );
    }
  } else {
    throw new Error(`stage-6: cargo did not produce ${wasmIn}`);
  }
}

// -------- T004: rust-toolchain diagnostic --------

function logRustToolchain(vendorDir) {
  const candidates = [
    join(vendorDir, 'rust-toolchain.toml'),
    join(vendorDir, 'rust-toolchain'),
    join(ROOT, 'rust-toolchain.toml'),
    join(ROOT, 'rust-toolchain'),
  ];
  for (const candidate of candidates) {
    try {
      const text = readFileSync(candidate, 'utf8');
      console.log(
        `[build-wasm] toolchain: ${relative(ROOT, candidate)}: ${text.trim().split('\n').join(' | ')}`,
      );
      return;
    } catch {
      /* continue */
    }
  }
  const r = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
  if (r.status === 0) {
    console.log(`[build-wasm] toolchain: host rustc -> ${r.stdout.trim()}`);
  } else {
    console.warn('[build-wasm] toolchain: no rust-toolchain.toml found and rustc not callable');
  }
}

// -------- main --------

async function main() {
  const pinned = await readJson(join(ROOT, 'sui-version.json'));
  const config = await readJson(join(ROOT, 'scripts/build-config.json'));
  console.log(
    `[build-wasm] stage-1: pinned Sui ${pinned.version} (commit ${pinned.commit}, tag ${pinned.tag})`,
  );

  const bundles = Object.entries(config.bundles);
  const targets = process.argv.slice(2);
  const selected = targets.length > 0 ? bundles.filter(([n]) => targets.includes(n)) : bundles;
  if (selected.length === 0) {
    throw new Error(`No matching bundle(s) for: ${targets.join(', ')}`);
  }

  for (const [, bundle] of selected) {
    await rm(join(ROOT, bundle.outDir), { recursive: true, force: true });
  }
  console.log('[build-wasm] stage-2: cleaned prior dist outputs');

  const { vendorDir, overlaySentinel } = await ensureVendoredCheckout(pinned);
  logRustToolchain(vendorDir);
  await applyOverlay(pinned, config, vendorDir, overlaySentinel);

  for (const tool of Object.values(config.vendoredTools)) {
    await ensureVendoredTool(tool.binary);
  }

  const env = {
    PATH: `${join(ROOT, 'local-bin/bin')}:${process.env.PATH ?? ''}`,
    SUI_PINNED_COMMIT: pinned.commit,
    SUI_PINNED_VERSION: pinned.version,
  };

  for (const [name, bundle] of selected) {
    await buildBundle(name, bundle, env, vendorDir, config);
  }
}

main().catch((err) => {
  console.error(`[build-wasm] FAIL: ${err.message}`);
  process.exit(1);
});
