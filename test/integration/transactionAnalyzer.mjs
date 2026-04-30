/**
 * Bridge between the parity harness and the public WASM build path. Loads the
 * requested bundle from dist/ and runs `buildMovePackage` against the fixture's
 * file map, returning the canonical comparison shape.
 *
 * Also provides `--capture-oracle <fixturePath>` (M1 task T021): runs the
 * pinned `sui` CLI against the supplied fixture, normalizes the dump to the
 * `expected.<version>.json` shape (modules base64, dependencies hex lowercase,
 * digest 64-char lowercase hex), and writes the file atomically alongside the
 * fixture. The fidelity harness picks it up automatically on the next run
 * (M1 task T020 invokes this flag for the nautilus/hello-move fixture).
 */

import { readFile, readdir, stat, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

async function loadBundle(bundle) {
  const entry = bundle === 'full' ? '../../dist/full/index.js' : '../../dist/lite/index.js';
  const url = new URL(entry, import.meta.url);
  if (!existsSync(url)) {
    throw new Error(
      `WASM bundle not built at ${url.pathname}. Run \`pnpm build\` before invoking the parity harness.`,
    );
  }
  return import(url);
}

async function loadFixtureFiles(fixturePath) {
  const out = {};
  async function walk(dir) {
    for (const entry of await readdir(dir)) {
      const p = join(dir, entry);
      const s = await stat(p);
      if (s.isDirectory()) {
        if (entry === 'build' || entry.startsWith('.')) continue;
        await walk(p);
      } else {
        const rel = relative(fixturePath, p).split('\\').join('/');
        if (rel === 'fixture.json') continue;
        if (rel.startsWith('expected.')) continue;
        out[rel] = await readFile(p, 'utf8');
      }
    }
  }
  await walk(fixturePath);
  return out;
}

export async function runFixtureViaWasm(fixture, bundle) {
  const mod = await loadBundle(bundle);
  await mod.initMoveCompiler({ bundle });
  const files = await loadFixtureFiles(fixture.path);
  const opts = {
    files,
    environment: fixture.config.environment ?? 'mainnet',
  };
  if (typeof files['Move.lock'] === 'string') opts.moveLock = files['Move.lock'];
  if (process.env.GITHUB_TOKEN) opts.githubToken = process.env.GITHUB_TOKEN;
  if (process.env.MVR_ENDPOINT) opts.mvrEndpoint = process.env.MVR_ENDPOINT;
  const result = await mod.buildMovePackage(opts);
  // When the resolver detects no lock changes, `result.moveLock` is undefined
  // (no regeneration). The CLI parity oracle, however, captures the on-disk
  // Move.lock byte-for-byte. Fall back to the input lock so the harness can
  // diff against the oracle without spuriously reporting `moveLock` drift.
  const moveLock = result.moveLock ?? files['Move.lock'];
  return {
    modules: result.modules,
    dependencies: result.dependencies,
    digest: result.digest,
    moveLock,
  };
}

// ---------- CLI oracle capture (M1 T021) ----------

const HEX_RE = /^[0-9a-f]{64}$/;

function normalizeDigest(raw) {
  // sui CLI emits `digest` as a 32-byte array of integers in JSON dump output.
  // Normalize to a 64-char lowercase hex string for `expected.<version>.json`.
  if (Array.isArray(raw)) {
    if (raw.length !== 32) {
      throw new Error(`[capture-oracle] CLI digest array has length ${raw.length}, expected 32`);
    }
    return raw
      .map((b) => {
        if (!Number.isInteger(b) || b < 0 || b > 255) {
          throw new Error(`[capture-oracle] CLI digest contains non-byte value: ${b}`);
        }
        return b.toString(16).padStart(2, '0');
      })
      .join('');
  }
  if (typeof raw === 'string') {
    const lowered = raw.replace(/^0x/i, '').toLowerCase();
    if (!HEX_RE.test(lowered)) {
      throw new Error(`[capture-oracle] CLI digest string is not 32-byte hex: ${raw}`);
    }
    return lowered;
  }
  throw new Error(`[capture-oracle] unsupported CLI digest shape: ${typeof raw}`);
}

function normalizeDependencies(raw) {
  if (!Array.isArray(raw)) {
    throw new Error('[capture-oracle] CLI dependencies field is not an array');
  }
  return raw.map((d) => {
    if (typeof d !== 'string') {
      throw new Error(`[capture-oracle] CLI dependency entry is not a string: ${d}`);
    }
    // CLI emits `0x...` 32-byte hex; preserve that shape (lowercase) so
    // downstream byte-for-byte comparison against WASM output is unambiguous.
    const stripped = d.replace(/^0x/i, '').toLowerCase();
    if (!HEX_RE.test(stripped)) {
      throw new Error(`[capture-oracle] CLI dependency is not 32-byte hex: ${d}`);
    }
    return `0x${stripped}`;
  });
}

function normalizeModules(raw) {
  if (!Array.isArray(raw)) {
    throw new Error('[capture-oracle] CLI modules field is not an array');
  }
  return raw.map((m) => {
    if (typeof m !== 'string') {
      throw new Error(`[capture-oracle] CLI module entry is not a base64 string`);
    }
    return m;
  });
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
        resolve({
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
        });
      } else {
        reject(
          new Error(
            `[capture-oracle] sui CLI exited ${code}: ${Buffer.concat(stderr).toString('utf8')}`,
          ),
        );
      }
    });
    child.on('error', reject);
  });
}

async function readFixtureConfig(fixturePath) {
  const cfgPath = join(fixturePath, 'fixture.json');
  if (!existsSync(cfgPath)) {
    throw new Error(`[capture-oracle] no fixture.json under ${fixturePath}`);
  }
  return JSON.parse(await readFile(cfgPath, 'utf8'));
}

async function captureOracle(fixturePath) {
  const HARNESS_DIR = dirname(fileURLToPath(import.meta.url));
  const ROOT = join(HARNESS_DIR, '..', '..');
  const pinned = JSON.parse(await readFile(join(ROOT, 'sui-version.json'), 'utf8'));

  const cli = process.env.SUI_CLI ?? 'sui';
  const config = await readFixtureConfig(fixturePath);
  const env = config.environment ?? 'mainnet';

  // Sanity-check the CLI matches the pinned commit; emit a warning otherwise.
  try {
    const ver = await runCli(cli, ['--version'], ROOT);
    if (!ver.stdout.includes(pinned.commit.slice(0, 12))) {
      console.warn(
        `[capture-oracle] WARN sui CLI version output does not contain pinned commit prefix ${pinned.commit.slice(0, 12)}: ${ver.stdout.trim()}`,
      );
    }
  } catch (err) {
    throw new Error(`[capture-oracle] failed to invoke sui CLI at "${cli}": ${err.message}`);
  }

  const { stdout } = await runCli(
    cli,
    ['move', 'build', '--dump-bytecode-as-base64', '--no-tree-shaking', '-e', env],
    fixturePath,
  );

  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`[capture-oracle] sui CLI dump is not valid JSON: ${err.message}`);
  }

  const oracle = {
    version: pinned.version,
    commit: pinned.commit,
    environment: env,
    capturedAt: new Date().toISOString(),
    modules: normalizeModules(parsed.modules),
    dependencies: normalizeDependencies(parsed.dependencies),
    digest: normalizeDigest(parsed.digest),
  };

  // Optionally include the on-disk Move.lock the CLI just regenerated so the
  // parity harness can diff lockfile text byte-for-byte when present.
  const lockPath = join(fixturePath, 'Move.lock');
  if (existsSync(lockPath)) {
    oracle.moveLock = await readFile(lockPath, 'utf8');
  }

  const outPath = join(fixturePath, `expected.${pinned.version}.json`);
  const tmpPath = `${outPath}.tmp`;
  await writeFile(tmpPath, JSON.stringify(oracle, null, 2) + '\n');
  await rename(tmpPath, outPath);

  console.log(`[capture-oracle] wrote ${relative(ROOT, outPath)}`);
  console.log(
    `[capture-oracle] modules=${oracle.modules.length} dependencies=${oracle.dependencies.length} digest=${oracle.digest}`,
  );
  return outPath;
}

async function mainCli() {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf('--capture-oracle');
  if (idx === -1) {
    console.error(
      'usage: node test/integration/transactionAnalyzer.mjs --capture-oracle <fixturePath>',
    );
    process.exit(2);
  }
  const fixturePath = argv[idx + 1];
  if (!fixturePath) {
    console.error('[capture-oracle] missing fixture path argument');
    process.exit(2);
  }
  await captureOracle(fixturePath);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mainCli().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
