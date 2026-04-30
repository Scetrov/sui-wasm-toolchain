# Implementation Plan: Sui WASM Toolchain

**Branch**: `[001-sui-wasm-toolchain]` | **Date**: 2026-04-30 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/001-sui-wasm-toolchain/spec.md`

**Note**: This plan covers Phase 0 research and Phase 1 design outputs for a TypeScript + Rust/WASM compiler library with deterministic parity against a pinned Sui CLI release.

## Summary

Build a production-grade Sui Move compiler toolchain that runs in browser and Node.js without invoking the Sui CLI in product code, while matching pinned CLI outputs byte-for-byte for modules, dependency ordering, digest, and `Move.lock` V4 text. Delivery splits work across typed TypeScript resolution and lockfile generation, a narrow Rust/WASM compilation core, deterministic build tooling, a Move Registry resolver that round-trips through lockfiles, fixture-based parity verification, and CI/release gates that fail closed.

## Technical Context

**Language/Version**: TypeScript 5.x for resolver/build tooling, Rust edition 2024 targeting `wasm32-unknown-unknown`, Node.js 20 LTS for local/CI orchestration, POSIX shell for helper scripts  
**Primary Dependencies**: `pnpm`, `typescript`, `tsup`, `eslint` + `typescript-eslint`, `prettier`, vendored `wasm-bindgen`, vendored `wasm2es6js`, `wasm-pack`, pinned upstream Sui crates overlaid into `sui-move-wasm`, GitHub REST + raw-content fetching, optional `gh` CLI in CI gate steps  
**Storage**: Repository files only: `sui-version.json`, source files, `Move.lock`, fixture caches, generated docs, release asset metadata; no service database  
**Testing**: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`, `pnpm verify`, Node-driven integration parity harness, bundle-size assertions, optional Rust-side unit coverage through the full bundle  
**Target Platform**: Browser consumers, Node.js consumers, Linux x86_64 CI runners, Rust `wasm32-unknown-unknown` compilation target  
**Project Type**: Library + WASM compiler crate + deterministic build pipeline + CI-verified release workflow  
**Performance Goals**: Idempotent rebuilds when pinned Sui checkout already matches target SHA, no registry calls when lock is authoritative, `dist/lite` <= 6 MB, `dist/full` <= 13 MB, parity harness reuses cached CLI dumps when version matches  
**Constraints**: Product path must not invoke Sui CLI, all release metadata must come from `sui-version.json`, lock-backed builds must remain offline-reproducible, JS owns resolution/lockfiles, Rust must stay in-memory and WASM-portable, GitHub Actions is mandatory CI/CD path, fixtures must use synthetic/public data only  
**Scale/Scope**: Single repository with root package metadata, one TypeScript resolver surface, one Rust WASM crate, one deterministic build script, four integration fixture groups, two release bundles, and release notes per pinned Sui version

## Constitution Check

_GATE: Passed before Phase 0 research. Re-checked after Phase 1 design; no violations introduced._

- [x] All Sui version, commit, and framework-freeze references come from `sui-version.json`.
- [x] All JavaScript dependency installation, lockfile updates, and script execution use `pnpm`.
- [x] All required CI, publish, and deploy automation is defined in GitHub Actions workflows under `.github/workflows/`.
- [x] The plan explains how parity will be preserved for modules, dependency ordering, digest, and `Move.lock` V4 output.
- [x] The plan preserves deterministic clean-checkout builds and lock-backed offline reproducibility.
- [x] The JS/WASM boundary is explicit: TypeScript owns resolution and lockfiles; Rust/WASM stays in-memory and portable.
- [x] Verification work is planned for `typecheck`, `lint`, `format:check`, `build`, bundle limits, fixture parity, CI gates, and required documentation updates.
- [x] If release behavior changes, the plan explains how automated releases create and protect release tags without manual tagging steps.

Plan note: prompt examples use `npm run ...` names, but contributor workflow, dependency locking, and automation remain `pnpm`-authoritative per constitution. Script names stay compatible with both invocation styles where helpful.

## Project Structure

### Documentation (this feature)

```text
specs/001-sui-wasm-toolchain/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── public-api.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── index.ts
├── resolver.ts
├── dependencyGraph.ts
├── resolvedGraph.ts
├── compilationDependencies.ts
├── packageFetcher.ts
├── fetcher.ts
├── mvrResolver.ts
├── lockfileGenerator.ts
├── lockfileMigration.ts
├── tomlParser.ts
└── sui_move_wasm.js.d.ts

sui-move-wasm/
├── Cargo.toml
├── build.rs
├── build.sh
├── src/
└── overrides/

scripts/
├── build-config.json
├── build-wasm.mjs
├── stubs/
└── templates/

test/integration/
├── fidelity_test.mjs
├── transactionAnalyzer.mjs
└── fixtures/

docs/
.github/workflows/
local-bin/bin/
```

**Structure Decision**: Keep one library-oriented root layout. TypeScript owns package resolution, fetch, graph hydration, MVR handling, and lockfile generation under `src/`; Rust/WASM stays isolated in `sui-move-wasm/`; upstream patching and vendored-tool orchestration live in `scripts/`; parity fixtures and oracle comparison remain under `test/integration/`; CI and release automation stay in `.github/workflows/`; release notes live in `docs/` with a per-version file such as `docs/v1.68.0.md`.

## Phase 0: Research Focus

1. Confirm source-of-truth release strategy for `sui-version.json`, including how implementation will discover the exact upstream commit and framework freeze without hardcoding version strings elsewhere.
2. Fix the JS/WASM ownership boundary so address resolution, lock precedence, MVR hydration, and published/original ID handling remain TypeScript-owned while Rust consumes pre-resolved package groups only.
3. Choose deterministic build and patching strategy for the Sui workspace overlay, crate stubbing, vendored tool usage, and cheap idempotent rebuilds.
4. Define fidelity verification strategy, including fixture cache reuse, offline lock-backed MVR builds, bundle-size enforcement, and fail-closed publish gating.

Research output: [research.md](./research.md)

## Phase 1: Design Focus

1. Model pinned release metadata, build inputs, package graph nodes, Move Registry resolutions, lockfile entries, fixture expectations, and verification evidence.
2. Define external contracts for the public JS/WASM API and CI-facing environment variables.
3. Capture contributor validation flow for clean-checkout build, parity verification, and release-gate rehearsal.
4. Re-check constitution gates after design artifacts are in place.

Design outputs:

- [data-model.md](./data-model.md)
- [contracts/public-api.md](./contracts/public-api.md)
- [quickstart.md](./quickstart.md)

## Phase 2: Implementation Strategy

1. Establish root metadata and repository skeleton: add `sui-version.json`, package metadata, TS config, lint/format/build scripts, docs placeholders, workflow files, and vendored-tool locations.
2. Build deterministic WASM pipeline: implement `scripts/build-wasm.mjs`, workspace patching, per-version source overrides, hollow stubs, vendored override copying, and post-processing into `full` and `lite` JS/WASM distributions.
3. Implement Rust compiler crate: expose compiler init/build/test entry points, consume JS-resolved package groups, preserve compiler dependency order, and keep TOML parsing filesystem-free.
4. Implement TypeScript resolver stack: graph hydration from `Move.lock`, manifest crawling fallback, SHA pinning, digest generation, address-precedence handling, system-package filtering, and package-fetch caching.
5. Add Move Registry resolution: parse `r.mvr` syntax, resolve endpoint/network selection, persist lock annotations, support offline lock reuse, and surface explicit unavailability errors.
6. Build verification harness and fixtures: add cached CLI dumps, MVR fixture coverage, offline-path checks, quarantine rules, and bundle-size assertions.
7. Wire CI/release gates and docs: fidelity workflow, deploy gate, README, CLI pipeline mapping, prompt archival, and per-release notes.

## Risks and Mitigations

- Upstream Sui workspace drift may pull new native-only crates into the graph. Mitigation: keep stub registry centralized in `scripts/build-config.json` and extend hollow replacements instead of weakening consumer features.
- Lockfile parity bugs may hide inside serializer ordering or manifest-digest generation. Mitigation: treat CLI-generated `Move.lock` as byte oracle and diff serialized trigger data before changing downstream logic.
- MVR online/offline behavior may diverge if lock annotations are underspecified. Mitigation: persist both immutable git source and registry identity in pinned lock entries and test online + lock-only modes in the same fixture family.
- `npm` vs `pnpm` wording drift could break reproducibility guidance. Mitigation: keep documented contributor flow and CI on `pnpm`, while retaining npm-compatible script names only as an invocation convenience.

## Complexity Tracking

No constitution violations require justification at planning time.

Post-design re-check: passed. Research, data model, quickstart, and public contract artifacts preserve single-source release metadata, `pnpm` authority, JS/WASM split, offline lock semantics, and GitHub Actions release gates.
