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

export function buildCompilationDependencies(
  graph: ResolvedGraph,
): readonly Omit<ResolvedDependency, 'source'>[] {
  return graph.dependencies.map((d) => {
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
