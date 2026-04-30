/**
 * Public entry point for the Sui WASM toolchain.
 *
 * This module re-exports the typed compiler initializer, build, and (full-bundle-only)
 * test entry points. Resolver internals (lockfile, MVR, dependency graph) are exported
 * as a namespace for parity-harness inspection but are not part of the supported
 * application API; consumers should program against `buildMovePackage` and
 * `testMovePackage` only.
 *
 * See `specs/001-sui-wasm-toolchain/contracts/public-api.md` for the binding contract.
 */

import type {
  BuildOptions,
  BuildResult,
  CompilerHandle,
  InitOptions,
  TestOptions,
  TestResult,
} from './types.js';

export type {
  BuildOptions,
  BuildResult,
  CompilerHandle,
  InitOptions,
  PackageFiles,
  ResolvedDependency,
  TestOptions,
  TestResult,
  Network,
  BundleMode,
} from './types.js';

/**
 * Compile-time bundle marker injected by tsup. Either `'lite'` or `'full'`.
 *
 * The `lite` bundle ships only the build path; calling `testMovePackage` against a
 * `lite` build throws a descriptive error.
 */
declare const __SUI_WASM_BUNDLE__: 'lite' | 'full';

let cachedHandle: CompilerHandle | undefined;

/**
 * Initialize the WASM compiler for the current runtime. Safe to call multiple times;
 * subsequent calls return the cached handle.
 *
 * The implementation lives in `src/wasm-loader.ts` and is wired up in user-story 1.
 */
export async function initMoveCompiler(options: InitOptions = {}): Promise<CompilerHandle> {
  const bundle = options.bundle ?? __SUI_WASM_BUNDLE__;
  if (cachedHandle && cachedHandle.bundle === bundle) {
    return cachedHandle;
  }
  const { loadCompiler } = await import('./wasm-loader.js');
  const loadOpts: { bundle: typeof bundle; locateWasm?: NonNullable<InitOptions['locateWasm']> } = {
    bundle,
  };
  if (options.locateWasm) loadOpts.locateWasm = options.locateWasm;
  cachedHandle = await loadCompiler(loadOpts);
  return cachedHandle;
}

/**
 * Compile one Move package from in-memory files. Matches pinned CLI output for
 * modules, dependency order, package digest, and `Move.lock` text.
 */
export async function buildMovePackage(options: BuildOptions): Promise<BuildResult> {
  const initOpts: InitOptions = options.bundle ? { bundle: options.bundle } : {};
  const handle = await initMoveCompiler(initOpts);
  const { runBuild } = await import('./compiler-pipeline.js');
  return runBuild(handle, options);
}

/**
 * Run Move unit tests against the in-memory package graph. Available only in the
 * `full` bundle; throws in `lite`.
 */
export async function testMovePackage(options: TestOptions): Promise<TestResult> {
  const initOpts: InitOptions = options.bundle ? { bundle: options.bundle } : {};
  const handle = await initMoveCompiler(initOpts);
  if (handle.bundle !== 'full') {
    throw new Error(
      'testMovePackage requires the `full` bundle. Import from "sui-wasm-toolchain" (default) instead of "sui-wasm-toolchain/lite".',
    );
  }
  const { runTest } = await import('./compiler-pipeline.js');
  return runTest(handle, options);
}

/**
 * Resolver/internals namespace, intentionally narrow. Useful for parity harness and
 * advanced consumers that need to inspect the resolved graph. Unstable API surface.
 */
export * as internals from './internals.js';
export {
  CompileDiagnosticError,
  mapWasmError,
  type CompileDiagnosticCategory,
} from './compiler-pipeline.js';
