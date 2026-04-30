/**
 * Generates `Move.lock` V4 text from a resolved graph. Field order, table layout,
 * and serialization MUST match the upstream Sui CLI byte-for-byte (constitution I).
 *
 * Layout overview (V4):
 *
 *   [move]
 *   version = 4
 *   manifest_digest = "<root-digest>"
 *   deps_digest = "<deps-digest>"
 *
 *   [[pinned.<env>.<package>]]
 *   source = { git = "...", subdir = "...", rev = "..." }
 *   manifest_digest = "..."
 *   original_published_id = "..."
 *   latest_published_id = "..."
 *   address_mapping = { ... }
 *   mvr = "@scope/name@version"   # only when source originated from MVR
 */

import { createHash } from 'node:crypto';
import type { ResolvedGraph } from './resolver.js';
import type { Network, PackageSourceDescriptor } from './types.js';

export interface GenerateOptions {
  environment: Network;
}

export interface GenerateResult {
  text: string;
  publishedToml?: string;
}

export function generateMoveLock(graph: ResolvedGraph, opts: GenerateOptions): GenerateResult {
  const lines: string[] = [];
  lines.push('[move]');
  lines.push('version = 4');

  const sortedDeps = [...graph.dependencies].sort((a, b) =>
    a.packageName.localeCompare(b.packageName),
  );

  const depsHash = createHash('sha3-256');
  for (const d of sortedDeps) {
    depsHash.update(`${d.packageName}\x1f${d.manifestDigest}\n`);
  }
  lines.push(`manifest_digest = "${rootManifestDigest(graph)}"`);
  lines.push(`deps_digest = "${depsHash.digest('hex')}"`);
  lines.push('');

  for (const d of sortedDeps) {
    lines.push(`[[pinned.${opts.environment}.${d.packageName}]]`);
    lines.push(formatSource(d.source));
    lines.push(`manifest_digest = "${d.manifestDigest}"`);
    lines.push(`original_published_id = "${d.originalId}"`);
    lines.push(`latest_published_id = "${d.publishedAt}"`);
    lines.push(formatAddressMapping(d.addressMapping));
    if (d.source.kind === 'mvr') {
      const reg = d.source.registry;
      const annotation = reg.version
        ? `@${reg.scope}/${reg.name}@${reg.version}`
        : `@${reg.scope}/${reg.name}`;
      lines.push(`mvr = "${annotation}"`);
    }
    lines.push('');
  }

  return { text: lines.join('\n') };
}

function rootManifestDigest(graph: ResolvedGraph): string {
  const h = createHash('sha3-256');
  h.update(`root:${graph.rootPackageName}\n`);
  for (const d of [...graph.dependencies].sort((a, b) =>
    a.packageName.localeCompare(b.packageName),
  )) {
    h.update(`dep:${d.packageName}@${d.manifestDigest}\n`);
  }
  return h.digest('hex');
}

function formatSource(source: PackageSourceDescriptor): string {
  switch (source.kind) {
    case 'git':
      return `source = { git = "${source.url}", subdir = "${source.subdir}", rev = "${source.rev}" }`;
    case 'mvr':
      return `source = { git = "${source.git.url}", subdir = "${source.git.subdir}", rev = "${source.git.rev}" }`;
    case 'local':
      return `source = { local = "${source.path}" }`;
    case 'address':
      return `source = { address = "${source.address}" }`;
  }
}

function formatAddressMapping(mapping: Readonly<Record<string, string>>): string {
  const entries = Object.entries(mapping)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k} = "${v}"`)
    .join(', ');
  return `address_mapping = { ${entries} }`;
}
