# Quickstart: Sui WASM Toolchain

## Goal

Stand up a clean checkout, build the WASM + TypeScript outputs, and verify parity against the pinned upstream Sui CLI release.

## Prerequisites

1. Install Node.js 20 LTS or newer.
2. Install `pnpm`.
3. Install Rust toolchain with target `wasm32-unknown-unknown`.
4. Ensure vendored host tools exist under `local-bin/bin/`.
5. Ensure pinned upstream CLI binary and optional mirrored upstream Sui source tarball are available for verification.

## Clean Checkout Flow

1. Install JavaScript dependencies.

```sh
pnpm install
```

2. Build WASM and JavaScript bundles.

```sh
pnpm build
```

3. Run full verification against the pinned CLI oracle.

```sh
SUI_CLI=/abs/path/to/sui \
SUI_REPO_OVERRIDE=/abs/path/to/sui-src \
GITHUB_TOKEN=${GITHUB_TOKEN:-} \
MVR_ENDPOINT=${MVR_ENDPOINT:-} \
pnpm verify
```

## Common Development Loops

### Fast build-only parity smoke check

```sh
pnpm build
node test/integration/fidelity_test.mjs lite
```

### Full parity run for all fixtures

```sh
SUI_CLI=/abs/path/to/sui \
SUI_REPO_OVERRIDE=/abs/path/to/sui-src \
pnpm test:integration
```

### Type and lint gates

```sh
pnpm typecheck
pnpm lint
pnpm format:check
```

## Expected Outputs

- `sui-move-wasm/pkg/` contains generated WASM package bindings.
- `dist/lite/` contains build-only distribution.
- `dist/full/` contains build + test distribution.
- fixture directories may contain cached CLI dump JSON files keyed by pinned Sui version.

## Failure Triage

1. If lock output differs, diff CLI-generated and WASM-generated `Move.lock` text before changing resolver behavior.
2. If WASM build fails on a native-only dependency, add or extend a stub/override instead of disabling consumer functionality.
3. If MVR resolution fails offline, confirm the fixture already contains a pinned V4 lock entry with `mvr` annotation and immutable git source.
4. If deploy gate fails, confirm the fidelity workflow succeeded on the exact commit being released.
