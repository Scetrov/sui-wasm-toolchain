# Implementation Plan: Real WASM Compile Path (Roadmap M1)

**Branch**: `002-m1-wasm-compile-path` | **Date**: 2026-04-30 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `specs/002-m1-wasm-compile-path/spec.md`

## Summary

Replace the placeholder `compile_internal` and `test_internal` errors in
[sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) with a real Move compile + test pipeline
that produces byte-identical modules, dependency order, and 32-byte package digest matching the
pinned upstream Sui release in [sui-version.json](../../sui-version.json) (`1.68.0` @
`16bf4d124ac5d9fbe9314552d02cfdf55e30d377`). Two halves: (a) finish the deterministic vendor +
overlay pipeline in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs) so the patched upstream
`move-package` and `move-compiler` crates are available to the WASM crate, and (b) wire those
crates into `compile_internal` / `test_internal` so a fully-resolved `CompileInput` produces real
bytecode without any native filesystem, network, threading, or TLS syscall along the
`wasm32-unknown-unknown` compile path.

Approach (anchored to clarifications):

1. Vendor pinned upstream via tarball download from
   `https://codeload.github.com/MystenLabs/sui/tar.gz/<sha>` with SHA-256 verification recorded in
   `sui-version.json`; extract under `sui-move-wasm/vendor/sui` only after checksum success.
2. Apply overlay deterministically (insert `sui-move-wasm` member, prune configured members, copy
   per-version overrides, apply stub registry); mark success with a `.overlay-applied` sentinel;
   on failure remove the sentinel only and leave the broken tree on disk for diagnostics.
3. Build for `wasm32-unknown-unknown`, single-threaded; any thread-using upstream crate is stubbed
   or pruned, never resolved by enabling target threading.
4. Inside the patched workspace, replace placeholder `compile_internal` with a real call into
   `move-package::BuildConfig` + `move-compiler` driven from the resolver-supplied in-memory
   `CompileInput`; compute the 32-byte digest using the upstream `move-package` algorithm.
5. Wire `test_internal` (full bundle only) into `move-unit-test` over an in-memory FS.
6. Smoke `nautilus/hello-move`; report parity per fixture, treating fixtures without captured CLI
   oracles as "oracle pending" without blocking M1.

## Technical Context

**Language/Version**: TypeScript 5.x (Node 20 LTS), Rust edition 2024 (toolchain pinned via
`rust-toolchain.toml` in patched workspace).
**Primary Dependencies**: Patched upstream `move-package`, `move-compiler`, `move-unit-test`,
`move-binary-format`, `move-symbol-pool`; `wasm-bindgen 0.2.95`, `wasm2es6js 0.2.95`,
`wasm-pack 0.13.0` (vendored under `local-bin/bin/`); existing TS resolver stack.
**Storage**: None on the WASM compile path. Vendored upstream tree on disk under
`sui-move-wasm/vendor/sui` is the only filesystem state introduced; sentinel file
`.overlay-applied` records overlay success. Fixture inputs and CLI oracle dumps live under
`test/integration/fixtures/`.
**Testing**: `pnpm verify` (typecheck, lint, format:check), `cargo build --target
wasm32-unknown-unknown --features build` and `... --features build,test`, fixture parity harness
[test/integration/fidelity_test.mjs](../../test/integration/fidelity_test.mjs), bundle-symbol scan
(no Move unit-test symbols in `lite`), WASM import-section scan (no native syscalls).
**Target Platform**: `wasm32-unknown-unknown` (browser + Node 20), single-threaded, no atomics or
shared memory. JS host is browser ES2022 and Node 20 ESM/CJS.
**Project Type**: Compiler library (TypeScript + WASM crate) consumed by browser and Node apps.
**Performance Goals**: M1 budgets on Node 20 — cold-start (first `compile_internal` call after
WASM instantiation) ≤ 2 s; warm `nautilus/hello-move` compile ≤ 1 s; peak WASM linear memory
≤ 256 MB. CI captures these on every run and fails when any budget is exceeded.
**Constraints**: Zero CLI invocation in product path; zero native FS/network/thread/TLS imports in
the produced `.wasm`; deterministic outputs across repeated and concurrent invocations on the same
WASM instance; clean-checkout reproducibility with only `sui-version.json`,
`scripts/build-config.json`, `sui-move-wasm/overrides/`, and the stub registry as inputs.
**Scale/Scope**: One WASM crate (`sui-move-wasm`), one build orchestrator
(`scripts/build-wasm.mjs`), three stub crates (`rocksdb`, `tokio-rustls`, `fastcrypto-zkp`) plus
any new stubs the audit demands; five existing fixture families used as parity inputs once
oracles are captured.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] All Sui version, commit, and framework-freeze references come from `sui-version.json`.
      Vendoring URL is built from `sui-version.json#commit`; build orchestrator already reads
      pinned metadata from this file ([scripts/build-wasm.mjs](../../scripts/build-wasm.mjs)).
- [x] All JavaScript dependency installation, lockfile updates, and script execution use `pnpm`.
      No new JS dependencies required by M1; existing `pnpm-lock.yaml` is authoritative.
- [x] All required CI, publish, and deploy automation is defined in GitHub Actions workflows under
      `.github/workflows/`. M1 updates the fidelity workflow only; no new platforms introduced.
- [x] The plan explains how parity will be preserved for modules, dependency ordering, digest, and
      `Move.lock` V4 output. Modules + ordering + digest produced by patched upstream
      `move-package` / `move-compiler`; `Move.lock` text remains JS-side and embeds the
      parity-correct digest.
- [x] The plan preserves deterministic clean-checkout builds and lock-backed offline
      reproducibility. Tarball + SHA-256 vendoring is the only network step; once
      `sui-move-wasm/vendor/sui` is populated, rebuilds are offline.
- [x] The JS/WASM boundary is explicit: TypeScript owns resolution and lockfiles; Rust/WASM stays
      in-memory and portable. JS continues to build `CompileInput`; Rust crate consumes only that
      input plus its compiled-in patched workspace.
- [x] Verification work is planned for `typecheck`, `lint`, `format:check`, `build`, bundle limits,
      fixture parity, CI gates, and required documentation updates. See Phase 1 contracts and
      [quickstart.md](quickstart.md).
- [x] If release behavior changes, the plan explains how automated releases create and protect
      release tags without manual tagging steps. Release behavior unchanged by M1; deploy gate
      continues to require fidelity success on the exact release commit.

## Project Structure

### Documentation (this feature)

```text
specs/002-m1-wasm-compile-path/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   ├── build-pipeline.md        # vendor + overlay + cargo-build contract
│   └── wasm-compile-internal.md # Rust entry-point input/output + diagnostics contract
├── checklists/
│   └── requirements.md  # spec quality checklist (already present)
└── tasks.md             # Phase 2 output (NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/                                 # TS resolver / lockfile / fetcher (unchanged by M1)
├── compiler-pipeline.ts             # passes CompileInput into WASM
├── resolver.ts
├── resolvedGraph.ts
├── compilationDependencies.ts
├── lockfileGenerator.ts
├── lockfileMigration.ts
└── wasm-loader.ts

sui-move-wasm/                       # WASM crate (M1 changes here)
├── Cargo.toml
├── build.rs
├── build.sh
├── src/
│   ├── lib.rs                       # compile_internal / test_internal real impls
│   └── manifest.rs
├── overrides/                       # per-version source overrides
└── vendor/sui/                      # populated by scripts/build-wasm.mjs (M1)
    └── .overlay-applied             # sentinel; absence triggers re-vendor + re-overlay

scripts/                             # build orchestration (M1 changes here)
├── build-config.json                # stub registry + bundle config (single source of truth)
├── build-wasm.mjs                   # vendor + overlay + cargo build + post-process
├── stubs/
│   ├── rocksdb/
│   ├── tokio-rustls/
│   └── fastcrypto-zkp/
└── templates/

test/integration/                    # parity harness + fixtures
├── fidelity_test.mjs
├── transactionAnalyzer.mjs
└── fixtures/
    ├── apps/
    ├── deepbook/
    ├── mvr/
    └── nautilus/hello-move          # M1 smoke fixture

.github/workflows/                   # CI gates (fidelity + deploy)
local-bin/bin/                       # vendored host tools (wasm-bindgen etc.)
```

**Structure Decision**: Existing repo layout is sufficient. M1 adds no new top-level directories.
Per-version source overrides land in `sui-move-wasm/overrides/<version>/`, new stub crates land
in `scripts/stubs/<crate>/` and are registered in `scripts/build-config.json#stubs`. Vendored
upstream lives at `sui-move-wasm/vendor/sui` and is never committed (gitignored).

## Complexity Tracking

> No constitution violations. Table left empty intentionally.

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --------- | ---------- | ------------------------------------ |
| —         | —          | —                                    |
