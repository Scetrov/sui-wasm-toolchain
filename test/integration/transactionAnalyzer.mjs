/**
 * Bridge between the parity harness and the public WASM build path. Loads the
 * requested bundle from dist/ and runs `buildMovePackage` against the fixture's
 * file map, returning the canonical comparison shape.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';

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
  return {
    modules: result.modules,
    dependencies: result.dependencies,
    digest: result.digest,
    moveLock: result.moveLock,
  };
}
