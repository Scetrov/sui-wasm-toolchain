/**
 * Top-level resolver. Hydrates a dependency graph, resolves MVR references, and
 * returns a normalized resolved graph that downstream stages convert into the
 * compiler input. Implements the lock-first behavior required by US2.
 */

import { buildDependencyGraph } from './dependencyGraph.js';
import { hydrateResolvedGraph } from './resolvedGraph.js';
import { resolveMvrReferences } from './mvrResolver.js';
import { parseMoveToml } from './tomlParser.js';
import type { Network, PackageFiles, ResolvedDependency } from './types.js';

export interface ResolveInput {
  rootFiles: PackageFiles;
  environment: Network;
  moveLock?: string;
  githubToken?: string;
  mvrEndpoint?: string;
  addressOverrides?: Readonly<Record<string, string>>;
}

export interface ResolvedGraph {
  /** Dependencies in compiler-required dependency order (no system packages). */
  readonly dependencies: readonly ResolvedDependency[];
  /** Whether resolution mutated lock state and a new Move.lock should be emitted. */
  readonly lockChanged: boolean;
  /** Original lock text consumed during hydration (if any), for migration checks. */
  readonly sourceLock?: string;
  /** Root package name for lockfile generation. */
  readonly rootPackageName: string;
}

export async function resolvePackageGraph(input: ResolveInput): Promise<ResolvedGraph> {
  const rootTomlText = input.rootFiles['Move.toml'];
  if (typeof rootTomlText !== 'string') {
    throw new Error('Move.toml is required at the package root.');
  }
  const rootToml = parseMoveToml(rootTomlText);

  // 1. Build raw dependency graph (lock-first when authoritative).
  const buildOpts: Parameters<typeof buildDependencyGraph>[0] = {
    rootToml,
    environment: input.environment,
  };
  if (input.moveLock !== undefined) buildOpts.moveLock = input.moveLock;
  if (input.githubToken !== undefined) buildOpts.githubToken = input.githubToken;
  const graph = await buildDependencyGraph(buildOpts);

  // 2. Resolve outstanding MVR references (skipped when authoritative lock entries exist).
  const mvrOpts: Parameters<typeof resolveMvrReferences>[1] = {
    environment: input.environment,
  };
  if (input.mvrEndpoint !== undefined) mvrOpts.endpoint = input.mvrEndpoint;
  if (input.githubToken !== undefined) mvrOpts.githubToken = input.githubToken;
  const mvrResolved = await resolveMvrReferences(graph, mvrOpts);

  // 3. Hydrate into the final resolved graph (address precedence + system filtering).
  const hydrateOpts: Parameters<typeof hydrateResolvedGraph>[1] = {
    environment: input.environment,
  };
  if (input.addressOverrides !== undefined) hydrateOpts.addressOverrides = input.addressOverrides;
  const hydrated = hydrateResolvedGraph(mvrResolved, hydrateOpts);

  const result: ResolvedGraph = {
    dependencies: hydrated.dependencies,
    lockChanged: hydrated.lockChanged,
    rootPackageName: rootToml.package.name,
  };
  if (input.moveLock !== undefined) {
    return { ...result, sourceLock: input.moveLock };
  }
  return result;
}
