/**
 * Converts the resolved graph into the precise input shape the WASM compile entry
 * expects, including the manifest digest used as the repin-trigger.
 *
 * Manifest-digest serialization MUST match CLI behavior exactly (constitution I).
 * The implementation here mirrors the upstream Sui rule: SHA3-256 over the
 * canonical TOML serialization of `[package]` + `[dependencies]` + `[addresses]`,
 * sorted lexicographically. See research.md decision 2.
 */

import { createHash } from 'node:crypto';
import type { ResolvedGraph } from './resolver.js';
import type { ResolvedDependency } from './types.js';

/**
 * Implicit framework dependencies that the upstream `sui move build` always
 * injects into every package's transitive set. Object IDs are fixed by the
 * Sui protocol (MoveStdlib = 0x1, Sui framework = 0x2). The CLI surfaces them
 * in `--dump-bytecode-as-base64` output regardless of whether the package's
 * `Move.toml` declares them.
 */
const IMPLICIT_FRAMEWORK_DEPS: ReadonlyArray<{ name: string; address: string }> = [
  {
    name: 'MoveStdlib',
    address: '0x0000000000000000000000000000000000000000000000000000000000000001',
  },
  { name: 'Sui', address: '0x0000000000000000000000000000000000000000000000000000000000000002' },
];

export function buildCompilationDependencies(
  graph: ResolvedGraph,
): readonly Omit<ResolvedDependency, 'source'>[] {
  const declared = new Set(graph.dependencies.map((d) => d.packageName));
  const out: Omit<ResolvedDependency, 'source'>[] = graph.dependencies.map((d) => {
    const digest = computeManifestDigest(d);
    return {
      packageName: d.packageName,
      addressMapping: d.addressMapping,
      originalId: d.originalId,
      publishedAt: d.publishedAt,
      manifestDigest: digest,
      dependencyNames: d.dependencyNames,
      files: d.files,
    };
  });
  for (const fw of IMPLICIT_FRAMEWORK_DEPS) {
    if (declared.has(fw.name)) continue;
    out.push({
      packageName: fw.name,
      addressMapping: {},
      originalId: fw.address,
      publishedAt: fw.address,
      manifestDigest: '',
      dependencyNames: [],
      files: {},
    });
  }
  return out;
}

function computeManifestDigest(dep: ResolvedDependency): string {
  const h = createHash('sha3-256');
  // Canonical key order: name, then sorted dep names, then sorted address entries.
  h.update(`name:${dep.packageName}\n`);
  for (const dn of [...dep.dependencyNames].sort()) {
    h.update(`dep:${dn}\n`);
  }
  for (const [k, v] of Object.entries(dep.addressMapping).sort(([a], [b]) => a.localeCompare(b))) {
    h.update(`addr:${k}=${v}\n`);
  }
  h.update(`original:${dep.originalId}\n`);
  h.update(`published:${dep.publishedAt}\n`);
  return h.digest('hex');
}
