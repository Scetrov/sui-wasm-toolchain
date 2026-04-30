/**
 * GitHub fetch primitive used by the package fetcher and MVR resolver.
 *
 * Two endpoints are used:
 * - `raw.githubusercontent.com` for file contents (no API quota).
 * - `api.github.com` for tree listing and revision pinning.
 *
 * Per public-API contract: per-build cache key is `(owner/repo@rev, path)`.
 */

const RAW_BASE = 'https://raw.githubusercontent.com';
const API_BASE = 'https://api.github.com';

export interface FetchOptions {
  token?: string;
  /** AbortSignal forwarded to the underlying fetch. */
  signal?: AbortSignal;
}

export interface PinnedRevision {
  /** Immutable 40-character commit SHA. */
  sha: string;
}

const memoryCache = new Map<string, unknown>();

function cacheKey(parts: readonly string[]): string {
  return parts.join('\x1f');
}

export async function pinRevision(
  owner: string,
  repo: string,
  rev: string,
  opts: FetchOptions = {},
): Promise<PinnedRevision> {
  if (/^[0-9a-f]{40}$/.test(rev)) return { sha: rev };
  const key = cacheKey(['pin', owner, repo, rev]);
  const cached = memoryCache.get(key) as PinnedRevision | undefined;
  if (cached) return cached;

  const url = `${API_BASE}/repos/${owner}/${repo}/commits/${encodeURIComponent(rev)}`;
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const init: RequestInit = { headers };
  if (opts.signal) init.signal = opts.signal;
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`GitHub: failed to pin ${owner}/${repo}@${rev} (${res.status})`);
  }
  const data = (await res.json()) as { sha?: string };
  if (!data.sha || !/^[0-9a-f]{40}$/.test(data.sha)) {
    throw new Error(`GitHub: unexpected commit response for ${owner}/${repo}@${rev}`);
  }
  const pinned: PinnedRevision = { sha: data.sha };
  memoryCache.set(key, pinned);
  return pinned;
}

export async function fetchRawFile(
  owner: string,
  repo: string,
  sha: string,
  path: string,
  opts: FetchOptions = {},
): Promise<string> {
  const key = cacheKey(['file', owner, repo, sha, path]);
  const cached = memoryCache.get(key) as string | undefined;
  if (cached !== undefined) return cached;
  const url = `${RAW_BASE}/${owner}/${repo}/${sha}/${path}`;
  const headers: Record<string, string> = {};
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const init: RequestInit = { headers };
  if (opts.signal) init.signal = opts.signal;
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`GitHub: failed to fetch ${owner}/${repo}@${sha}:${path} (${res.status})`);
  }
  const text = await res.text();
  memoryCache.set(key, text);
  return text;
}

export async function listTree(
  owner: string,
  repo: string,
  sha: string,
  subdir: string,
  opts: FetchOptions = {},
): Promise<readonly string[]> {
  const key = cacheKey(['tree', owner, repo, sha, subdir]);
  const cached = memoryCache.get(key) as readonly string[] | undefined;
  if (cached) return cached;
  const url = `${API_BASE}/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`;
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const init: RequestInit = { headers };
  if (opts.signal) init.signal = opts.signal;
  const res = await fetch(url, init);
  if (!res.ok) {
    throw new Error(`GitHub: tree listing failed for ${owner}/${repo}@${sha} (${res.status})`);
  }
  const data = (await res.json()) as { tree?: ReadonlyArray<{ path: string; type: string }> };
  if (!data.tree) {
    throw new Error(`GitHub: empty tree for ${owner}/${repo}@${sha}`);
  }
  const prefix = subdir.replace(/^\/+|\/+$/g, '');
  const filtered = data.tree
    .filter((e) => e.type === 'blob')
    .map((e) => e.path)
    .filter((p) => (prefix ? p === prefix || p.startsWith(`${prefix}/`) : true));
  memoryCache.set(key, filtered);
  return filtered;
}

/** Test-only: clear the in-process fetch cache. */
export function __resetFetchCache(): void {
  memoryCache.clear();
}
