/**
 * Shared type definitions for the public API and resolver internals.
 * See `specs/001-sui-wasm-toolchain/contracts/public-api.md` and
 * `specs/001-sui-wasm-toolchain/data-model.md` for the binding shape.
 */

export type BundleMode = 'lite' | 'full';

export type Network = 'mainnet' | 'testnet' | 'devnet' | 'localnet';

/** Per-package file map. Keys are POSIX-normalized paths relative to the package root. */
export type PackageFiles = Readonly<Record<string, string>>;

export interface InitOptions {
  /** Force a particular bundle. Defaults to the compile-time bundle marker. */
  bundle?: BundleMode;
  /** Override how the WASM bytes are located in the host runtime (e.g. custom URL). */
  locateWasm?: (fileName: string) => string | URL | Promise<string | URL>;
}

export interface CompilerHandle {
  readonly bundle: BundleMode;
  /** Underlying WASM module exports. Untyped; resolver/runtime consume directly. */
  readonly wasm: unknown;
}

export interface BuildOptions {
  /** Files for the package being compiled, including `Move.toml` and sources. */
  files: PackageFiles;
  /** Selected environment / network. */
  environment: Network;
  /** Optional pre-existing lockfile contents (V0/V3/V4 accepted). */
  moveLock?: string;
  /** Optional GitHub token for higher rate limits during dependency fetch. */
  githubToken?: string;
  /** Optional MVR endpoint override; falls back to network-default registry. */
  mvrEndpoint?: string;
  /** Override named addresses (CLI `--address ...` equivalent). */
  addressOverrides?: Readonly<Record<string, string>>;
  /** Strip module metadata (CLI `--no-metadata` parity). */
  stripMetadata?: boolean;
  /** Suppress compiler warnings in returned text. */
  suppressWarnings?: boolean;
  /** ANSI color in warning output. */
  ansiColor?: boolean;
  /** Run lint checks. */
  lint?: boolean;
  /** Force bundle selection (rarely needed; usually inferred from import path). */
  bundle?: BundleMode;
}

export interface BuildResult {
  /** Ordered, base64-encoded module bytes. Order matches CLI dependency-order output. */
  modules: readonly string[];
  /** Ordered hex-encoded dependency package identifiers. */
  dependencies: readonly string[];
  /** 32-byte package digest, hex-encoded. */
  digest: string;
  /** Optional warnings text from the compiler. */
  warnings?: string;
  /** Generated or migrated `Move.lock` V4 text, present when lock state changed. */
  moveLock?: string;
  /** Optional `Published.toml` artifact emitted during V0/V3 migration. */
  publishedToml?: string;
}

export interface TestOptions extends BuildOptions {
  /** Test name filter passed to the Move test runner. */
  filter?: string;
  /** Additional runner flags supported by the full-bundle test path. */
  runnerFlags?: readonly string[];
}

export interface TestResult {
  pass: number;
  fail: number;
  /** Raw runner output suitable for parity debugging. */
  output: string;
  warnings?: string;
}

/** Internal: resolved dependency descriptor consumed by the WASM compile entry. */
export interface ResolvedDependency {
  packageName: string;
  source: PackageSourceDescriptor;
  addressMapping: Readonly<Record<string, string>>;
  originalId: string;
  publishedAt: string;
  manifestDigest: string;
  dependencyNames: readonly string[];
  files: PackageFiles;
}

export type PackageSourceDescriptor =
  | { kind: 'git'; url: string; subdir: string; rev: string }
  | {
      kind: 'mvr';
      registry: { scope: string; name: string; version?: string };
      git: { url: string; subdir: string; rev: string };
      publishedAt: string;
    }
  | { kind: 'local'; path: string }
  | { kind: 'address'; address: string };
