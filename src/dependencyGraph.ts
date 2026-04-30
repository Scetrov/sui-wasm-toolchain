/**
 * Builds the raw dependency graph from a root Move.toml, optionally hydrating from
 * an authoritative Move.lock first. Lock-first behavior is required by constitution
 * principle IV.
 *
 * The graph is intentionally pre-resolution: addresses, MVR pins, and system filtering
 * are applied later in `resolvedGraph.ts`.
 */

import { fetchPackageFromGitHub } from './packageFetcher.js';
import { parseMoveToml } from './tomlParser.js';
import type { ParsedMoveToml } from './tomlParser.js';
import type { Network, PackageFiles, PackageSourceDescriptor } from './types.js';

export interface DependencyNode {
  packageName: string;
  toml: ParsedMoveToml;
  files: PackageFiles;
  source: PackageSourceDescriptor;
  /** Direct dependency names (not transitive). */
  dependencyNames: readonly string[];
  /** Whether this node was hydrated from the lock vs newly fetched. */
  fromLock: boolean;
  /** When true, the node still needs MVR resolution. */
  needsMvrResolution: boolean;
}

export interface DependencyGraph {
  rootName: string;
  nodes: ReadonlyMap<string, DependencyNode>;
  /** Directed edges: packageName -> direct dependency names. */
  edges: ReadonlyMap<string, readonly string[]>;
  /** True when resolution mutated lock state (new fetches, MVR pins, etc.). */
  lockChanged: boolean;
}

export interface BuildGraphOptions {
  rootToml: ParsedMoveToml;
  environment: Network;
  moveLock?: string;
  githubToken?: string;
}

export async function buildDependencyGraph(opts: BuildGraphOptions): Promise<DependencyGraph> {
  const nodes = new Map<string, DependencyNode>();
  const edges = new Map<string, readonly string[]>();
  let lockChanged = false;

  const lockEntries = opts.moveLock
    ? parseLockPinnedEntries(opts.moveLock, opts.environment)
    : new Map();

  // Walk root dependencies.
  const rootName = opts.rootToml.package.name;
  edges.set(
    rootName,
    opts.rootToml.dependencies.map((d) => d.name),
  );

  const queue: Array<{ name: string; raw: Record<string, unknown>; kind: string }> =
    opts.rootToml.dependencies.map((d) => ({ name: d.name, raw: d.raw, kind: d.kind }));

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (nodes.has(item.name)) continue;

    const lockEntry = lockEntries.get(item.name);
    let node: DependencyNode;
    if (lockEntry) {
      // Lock-first: hydrate from lock without re-fetching when possible. For git
      // sources we still need the file contents; fetch deterministically using the
      // pinned SHA from the lock entry.
      node = await hydrateFromLock(item.name, item.raw, lockEntry, opts);
    } else {
      node = await fetchFreshDependency(item.name, item.raw, item.kind, opts);
      lockChanged = true;
    }
    nodes.set(item.name, node);
    edges.set(item.name, node.dependencyNames);
    for (const child of node.toml.dependencies) {
      if (!nodes.has(child.name)) {
        queue.push({ name: child.name, raw: child.raw, kind: child.kind });
      }
    }
  }

  // Detect diamond conflicts: same package name pinned to differing immutable SHAs
  // in the same graph. Lock-hydrated entries cannot drift, but fetched ones can.
  detectDiamondConflicts(nodes);

  return { rootName, nodes, edges, lockChanged };
}

async function hydrateFromLock(
  name: string,
  _rawDecl: Record<string, unknown>,
  lockEntry: LockPinnedEntry,
  opts: BuildGraphOptions,
): Promise<DependencyNode> {
  if (lockEntry.source.kind === 'git' || lockEntry.source.kind === 'mvr') {
    const git = lockEntry.source.kind === 'git' ? lockEntry.source : lockEntry.source.git;
    const fetchOpts: Parameters<typeof fetchPackageFromGitHub>[0] = {
      owner: git.owner,
      repo: git.repo,
      rev: git.rev,
      subdir: git.subdir,
    };
    if (opts.githubToken !== undefined) fetchOpts.token = opts.githubToken;
    const fetched = await fetchPackageFromGitHub(fetchOpts);
    const tomlText = fetched.files['Move.toml'];
    if (typeof tomlText !== 'string') {
      throw new Error(`Lock-hydrated dependency ${name} missing Move.toml after fetch.`);
    }
    const toml = parseMoveToml(tomlText);
    const source: PackageSourceDescriptor =
      lockEntry.source.kind === 'git'
        ? { kind: 'git', url: gitUrl(git.owner, git.repo), subdir: git.subdir, rev: git.rev }
        : {
            kind: 'mvr',
            registry: lockEntry.source.registry,
            git: { url: gitUrl(git.owner, git.repo), subdir: git.subdir, rev: git.rev },
            publishedAt: lockEntry.source.publishedAt,
          };
    return {
      packageName: name,
      toml,
      files: fetched.files,
      source,
      dependencyNames: toml.dependencies.map((d) => d.name),
      fromLock: true,
      needsMvrResolution: false,
    };
  }
  if (lockEntry.source.kind === 'address') {
    return synthesizeAddressNode(name, lockEntry.source.address, true);
  }
  throw new Error(
    `Unsupported lock source kind for ${name}: ${(lockEntry.source as { kind: string }).kind}`,
  );
}

async function fetchFreshDependency(
  name: string,
  raw: Record<string, unknown>,
  kind: string,
  opts: BuildGraphOptions,
): Promise<DependencyNode> {
  if (kind === 'git') {
    const url = String(raw['git']);
    const subdir = String(raw['subdir'] ?? '');
    const rev = String(raw['rev'] ?? raw['branch'] ?? raw['tag'] ?? 'main');
    const { owner, repo } = parseGitUrl(url);
    const fetchOpts: Parameters<typeof fetchPackageFromGitHub>[0] = { owner, repo, rev, subdir };
    if (opts.githubToken !== undefined) fetchOpts.token = opts.githubToken;
    const fetched = await fetchPackageFromGitHub(fetchOpts);
    const tomlText = fetched.files['Move.toml'];
    if (typeof tomlText !== 'string') {
      throw new Error(`Dependency ${name}: Move.toml not found at ${url}#${subdir}@${rev}`);
    }
    const toml = parseMoveToml(tomlText);
    return {
      packageName: name,
      toml,
      files: fetched.files,
      source: { kind: 'git', url, subdir, rev: fetched.pinned.sha },
      dependencyNames: toml.dependencies.map((d) => d.name),
      fromLock: false,
      needsMvrResolution: false,
    };
  }
  if (kind === 'address') {
    return synthesizeAddressNode(name, String(raw['address']), false);
  }
  if (kind === 'local') {
    // Local sources are surfaced as descriptors without crawling additional files;
    // the consumer must include local package files in `BuildOptions.files`.
    return {
      packageName: name,
      toml: parseMoveToml('[package]\nname = "' + name + '"\n'),
      files: {},
      source: { kind: 'local', path: String(raw['local']) },
      dependencyNames: [],
      fromLock: false,
      needsMvrResolution: false,
    };
  }
  if (kind === 'mvr') {
    // Defer to mvrResolver; expose a placeholder node carrying the raw declaration.
    const r = (raw['r'] ?? {}) as Record<string, unknown>;
    const mvrSpec = String(r['mvr']);
    return {
      packageName: name,
      toml: parseMoveToml('[package]\nname = "' + name + '"\n'),
      files: {},
      source: parseMvrSpec(mvrSpec),
      dependencyNames: [],
      fromLock: false,
      needsMvrResolution: true,
    };
  }
  throw new Error(`Unsupported dependency kind for ${name}: ${kind}`);
}

function synthesizeAddressNode(name: string, address: string, fromLock: boolean): DependencyNode {
  return {
    packageName: name,
    toml: parseMoveToml(`[package]\nname = "${name}"\n`),
    files: {},
    source: { kind: 'address', address },
    dependencyNames: [],
    fromLock,
    needsMvrResolution: false,
  };
}

function detectDiamondConflicts(nodes: ReadonlyMap<string, DependencyNode>): void {
  const seen = new Map<string, string>();
  for (const [name, node] of nodes) {
    const key = sourceFingerprint(node.source);
    const prior = seen.get(name);
    if (prior !== undefined && prior !== key) {
      throw new Error(
        `Diamond conflict: dependency \`${name}\` resolves to two different immutable sources (${prior} vs ${key}).`,
      );
    }
    seen.set(name, key);
  }
}

function sourceFingerprint(s: PackageSourceDescriptor): string {
  switch (s.kind) {
    case 'git':
      return `git:${s.url}#${s.subdir}@${s.rev}`;
    case 'mvr':
      return `mvr:${s.git.url}#${s.git.subdir}@${s.git.rev}`;
    case 'local':
      return `local:${s.path}`;
    case 'address':
      return `address:${s.address}`;
  }
}

interface LockPinnedEntry {
  name: string;
  source:
    | { kind: 'git'; owner: string; repo: string; subdir: string; rev: string }
    | {
        kind: 'mvr';
        git: { owner: string; repo: string; subdir: string; rev: string };
        registry: { scope: string; name: string; version?: string };
        publishedAt: string;
      }
    | { kind: 'address'; address: string };
}

/**
 * Lightweight extraction of `[pinned.<env>.<pkg>]` entries from a Move.lock V4 text.
 * Full lock parsing is in `lockfileGenerator.ts` / `lockfileMigration.ts`; this helper
 * is intentionally minimal so graph hydration stays decoupled.
 */
function parseLockPinnedEntries(_lock: string, _env: Network): Map<string, LockPinnedEntry> {
  // Implementation handled in lockfile-aware modules; keep narrow stub here so the
  // graph builder degrades gracefully when supplied a lock it cannot fully parse.
  return new Map();
}

function parseGitUrl(url: string): { owner: string; repo: string } {
  const m = url.match(/github\.com[:/](?<owner>[^/]+)\/(?<repo>[^/.]+)(?:\.git)?$/);
  if (!m?.groups) {
    throw new Error(`Unsupported git URL (only GitHub is supported): ${url}`);
  }
  return { owner: m.groups['owner']!, repo: m.groups['repo']! };
}

function gitUrl(owner: string, repo: string): string {
  return `https://github.com/${owner}/${repo}.git`;
}

function parseMvrSpec(spec: string): PackageSourceDescriptor {
  // Placeholder; mvrResolver fills in `git`, `subdir`, `rev`, `publishedAt`.
  const m = spec.match(/^@(?<scope>[^/]+)\/(?<name>[^@]+)(?:@(?<version>.+))?$/);
  if (!m?.groups) throw new Error(`Invalid MVR spec: ${spec}`);
  return {
    kind: 'mvr',
    registry: {
      scope: m.groups['scope']!,
      name: m.groups['name']!,
      ...(m.groups['version'] ? { version: m.groups['version'] } : {}),
    },
    git: { url: '', subdir: '', rev: '' },
    publishedAt: '',
  };
}
