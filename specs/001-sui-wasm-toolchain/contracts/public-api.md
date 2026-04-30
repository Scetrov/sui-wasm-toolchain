# Public API Contract: Sui WASM Toolchain

## Scope

This contract defines the external interfaces the library must expose to application code, test harnesses, and CI workflows.

## Exported JavaScript/WASM Surface

### `initMoveCompiler`

- **Purpose**: Prepare the selected WASM bundle for use in browser or Node.js.
- **Inputs**:
  - bundle selection: `lite` or `full`
  - optional loader configuration for locating WASM bytes in current runtime
- **Behavior**:
  - installs runtime initialization required by the underlying WASM module
  - must be safe to call once per process/runtime context before build or test operations
- **Output**:
  - a ready compiler handle or resolved initialization promise

### `buildMovePackage`

- **Purpose**: Compile one Move package from in-memory files without invoking the Sui CLI.
- **Required inputs**:
  - package file map containing `Move.toml` and source files
  - selected environment or network
- **Optional inputs**:
  - existing `Move.lock`
  - GitHub token for higher API limits
  - explicit MVR endpoint override
  - address override inputs where CLI-equivalent behavior requires them
  - metadata-stripping, warning, color, and lint flags
- **Output contract**:
  - `modules`: ordered base64-encoded module bytes
  - `dependencies`: ordered dependency identifiers as hex strings
  - `digest`: 32-byte package digest
  - `warnings`: optional compiler warnings text
  - `moveLock`: generated or migrated `Move.lock` V4 text when lock output changes
  - `publishedToml`: optional legacy-published metadata artifact when migrating older locks
- **Behavioral guarantees**:
  - output order matches pinned CLI behavior
  - MVR-backed dependencies round-trip through `Move.lock`
  - lock-backed builds succeed offline when authoritative lock state exists

### `testMovePackage`

- **Purpose**: Run Move unit tests against the in-memory package graph using the `full` bundle.
- **Required inputs**:
  - same package and dependency inputs as `buildMovePackage`
- **Optional inputs**:
  - test filters or runner flags supported by the full-bundle test path
- **Output contract**:
  - structured test summary with pass/fail counts
  - textual runner output suitable for parity debugging
  - compiler warnings when present
- **Behavioral guarantees**:
  - unavailable in `lite` bundle
  - uses same resolved dependency graph and address mapping as build path

### `fetchPackageFromGitHub`

- **Purpose**: Fetch dependency source files from GitHub for manifest crawling and fixture preparation.
- **Inputs**:
  - repository owner/name
  - immutable or mutable revision input
  - subdirectory path
  - optional GitHub token
- **Output contract**:
  - normalized file map for package contents
  - immutable pinned revision SHA
  - fetch metadata needed by resolver cache
- **Behavioral guarantees**:
  - raw file content is fetched from `raw.githubusercontent.com`
  - API quota is reserved for metadata/tree operations
  - per-build cache key is `(owner/repo@rev, path)`

## Move Registry Input Contract

- Supported manifest syntax:
  - inline dependency entry: `Dep = { r.mvr = "@scope/name" }`
  - inline dependency entry with version pin: `Dep = { r.mvr = "@scope/name@v1.0.0" }`
  - resolver block: `[r.mvr] network = "mainnet"` plus optional `endpoint`
- Resolver output must provide:
  - immutable git source descriptor: `git`, `subdir`, `rev`
  - published package address for `published_at`
  - canonical `mvr` annotation persisted into lock entries

## CI and Harness Environment Contract

- `SUI_CLI`: absolute path to pinned Sui CLI binary used as oracle.
- `SUI_REPO_OVERRIDE`: absolute path to mirrored upstream Sui source used during CLI parity runs.
- `GITHUB_TOKEN`: optional token passed to GitHub fetcher for higher rate limits.
- `MVR_ENDPOINT`: optional registry endpoint override for online MVR resolution tests.

## Non-Goals

- No registry authoring API.
- No product-path CLI wrapper.
- No local disk cache contract beyond checked-in fixtures and lockfiles.
