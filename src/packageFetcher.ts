/**
 * Higher-level package fetcher built on top of `fetcher.ts`. Returns a normalized
 * file map for a `(owner/repo@rev, subdir)` triple, with mutable refs pinned to
 * immutable SHAs.
 *
 * Conforms to the `fetchPackageFromGitHub` public-API contract.
 */

import type { FetchOptions, PinnedRevision } from './fetcher.js';
import { fetchRawFile, listTree, pinRevision } from './fetcher.js';
import type { PackageFiles } from './types.js';

export interface FetchPackageInput {
  owner: string;
  repo: string;
  rev: string;
  subdir: string;
  /** Limit fetched files to these globs (defaults to Move.toml + Move.lock + sources/**). */
  include?: readonly string[];
  token?: string;
  signal?: AbortSignal;
}

export interface FetchPackageResult {
  files: PackageFiles;
  pinned: PinnedRevision;
  /** Subdir within the repo that the files came from (POSIX). */
  subdir: string;
}

const DEFAULT_INCLUDE = ['Move.toml', 'Move.lock', 'sources/', 'tests/'];

export async function fetchPackageFromGitHub(
  input: FetchPackageInput,
): Promise<FetchPackageResult> {
  const opts: FetchOptions = {};
  if (input.token !== undefined) opts.token = input.token;
  if (input.signal !== undefined) opts.signal = input.signal;
  const pinned = await pinRevision(input.owner, input.repo, input.rev, opts);
  const subdir = input.subdir.replace(/^\/+|\/+$/g, '');
  const tree = await listTree(input.owner, input.repo, pinned.sha, subdir, opts);

  const include = input.include ?? DEFAULT_INCLUDE;
  const filtered = tree.filter((p) => matchesAny(stripPrefix(p, subdir), include));

  const files: Record<string, string> = {};
  for (const p of filtered) {
    const text = await fetchRawFile(input.owner, input.repo, pinned.sha, p, opts);
    files[stripPrefix(p, subdir)] = text;
  }

  return { files, pinned, subdir };
}

function stripPrefix(path: string, subdir: string): string {
  if (!subdir) return path;
  return path.startsWith(`${subdir}/`) ? path.slice(subdir.length + 1) : path;
}

function matchesAny(path: string, patterns: readonly string[]): boolean {
  for (const pat of patterns) {
    if (pat.endsWith('/')) {
      if (path === pat.slice(0, -1) || path.startsWith(pat)) return true;
    } else if (path === pat) {
      return true;
    }
  }
  return false;
}
