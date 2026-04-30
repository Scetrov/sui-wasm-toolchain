/**
 * Hydrates the raw dependency graph into the resolved-graph form: addresses are
 * pinned via precedence (lock > manifest > override), system packages are filtered,
 * and the deterministic compile dependency order is established (topological with
 * stable tie-breaking by package name).
 */

import type { DependencyGraph, DependencyNode } from './dependencyGraph.js';
import type { Network, ResolvedDependency } from './types.js';

export interface HydrateOptions {
  environment: Network;
  addressOverrides?: Readonly<Record<string, string>>;
}

export interface HydratedGraph {
  dependencies: readonly ResolvedDependency[];
  lockChanged: boolean;
}

const SYSTEM_ADDRESSES = new Set([
  '0x3',
  '0xb',
  '0x0000000000000000000000000000000000000000000000000000000000000003',
  '0x000000000000000000000000000000000000000000000000000000000000000b',
]);
const SYSTEM_PACKAGE_NAMES = new Set(['SuiSystem', 'Bridge']);

export function hydrateResolvedGraph(graph: DependencyGraph, opts: HydrateOptions): HydratedGraph {
  const order = topologicalOrder(graph);
  const dependencies: ResolvedDependency[] = [];

  for (const name of order) {
    if (name === graph.rootName) continue;
    const node = graph.nodes.get(name);
    if (!node) continue;
    if (SYSTEM_PACKAGE_NAMES.has(name)) continue;

    const addressMapping = resolveAddresses(node, opts);
    if (isSystemAddressOnly(addressMapping)) continue;

    const dep: ResolvedDependency = {
      packageName: name,
      source: node.source,
      addressMapping,
      originalId: pickOriginalId(node, addressMapping),
      publishedAt: pickPublishedAt(node, addressMapping),
      manifestDigest: '', // populated during compilation-deps assembly
      dependencyNames: node.dependencyNames.filter((d) => !SYSTEM_PACKAGE_NAMES.has(d)),
      files: node.files,
    };
    dependencies.push(dep);
  }

  return { dependencies, lockChanged: graph.lockChanged };
}

function topologicalOrder(graph: DependencyGraph): readonly string[] {
  const visited = new Set<string>();
  const result: string[] = [];
  const visit = (name: string, stack: Set<string>): void => {
    if (visited.has(name)) return;
    if (stack.has(name)) {
      throw new Error(`Cyclic dependency detected involving package \`${name}\`.`);
    }
    stack.add(name);
    const children = (graph.edges.get(name) ?? []).slice().sort(); // stable tie-break
    for (const c of children) visit(c, stack);
    stack.delete(name);
    visited.add(name);
    result.push(name);
  };
  visit(graph.rootName, new Set());
  return result;
}

function resolveAddresses(node: DependencyNode, opts: HydrateOptions): Record<string, string> {
  // Precedence: address override > lock-derived (already on node.toml) > manifest declaration.
  const out: Record<string, string> = { ...(node.toml.addresses as Record<string, string>) };
  const overrides = opts.addressOverrides;
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (k in out) out[k] = v;
    }
  }
  return out;
}

function isSystemAddressOnly(mapping: Record<string, string>): boolean {
  const values = Object.values(mapping);
  if (values.length === 0) return false;
  return values.every((v) => SYSTEM_ADDRESSES.has(v));
}

function pickOriginalId(node: DependencyNode, addresses: Record<string, string>): string {
  if (node.toml.package.publishedAt) return node.toml.package.publishedAt;
  // Fall back to the first non-system address as a deterministic placeholder.
  for (const v of Object.values(addresses)) {
    if (!SYSTEM_ADDRESSES.has(v)) return v;
  }
  return '0x0';
}

function pickPublishedAt(node: DependencyNode, addresses: Record<string, string>): string {
  return node.toml.package.publishedAt ?? pickOriginalId(node, addresses);
}
