/**
 * Internals namespace re-export. Keep narrow; consumers should not depend on the
 * shapes here for production code. Used by the parity harness and contributors
 * debugging resolver behavior.
 */

export { resolvePackageGraph } from './resolver.js';
export { buildDependencyGraph } from './dependencyGraph.js';
export { hydrateResolvedGraph } from './resolvedGraph.js';
export { buildCompilationDependencies } from './compilationDependencies.js';
export { fetchPackageFromGitHub } from './packageFetcher.js';
export { resolveMvrReferences } from './mvrResolver.js';
export { generateMoveLock } from './lockfileGenerator.js';
export { migrateMoveLock } from './lockfileMigration.js';
export { parseMoveToml } from './tomlParser.js';
