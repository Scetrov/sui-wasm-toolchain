# Sui WASM Toolchain

Browser- and Node-capable Sui Move compiler library that matches a pinned upstream
Sui CLI release byte-for-byte without ever invoking the CLI in product code.

> Pinned release metadata lives in [`sui-version.json`](./sui-version.json). All other
> scripts, docs, and CI workflows derive version, commit, and framework-freeze data
> from that file (constitution principle II).

## Capabilities

- Compile Move packages from in-memory files in the browser or Node.js
- Resolve git, local, address, and Move Registry dependencies deterministically
- Round-trip MVR resolutions through `Move.lock` V4 for offline reproducibility
- Migrate legacy `Move.lock` V0/V3 files to V4 with traceable lineage
- Emit modules, dependency order, package digest, and `Move.lock` text matching the
  pinned upstream Sui CLI for the same inputs and environment

## What works today (M1)

The WASM compile path is real, not a placeholder. `buildMovePackage` returns
non-empty bytecode for the `nautilus/hello-move` fixture, byte-identical to the
captured pinned-CLI oracle for modules, dependency order, and package digest.
See [`specs/002-m1-wasm-compile-path/`](./specs/002-m1-wasm-compile-path/) for
the design, status, and per-task traceability of the M1 increment. Notable items:

- Real `compile_internal` body (Move package graph + Blake2b-256 digest matching
  `MovePackage::compute_digest_for_modules_and_deps`).
- Address overrides + manifest-digest verification at the WASM boundary
  (`category: "manifest_digest_mismatch"` on disagreement).
- Syscall-clean lite + full bundles, enforced by
  [`scripts/check-wasm-imports.mjs`](./scripts/check-wasm-imports.mjs) on every
  `pnpm verify`.
- `test_internal` is wired up to the JS shim and the lite-bundle rejection path
  emits `category: "test_capability_unavailable"`; the upstream `move-unit-test`
  runner integration in `test_internal` is **deferred beyond M1** (tracked as
  T034 in [`specs/002-m1-wasm-compile-path/tasks.md`](./specs/002-m1-wasm-compile-path/tasks.md)).

## Bundles

| Bundle | Purpose                | Size budget |
| ------ | ---------------------- | ----------- |
| `lite` | Build-only             | <= 6 MB     |
| `full` | Build + Move unit test | <= 13 MB    |

Both bundles share the same resolver, lockfile generator, and dependency graph code;
only the WASM payload differs.

The `lite` bundle is enforced symbol-clean by
[`scripts/check-bundle-symbols.mjs`](./scripts/check-bundle-symbols.mjs), which fails the
`pnpm verify` gate if any `move_unit_test_*` symbol leaks into `dist/lite/*_bg.wasm`
(FR-009, SC-006). Calling `testMovePackage` on the `lite` bundle raises
`CompileDiagnosticError { category: "test_capability_unavailable" }`.

> **M1 status — `test_internal`**: The `full` bundle exposes `testMovePackage`, but the
> WASM `test_internal` entry point currently returns a placeholder error pending the
> patched `move-unit-test` runner integration tracked beyond M1 (see
> [`specs/002-m1-wasm-compile-path/tasks.md`](./specs/002-m1-wasm-compile-path/tasks.md)
> tasks T031/T034). The lite-bundle symbol scan and `test_capability_unavailable`
> diagnostic are already enforced.

## Quickstart

See [`specs/001-sui-wasm-toolchain/quickstart.md`](./specs/001-sui-wasm-toolchain/quickstart.md)
for the canonical clean-checkout build and verification flow.

```sh
pnpm install
pnpm build
pnpm verify
```

## Public API

See [`specs/001-sui-wasm-toolchain/contracts/public-api.md`](./specs/001-sui-wasm-toolchain/contracts/public-api.md).

```ts
import { initMoveCompiler, buildMovePackage } from 'sui-wasm-toolchain';

await initMoveCompiler({ bundle: 'lite' });
const result = await buildMovePackage({
  files: { 'Move.toml': '...', 'sources/m.move': '...' },
  environment: 'mainnet',
});
// result.modules, result.dependencies, result.digest, result.moveLock
```

## CLI Parity Mapping

See [`CLI_PIPELINE.md`](./CLI_PIPELINE.md) for the mapping between Sui CLI commands and
this library's public API.

## Documentation

- [Specification](./specs/001-sui-wasm-toolchain/spec.md)
- [Implementation Plan](./specs/001-sui-wasm-toolchain/plan.md)
- [Data Model](./specs/001-sui-wasm-toolchain/data-model.md)
- [Quickstart](./specs/001-sui-wasm-toolchain/quickstart.md)
- [Public API Contract](./specs/001-sui-wasm-toolchain/contracts/public-api.md)
- [Per-release notes](./docs/)

## Constitution Highlights

This repository is governed by [`.specify/memory/constitution.md`](./.specify/memory/constitution.md).
Mandatory invariants:

1. Every compiler-affecting behavior matches the pinned upstream CLI release.
2. `pnpm` is the sole supported JavaScript package manager.
3. Resolution and lockfile authority live in TypeScript; Rust/WASM stays in-memory and
   compilation-only.
4. Lock-backed builds are offline-reproducible.
5. CI publish/deploy paths fail closed unless the fidelity workflow has passed on the
   exact release commit.

## License

Apache-2.0.
