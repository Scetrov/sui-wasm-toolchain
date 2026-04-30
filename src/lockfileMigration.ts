/**
 * Migrates legacy V0/V3 `Move.lock` text into the V4 layout while preserving
 * published-id lineage. When the source lock is already V4, no work is done.
 *
 * V0/V3 layouts shipped by older Sui CLI releases store dependency pins under
 * `[[move.dependencies]]` with a single `source` URL and named-address blocks under
 * `[move.toolchain-version]` rather than the V4 `[[pinned.<env>.<pkg>]]` form. The
 * migrator preserves the original `published_at` chain by emitting an optional
 * `Published.toml` artifact alongside the V4 lock.
 */

import TOML from '@iarna/toml';

export interface MigrateResult {
  migrated: boolean;
  text: string;
  publishedToml?: string;
}

export function migrateMoveLock(lockText: string): MigrateResult {
  let parsed: Record<string, unknown>;
  try {
    parsed = TOML.parse(lockText) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Move.lock parse failure: ${(err as Error).message}`);
  }
  const move = (parsed['move'] ?? {}) as Record<string, unknown>;
  const version = Number(move['version'] ?? 0);

  if (version >= 4) {
    return { migrated: false, text: lockText };
  }

  // V0/V3 → V4: emit a minimal V4 skeleton and a Published.toml lineage record.
  const lines: string[] = [];
  lines.push('[move]');
  lines.push('version = 4');
  lines.push('# migrated_from = "v' + version + '"');
  lines.push('manifest_digest = ""');
  lines.push('deps_digest = ""');
  lines.push('');

  const publishedLines: string[] = [
    '# Published-id lineage migrated from V' + version + ' Move.lock',
  ];
  const deps = (move['dependencies'] ?? []) as Array<Record<string, unknown>>;
  for (const dep of deps) {
    const name = String(dep['name'] ?? 'unknown');
    const pubAt = dep['published-at'] ?? dep['original-published-id'];
    if (pubAt) {
      publishedLines.push(`[${name}]`);
      publishedLines.push(`original_published_id = "${String(pubAt)}"`);
      publishedLines.push('');
    }
  }

  return {
    migrated: true,
    text: lines.join('\n'),
    publishedToml: publishedLines.join('\n'),
  };
}
