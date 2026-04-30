/**
 * Move Registry resolver. Converts `r.mvr = "@scope/name(@version)?"` declarations
 * into immutable git source descriptors plus `published_at` metadata, and persists
 * a canonical `mvr` annotation back into lock entries.
 *
 * Offline behavior: when a node already has a non-empty `git.rev`, no network call
 * is made (the lock supplied authoritative pinning).
 */

import { fetchPackageFromGitHub } from './packageFetcher.js';
import { parseMoveToml } from './tomlParser.js';
import type { DependencyGraph, DependencyNode } from './dependencyGraph.js';
import type { Network, PackageSourceDescriptor } from './types.js';

const DEFAULT_ENDPOINTS: Record<Network, string> = {
  mainnet: 'https://mainnet.mvr.mystenlabs.com',
  testnet: 'https://testnet.mvr.mystenlabs.com',
  devnet: 'https://testnet.mvr.mystenlabs.com',
  localnet: 'https://testnet.mvr.mystenlabs.com',
};

export interface MvrResolveOptions {
  environment: Network;
  endpoint?: string;
  githubToken?: string;
}

export async function resolveMvrReferences(
  graph: DependencyGraph,
  opts: MvrResolveOptions,
): Promise<DependencyGraph> {
  let mutated = false;
  const newNodes = new Map(graph.nodes);
  const newEdges = new Map(graph.edges);

  for (const [name, node] of graph.nodes) {
    if (!node.needsMvrResolution) continue;
    if (node.source.kind !== 'mvr') continue;

    const endpoint = opts.endpoint ?? DEFAULT_ENDPOINTS[opts.environment];
    const resolved = await queryRegistry(endpoint, node.source.registry);

    const fetchOpts: Parameters<typeof fetchPackageFromGitHub>[0] = {
      owner: resolved.git.owner,
      repo: resolved.git.repo,
      rev: resolved.git.rev,
      subdir: resolved.git.subdir,
    };
    if (opts.githubToken !== undefined) fetchOpts.token = opts.githubToken;
    const fetched = await fetchPackageFromGitHub(fetchOpts);
    const tomlText = fetched.files['Move.toml'];
    if (typeof tomlText !== 'string') {
      throw new Error(
        `MVR ${node.source.registry.scope}/${node.source.registry.name}: Move.toml missing at resolved git source.`,
      );
    }
    const toml = parseMoveToml(tomlText);
    const newSource: PackageSourceDescriptor = {
      kind: 'mvr',
      registry: node.source.registry,
      git: {
        url: `https://github.com/${resolved.git.owner}/${resolved.git.repo}.git`,
        subdir: resolved.git.subdir,
        rev: fetched.pinned.sha,
      },
      publishedAt: resolved.publishedAt,
    };
    const newNode: DependencyNode = {
      packageName: name,
      toml,
      files: fetched.files,
      source: newSource,
      dependencyNames: toml.dependencies.map((d) => d.name),
      fromLock: false,
      needsMvrResolution: false,
    };
    newNodes.set(name, newNode);
    newEdges.set(name, newNode.dependencyNames);
    mutated = true;
  }

  if (!mutated) return graph;
  return { ...graph, nodes: newNodes, edges: newEdges, lockChanged: true };
}

interface RegistryResponse {
  git: { owner: string; repo: string; subdir: string; rev: string };
  publishedAt: string;
}

async function queryRegistry(
  endpoint: string,
  ref: { scope: string; name: string; version?: string },
): Promise<RegistryResponse> {
  const path = ref.version
    ? `/v1/names/${encodeURIComponent(`@${ref.scope}/${ref.name}@${ref.version}`)}`
    : `/v1/names/${encodeURIComponent(`@${ref.scope}/${ref.name}`)}`;
  const url = `${endpoint.replace(/\/+$/, '')}${path}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    throw new Error(
      `MVR registry: ${url} returned ${res.status}; offline lock data is required to proceed.`,
    );
  }
  const data = (await res.json()) as {
    git_repository?: string;
    git_subdirectory?: string;
    git_revision?: string;
    package_address?: string;
  };
  if (!data.git_repository || !data.git_revision || !data.package_address) {
    throw new Error(`MVR registry: incomplete response for @${ref.scope}/${ref.name}`);
  }
  const m = data.git_repository.match(/github\.com[:/](?<owner>[^/]+)\/(?<repo>[^/.]+)/);
  if (!m?.groups) throw new Error(`MVR registry: unsupported git url ${data.git_repository}`);
  return {
    git: {
      owner: m.groups['owner']!,
      repo: m.groups['repo']!,
      subdir: data.git_subdirectory ?? '',
      rev: data.git_revision,
    },
    publishedAt: data.package_address,
  };
}
