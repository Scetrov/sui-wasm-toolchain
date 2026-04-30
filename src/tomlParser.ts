/**
 * Filesystem-free TOML parser tuned for `Move.toml`. Implementation delegates to
 * `@iarna/toml` for the heavy lifting and applies Move-specific normalization.
 *
 * The parser intentionally does not perform IO; it only operates on supplied text.
 */

import TOML from '@iarna/toml';

export interface MoveTomlPackage {
  readonly name: string;
  readonly version?: string;
  readonly editionRaw?: string;
  readonly publishedAt?: string;
  readonly authors?: readonly string[];
}

export interface MoveTomlDependency {
  /** Logical dependency name (table key under `[dependencies]`). */
  readonly name: string;
  /** Raw TOML value, after structure parsing (one of the variants below). */
  readonly raw: Record<string, unknown>;
  /** Parsed kind. */
  readonly kind: 'git' | 'local' | 'address' | 'mvr';
}

export interface MoveTomlAddresses {
  readonly [name: string]: string;
}

export interface ParsedMoveToml {
  readonly package: MoveTomlPackage;
  readonly dependencies: readonly MoveTomlDependency[];
  readonly addresses: MoveTomlAddresses;
  /** Raw `[r.mvr]` resolver block, if present. */
  readonly mvrResolver?: { readonly network?: string; readonly endpoint?: string };
  /** All other top-level tables, preserved for round-tripping. */
  readonly extras: Readonly<Record<string, unknown>>;
}

export function parseMoveToml(text: string): ParsedMoveToml {
  const data = TOML.parse(text) as Record<string, unknown>;

  const pkgRaw = (data['package'] ?? {}) as Record<string, unknown>;
  if (typeof pkgRaw['name'] !== 'string') {
    throw new Error('Move.toml: [package] table must define a string `name`.');
  }
  const pkg: MoveTomlPackage = {
    name: pkgRaw['name'],
    ...(typeof pkgRaw['version'] === 'string' ? { version: pkgRaw['version'] } : {}),
    ...(typeof pkgRaw['edition'] === 'string' ? { editionRaw: pkgRaw['edition'] } : {}),
    ...(typeof pkgRaw['published-at'] === 'string' ? { publishedAt: pkgRaw['published-at'] } : {}),
    ...(Array.isArray(pkgRaw['authors'])
      ? {
          authors: (pkgRaw['authors'] as unknown[]).filter(
            (a): a is string => typeof a === 'string',
          ),
        }
      : {}),
  };

  const depsRaw = (data['dependencies'] ?? {}) as Record<string, unknown>;
  const dependencies: MoveTomlDependency[] = [];
  for (const [name, value] of Object.entries(depsRaw)) {
    if (typeof value !== 'object' || value === null) {
      throw new Error(`Move.toml: dependency ${name} must be a table.`);
    }
    const raw = value as Record<string, unknown>;
    const kind = classifyDependency(raw);
    dependencies.push({ name, raw, kind });
  }

  const addresses = (data['addresses'] ?? {}) as Record<string, unknown> as MoveTomlAddresses;

  const rRaw = data['r'] as Record<string, unknown> | undefined;
  const mvrResolverRaw = rRaw?.['mvr'] as Record<string, unknown> | undefined;
  const mvrResolver = mvrResolverRaw
    ? {
        ...(typeof mvrResolverRaw['network'] === 'string'
          ? { network: mvrResolverRaw['network'] }
          : {}),
        ...(typeof mvrResolverRaw['endpoint'] === 'string'
          ? { endpoint: mvrResolverRaw['endpoint'] }
          : {}),
      }
    : undefined;

  const extras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'package' || k === 'dependencies' || k === 'addresses' || k === 'r') continue;
    extras[k] = v;
  }

  return {
    package: pkg,
    dependencies,
    addresses,
    ...(mvrResolver ? { mvrResolver } : {}),
    extras,
  };
}

function classifyDependency(raw: Record<string, unknown>): MoveTomlDependency['kind'] {
  if ('r' in raw) {
    const r = raw['r'] as Record<string, unknown> | undefined;
    if (r && typeof r['mvr'] === 'string') return 'mvr';
  }
  // Inline `r.mvr = "..."` from @iarna/toml resolves to nested object above.
  if (typeof raw['git'] === 'string') return 'git';
  if (typeof raw['local'] === 'string') return 'local';
  if (typeof raw['address'] === 'string') return 'address';
  throw new Error(
    `Move.toml: unsupported dependency shape; expected one of git/local/address/r.mvr, got keys: ${Object.keys(raw).join(', ')}`,
  );
}
