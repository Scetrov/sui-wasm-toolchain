/**
 * Compiler pipeline: orchestrates resolver -> graph hydration -> WASM compile/test.
 *
 * Ownership boundary (constitution III): TypeScript performs all dependency
 * resolution, fetch, address mapping, lock hydration, and MVR work. The WASM module
 * receives only fully resolved package groups in deterministic order.
 */

import { buildCompilationDependencies } from './compilationDependencies.js';
import { generateMoveLock } from './lockfileGenerator.js';
import { migrateMoveLock } from './lockfileMigration.js';
import { resolvePackageGraph } from './resolver.js';
import type {
  BuildOptions,
  BuildResult,
  CompilerHandle,
  TestOptions,
  TestResult,
} from './types.js';

interface CompileWasmShim {
  compile_package: (input: unknown) => {
    modules: string[];
    dependencies: string[];
    digest: string;
    warnings?: string;
  };
  test_package?: (input: unknown) => {
    pass: number;
    fail: number;
    output: string;
    warnings?: string;
  };
}

function shimOf(handle: CompilerHandle): CompileWasmShim {
  return handle.wasm as CompileWasmShim;
}

export async function runBuild(
  handle: CompilerHandle,
  options: BuildOptions,
): Promise<BuildResult> {
  // 1. Resolve graph (lock-first if a Move.lock is supplied).
  const resolveOpts: Parameters<typeof resolvePackageGraph>[0] = {
    rootFiles: options.files,
    environment: options.environment,
  };
  if (options.moveLock !== undefined) resolveOpts.moveLock = options.moveLock;
  if (options.githubToken !== undefined) resolveOpts.githubToken = options.githubToken;
  if (options.mvrEndpoint !== undefined) resolveOpts.mvrEndpoint = options.mvrEndpoint;
  if (options.addressOverrides !== undefined)
    resolveOpts.addressOverrides = options.addressOverrides;
  const resolved = await resolvePackageGraph(resolveOpts);

  // 2. Convert resolved graph into the deterministic compile input the WASM crate
  //    expects (already in compiler dependency order).
  const compileDeps = buildCompilationDependencies(resolved);

  // 3. Invoke WASM compile.
  const wasmInput = {
    files: { ...options.files },
    dependencies: compileDeps,
    options: {
      environment: options.environment,
      stripMetadata: Boolean(options.stripMetadata),
      suppressWarnings: Boolean(options.suppressWarnings),
      ansiColor: Boolean(options.ansiColor),
      lint: Boolean(options.lint),
    },
  };
  const wasm = shimOf(handle);
  const out = wasm.compile_package(wasmInput);

  // 4. If lock state changed (new resolution, MVR pin, or migration), emit V4 lock.
  let moveLock: string | undefined;
  let publishedToml: string | undefined;
  if (resolved.lockChanged) {
    const generated = generateMoveLock(resolved, { environment: options.environment });
    moveLock = generated.text;
    publishedToml = generated.publishedToml;
  } else if (options.moveLock) {
    const migrated = migrateMoveLock(options.moveLock);
    if (migrated.migrated) {
      moveLock = migrated.text;
      publishedToml = migrated.publishedToml;
    }
  }

  const result: BuildResult = {
    modules: out.modules,
    dependencies: out.dependencies,
    digest: out.digest,
  };
  if (out.warnings !== undefined) result.warnings = out.warnings;
  if (moveLock !== undefined) result.moveLock = moveLock;
  if (publishedToml !== undefined) result.publishedToml = publishedToml;
  return result;
}

export async function runTest(handle: CompilerHandle, options: TestOptions): Promise<TestResult> {
  const resolveOpts: Parameters<typeof resolvePackageGraph>[0] = {
    rootFiles: options.files,
    environment: options.environment,
  };
  if (options.moveLock !== undefined) resolveOpts.moveLock = options.moveLock;
  if (options.githubToken !== undefined) resolveOpts.githubToken = options.githubToken;
  if (options.mvrEndpoint !== undefined) resolveOpts.mvrEndpoint = options.mvrEndpoint;
  if (options.addressOverrides !== undefined)
    resolveOpts.addressOverrides = options.addressOverrides;
  const resolved = await resolvePackageGraph(resolveOpts);
  const compileDeps = buildCompilationDependencies(resolved);
  const wasm = shimOf(handle);
  if (!wasm.test_package) {
    throw new Error('Test entrypoint missing from WASM module (lite bundle?).');
  }
  const input: Record<string, unknown> = {
    files: { ...options.files },
    dependencies: compileDeps,
    options: {
      environment: options.environment,
      stripMetadata: Boolean(options.stripMetadata),
      suppressWarnings: Boolean(options.suppressWarnings),
      ansiColor: Boolean(options.ansiColor),
      lint: Boolean(options.lint),
    },
  };
  if (options.filter !== undefined) input['filter'] = options.filter;
  if (options.runnerFlags !== undefined) input['runnerFlags'] = options.runnerFlags;
  const out = wasm.test_package(input);
  const result: TestResult = { pass: out.pass, fail: out.fail, output: out.output };
  if (out.warnings !== undefined) result.warnings = out.warnings;
  return result;
}
