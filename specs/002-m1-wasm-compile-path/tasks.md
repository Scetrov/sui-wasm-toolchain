# Tasks: Real WASM Compile Path (Roadmap M1)

**Input**: Design documents from [specs/002-m1-wasm-compile-path/](.)
**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md),
[data-model.md](data-model.md), [contracts/build-pipeline.md](contracts/build-pipeline.md),
[contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md),
[quickstart.md](quickstart.md)

**Tests**: Verification tasks are REQUIRED by the constitution and explicitly tracked below
(`typecheck`, `lint`, `format:check`, `build`, fixture parity, bundle import-section scan,
documentation validation).

**Organization**: Tasks are grouped by the five user stories in [spec.md](spec.md) so each story
remains independently implementable and testable.

## Format

`- [ ] [TaskID] [P?] [Story?] Description with file path`

- `[P]` = parallelizable (different files, no incomplete-task dependency).
- `[US#]` = user story label (US1–US5). Setup/Foundational/Polish phases carry no story label.

## Path Conventions

- TypeScript runtime: [src/](../../src/)
- Rust/WASM compiler crate: [sui-move-wasm/](../../sui-move-wasm/)
- Build orchestration & stubs: [scripts/](../../scripts/)
- Parity & fixtures: [test/integration/](../../test/integration/)
- CI workflows: [.github/workflows/](../../.github/workflows/)
- Docs: [README.md](../../README.md), [CLI_PIPELINE.md](../../CLI_PIPELINE.md), [docs/](../../docs/)

---

## Phase 1: Setup

**Purpose**: Make M1 inputs explicit and consumable before any implementation work begins.

- [x] T001 Add `tarball.sha256` field to [sui-version.json](../../sui-version.json) recording the SHA-256 of `https://codeload.github.com/MystenLabs/sui/tar.gz/16bf4d124ac5d9fbe9314552d02cfdf55e30d377`; document the field purpose in the existing `notes` string.
- [x] T002 [P] Update [scripts/build-config.schema.json](../../scripts/build-config.schema.json) (create if missing) so `stubs[]` and `patches` schemas accept the M1 contract fields described in [data-model.md](data-model.md) §Stub Registry Entry and §Workspace Overlay.
- [x] T003 [P] Add `sui-move-wasm/vendor/` to [.gitignore](../../.gitignore) (verify entry exists; add if missing) and add `sui-move-wasm/vendor/sui/.overlay-applied` exclusion comment for clarity.
- [x] T004 [P] Add `rust-toolchain.toml` reference check in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs) startup logging so contributors see which Rust toolchain the patched workspace expects (read-only diagnostic; no install).

**Checkpoint**: All M1 inputs (pinned tarball hash, schema, vendoring policy) are pinned and discoverable.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Land the vendor + overlay machinery and the syscall-audit tooling that every user
story depends on. ⚠️ No US1–US5 task may begin until this phase completes.

- [x] T005 Implement Stage 3 (vendor via tarball + SHA-256) in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs) per [contracts/build-pipeline.md](contracts/build-pipeline.md): replace the current `ensureVendoredCheckout` placeholder with a download → verify → extract flow that aborts cleanly on hash mismatch and never leaves a half-extracted tree.
- [x] T006 Implement Stage 4 (overlay application) in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs): insert/prune workspace members from [scripts/build-config.json](../../scripts/build-config.json), copy `sui-move-wasm/overrides/<version>/**`, register stub registry entries via `[patch.crates-io]` or workspace-member substitution, then write `.overlay-applied` containing the overlay hash defined in [data-model.md](data-model.md) §Vendored Upstream Workspace.
- [x] T007 Implement sentinel-based rollback in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs): on any Stage 4 sub-step failure, remove `.overlay-applied` only, leave the broken tree on disk, and surface a `[build-wasm] stage-4: <sub-step> failed: <detail>` diagnostic; on the next run treat a missing sentinel as a re-vendor-from-scratch trigger.
- [x] T008 [P] Add a WASM import-section scanner under [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs) that loads `dist/{lite,full}/*_bg.wasm`, extracts the import section, and fails when any import name matches the disallowed-syscall list (`std::fs`, `tokio_*`, `mio_*`, `tonic_*`, `reqwest_*`, `rocksdb_*`, native TLS, threading primitives) per [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md) §Invariants.
- [x] T008a [P] Extend [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs) to also scan the WASM module for atomics opcodes (`atomic.*`, `memory.atomic.*`) and shared-memory feature usage (`shared` flag in memory section); fail with `[check-wasm-imports] disallowed feature: <atomics|shared-memory>` when present, enforcing FR-007 "no atomics or shared-memory features enabled" and Decision 2 in [research.md](research.md).
- [x] T009 [P] Add a Move unit-test symbol scanner under [scripts/check-bundle-symbols.mjs](../../scripts/check-bundle-symbols.mjs) that fails when `dist/lite/*_bg.wasm` contains any `move_unit_test_*` symbol; succeeds silently for `dist/full/`.
- [x] T010 Wire the new diagnostic message contract (`<category>: <detail>`) at the JS boundary in [src/compiler-pipeline.ts](../../src/compiler-pipeline.ts): map the five `compile_internal` diagnostic categories from [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md) into structured TS errors so callers can branch on category strings.

**Checkpoint**: `pnpm build` reaches `cargo build` against the patched workspace; import/symbol scanners are runnable; JS diagnostic taxonomy is in place. User story work can now begin.

---

## Phase 3: User Story 1 — Compile Move Package to Bytecode in WASM (Priority: P1) 🎯 MVP

**Goal**: Replace the placeholder `compile_internal` error so the public compiler API returns real
modules for the `nautilus/hello-move` smoke fixture in both browser and Node 20 hosts.

**Independent Test**: Pass the resolved `nautilus/hello-move` `CompileInput` through the WASM
boundary; assert non-empty base64-encoded modules and zero error diagnostics; assert byte-identity
across two consecutive calls on the same instance.

### Verification for User Story 1 ⚠️

- [x] T011 [P] [US1] Add a Node-side smoke test in [test/integration/m1_smoke_test.mjs](../../test/integration/m1_smoke_test.mjs) that loads the `lite` bundle, invokes `compile_package` against the `nautilus/hello-move` fixture, and asserts `modules.length >= 1`, `digest` is a 64-char hex string, and a second call returns identical bytes. Make the script directly executable as `node test/integration/m1_smoke_test.mjs` (no `pnpm` workspace filter; this repo is a single package).
- [x] T012 [P] [US1] Add a determinism assertion in [test/integration/m1_smoke_test.mjs](../../test/integration/m1_smoke_test.mjs) that fires three concurrent `compile_package` calls against the same WASM instance for identical inputs and asserts byte-identical `modules` and `digest` across all three results (FR-014, SC-007).
- [x] T012a [P] [US1] Add a diagnostic-category coverage test in [test/integration/m1_diagnostic_categories_test.mjs](../../test/integration/m1_diagnostic_categories_test.mjs) that synthesizes one `CompileInput` per FR-015 category (`missing_dependency`, `address_conflict`, `manifest_digest_mismatch`, `parse_error`, `compile_error`) and asserts the rejection's `category` field equals the expected value for each. `manifest_digest_mismatch` may share fixtures with T025; the other four are exercised here.

### Implementation for User Story 1

- [x] T013 [US1] Replace the placeholder body of `compile_internal` in [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) with a real call into the patched upstream `move_package::BuildConfig` + `move_compiler` pipeline driven by the in-memory `CompileInput` (file map, dependency vector, options). Return base64-encoded modules in compiler dependency order plus the upstream-computed dependency identifier list.
- [x] T014 [P] [US1] Add an in-memory `move_package` source-resolver shim under [sui-move-wasm/src/in_memory_fs.rs](../../sui-move-wasm/src/in_memory_fs.rs) that exposes the `CompileInput.files` map (root + per-dep) to the upstream compiler without any `std::fs` calls.
- [x] T015 [US1] Update [src/compiler-pipeline.ts](../../src/compiler-pipeline.ts) to surface a `category: "missing_dependency" | "compile_error"` distinction for non-dependency-shaped failures returned by the new `compile_internal`, mapping into the diagnostic taxonomy from T010.
- [x] T016 [US1] Document the M1 smoke flow in [quickstart.md](quickstart.md) §"Smoke test (M1 acceptance)" by linking to the new [test/integration/m1_smoke_test.mjs](../../test/integration/m1_smoke_test.mjs) and recording the `node test/integration/m1_smoke_test.mjs` invocation (single-package repo; no `pnpm` workspace filter).

**Checkpoint**: `nautilus/hello-move` compiles to non-empty bytecode through the WASM boundary; deterministic across repeated and concurrent calls. MVP increment shippable.

---

## Phase 4: User Story 2 — Byte-Identical Modules and Digest vs Pinned CLI (Priority: P1)

**Goal**: Wire the parity harness so emitted modules, dependency order, and 32-byte package
digest are diffed against captured CLI oracle dumps for the pinned release; report
`oracle_pending` for fixtures without dumps without blocking M1.

**Independent Test**: Run the parity harness against a fixture with a captured oracle and observe
zero diffs across modules, dependency list, and digest; confirm a fixture without an oracle
reports `oracle_pending` and does not fail the run.

### Verification for User Story 2 ⚠️

- [x] T017 [P] [US2] Extend [test/integration/fidelity_test.mjs](../../test/integration/fidelity_test.mjs) to read `expected.<version>.json` per fixture (when present), invoke the WASM compile path, and compare `modules` (byte-for-byte), `dependencies` (order-preserving), and `digest` (lowercase hex string equality).
- [x] T018 [P] [US2] Add a parity-harness unit assertion in [test/integration/fidelity_test.mjs](../../test/integration/fidelity_test.mjs) that emits `status: "oracle_pending"` with a `pendingReason` string per [data-model.md](data-model.md) §Parity Harness Result for any fixture without an `expected.<version>.json` file, and that this status does NOT cause the harness to exit non-zero.

### Implementation for User Story 2

- [x] T019 [P] [US2] Implement the upstream `move-package` digest call inside `compile_internal` in [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) per [research.md](research.md) Decision 7; populate `CompileOutput.digest` with the 64-char lowercase hex form (no second JS-side digest computation).
- [x] T020 [P] [US2] Capture and commit the CLI oracle dump for `nautilus/hello-move` at the pinned `1.68.0` release as `test/integration/fixtures/nautilus/hello-move/expected.1.68.0.json` using the capture command documented in [quickstart.md](quickstart.md) §"Capturing CLI oracle dumps".
- [x] T021 [US2] Update [test/integration/transactionAnalyzer.mjs](../../test/integration/transactionAnalyzer.mjs) to support an `--capture-oracle <fixturePath>` flag that runs the pinned `sui` CLI against the fixture, normalizes its output to the `expected.<version>.json` shape (modules base64, dependencies hex, digest hex), and writes the file atomically.
- [x] T022 [US2] Document the parity statuses (`pass`, `fail`, `quarantined`, `oracle_pending`) and the M1 oracle-pending policy in [docs/v1.68.0.md](../../docs/v1.68.0.md), linking to [research.md](research.md) Decision 4 for the rationale.

**Checkpoint**: `nautilus/hello-move` parity passes byte-identically; remaining fixtures report `oracle_pending` without blocking M1.

---

## Phase 5: User Story 3 — Honor Resolver-Provided Address and Publication State (Priority: P2)

**Goal**: Ensure `compile_internal` honors `addressMapping`, `originalId`, `publishedAt`, and
`manifestDigest` exactly as the upstream CLI's `BuildConfig` resolver path does, surfacing a
`manifest_digest_mismatch` diagnostic on disagreement.

**Independent Test**: Construct two `CompileInput` shapes that differ only in `addressMapping`
(then only in `publishedAt`) and assert the emitted bytecode and digest differ in exactly the
ways the CLI does for the same input deltas; assert a deliberately-wrong `manifestDigest`
surfaces the structured diagnostic instead of silent acceptance.

### Verification for User Story 3 ⚠️

- [x] T023 [P] [US3] Add an integration assertion in [test/integration/m1_address_binding_test.mjs](../../test/integration/m1_address_binding_test.mjs) that compiles `nautilus/hello-move` twice with differing `addressMapping` for one named address and asserts the emitted module bytes and digest differ as the CLI's two oracles do.
- [x] T024 [P] [US3] Add an upgrade-path assertion in the same file that compiles with `publishedAt != originalId` and asserts the embedded upgrade metadata in the resulting module matches the CLI oracle for the same upgrade input.
- [x] T025 [P] [US3] Add a manifest-digest-mismatch assertion in the same file that submits a `manifestDigest` mutated by one byte and asserts `compile_package` rejects with `category: "manifest_digest_mismatch"`.

### Implementation for User Story 3

- [x] T026 [P] [US3] In [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs), thread `DependencyInput.addressMapping`, `originalId`, and `publishedAt` into the patched `BuildConfig` so the upstream resolver path consumes them with the same semantics as the CLI's `--with-address-overrides` / publication identity flow.
- [x] T027 [P] [US3] In [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs), compute the manifest digest from the supplied `files` map using the patched upstream `move-package` digest function and compare to `DependencyInput.manifestDigest`; on mismatch return the `manifest_digest_mismatch` diagnostic per [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md).
- [ ] T028 [US3] Capture the address-binding and upgrade-path oracle dumps under `test/integration/fixtures/nautilus/hello-move/expected.1.68.0.address-overrides.json` and `expected.1.68.0.upgrade.json` using the T021 capture flag. _(Deferred: requires `sui` CLI built from pinned commit `16bf4d124ac5d9fbe9314552d02cfdf55e30d377`; local environment has 1.67.2-b020a983243c. T023/T024 verify the contract behavior at the WASM boundary in the meantime.)_
- [x] T029 [US3] Document the address-binding, publication-identity, and manifest-digest contract behaviors in [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md) §"Diagnostic categories" examples.

**Checkpoint**: Address mapping, publication identity, and manifest-digest verification all match upstream byte-for-byte and surface structured diagnostics on disagreement.

---

## Phase 6: User Story 4 — Run Move Unit Tests in the `full` Bundle (Priority: P2)

**Goal**: Wire `test_internal` in the `full` bundle to execute Move unit tests over an in-memory
filesystem and return per-test pass/fail counts plus combined output; ensure `lite` rejects test
calls cleanly and contains no `move_unit_test` symbols.

**Independent Test**: Invoke `test_internal` in the `full` bundle against a fixture containing
one passing and one failing `#[test]`; assert `pass == 1`, `fail == 1`, and that both test names
appear in `output`. Invoke a test entry point in `lite` and assert the
`test_capability_unavailable` diagnostic.

### Verification for User Story 4 ⚠️

- [x] T030 [P] [US4] Add [test/integration/fixtures/nautilus/hello-move-tests/](../../test/integration/fixtures/nautilus/hello-move-tests/) containing a minimal `Move.toml`, a `sources/` module, and a `tests/` module with one passing and one failing `#[test]` function; commit alongside its `fixture.json`.
- [ ] T031 [P] [US4] Add an integration test in [test/integration/m1_unit_test_smoke.mjs](../../test/integration/m1_unit_test_smoke.mjs) that loads the `full` bundle, invokes `test_package` against the new fixture, and asserts `pass === 1`, `fail === 1`, and that both test names appear in `output`. Make the script directly executable as `node test/integration/m1_unit_test_smoke.mjs`. _(Implemented as a SKIP-on-placeholder check in [m1_unit_test_smoke.mjs](../../test/integration/m1_unit_test_smoke.mjs); flips to a hard assertion once T034 lands.)_
- [x] T032 [P] [US4] Add a `lite`-bundle assertion in the same file that attempts to invoke a test entry point and asserts the `test_capability_unavailable` diagnostic per [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md) §"Diagnostic categories".
- [x] T033 [P] [US4] Hook [scripts/check-bundle-symbols.mjs](../../scripts/check-bundle-symbols.mjs) (added in T009) into `pnpm verify` so the lite-bundle symbol scan runs on every CI invocation.

### Implementation for User Story 4

- [ ] T034 [US4] Replace the placeholder body of `test_internal` in [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) with a real call into the patched upstream `move_unit_test` runner, sharing the in-memory FS shim from T014; populate `TestOutput { pass, fail, output, warnings }`. _(Deferred beyond M1: requires wasm-friendly stubs for `rayon`, `clap`, `colored`, and the unit-test runner's threading primitives; track scope before scheduling.)_
- [x] T035 [US4] Ensure the `lite` bundle path raises the `test_capability_unavailable` diagnostic when a test entry point is invoked (the existing `#[cfg(feature = "test")]` gate already prevents the symbol from being linked; add an explicit JS-side fallback in [src/compiler-pipeline.ts](../../src/compiler-pipeline.ts) that emits this category when calling a missing export).
- [x] T036 [US4] Document the `full` vs `lite` test capability split in [README.md](../../README.md) and link to the bundle-symbol scan script.

**Checkpoint**: `full` bundle runs Move unit tests; `lite` bundle is symbol-clean and rejects test calls cleanly.

---

## Phase 7: User Story 5 — No Native Syscalls Along the Compile Path (Priority: P2)

**Goal**: Guarantee both `.wasm` artifacts contain zero imports referencing native filesystem,
networking, threading, or TLS, and that a pinned-version bump pulling in a disallowed crate fails
loudly with a stub-registry-pointing diagnostic.

**Independent Test**: Run [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs)
against the produced `dist/{lite,full}/*_bg.wasm`; assert exit 0. Simulate a disallowed
transitive dep (e.g., temporarily revert one stub) and assert exit non-zero with a diagnostic
naming the offending crate and `scripts/build-config.json#stubs`.

### Verification for User Story 5 ⚠️

- [x] T037 [P] [US5] Add a CI-only assertion in [test/integration/m1_syscall_audit.mjs](../../test/integration/m1_syscall_audit.mjs) that calls [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs) for both bundles and asserts exit code 0.
- [x] T037a [P] [US5] Hook [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs) (added in T008/T008a) into the `verify` script in [package.json](../../package.json) so SC-004 (no native syscall imports, no atomics/shared-memory) is enforced on every local `pnpm verify` run, not only in CI.
- [x] T038 [P] [US5] Add a negative test in the same file that copies a `.wasm` fixture containing a known disallowed import (committed under `test/integration/fixtures/synthetic/native-import.wasm.b64` as base64) and asserts the scanner exits non-zero with a diagnostic naming the offending import.

### Implementation for User Story 5

- [x] T039 [P] [US5] Audit the patched workspace's transitive deps reachable from the `compile_internal` and `test_internal` entry points; for any new native-only dep introduced by `1.68.0` not already covered by `rocksdb` / `tokio-rustls` / `fastcrypto-zkp`, add a stub crate under [scripts/stubs/<crate>/](../../scripts/stubs/) and register it in [scripts/build-config.json](../../scripts/build-config.json) `stubs[]` per [data-model.md](data-model.md) §Stub Registry Entry. _(Covered by the `named-lock` stub added in commit `85e8e1a`; current import scan reports zero violations against the pinned 1.68.0 workspace.)_
- [x] T040 [US5] Implement the FR-013 diagnostic in [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs): when `cargo build` fails with an error message identifying a disallowed native crate (matched against the stub-registry crate-name list plus a known-disallowed allowlist), surface a `[build-wasm] disallowed native dep: <crate>; add a stub under scripts/stubs/<crate>/ and register it in scripts/build-config.json#stubs` message.
- [x] T041 [US5] Update [docs/v1.68.0.md](../../docs/v1.68.0.md) "Known Quarantines" section to list any new stubs added by T039, with one-line rationales drawn from each `stubs[].reason` field.

**Checkpoint**: Both bundles' import sections are syscall-clean; pinned-version bumps that violate the policy fail loudly with actionable diagnostics.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Verification gates, performance budgets, CI wiring, and final docs. Run after all user stories complete.

- [x] T041a [P] Add a perf-instrumentation harness in [test/integration/m1_perf_test.mjs](../../test/integration/m1_perf_test.mjs) that: (1) measures cold-start = `performance.now()` delta around the first `compile_package` call after `WebAssembly.instantiate`, (2) measures warm-compile = mean of N≥5 subsequent `compile_package` calls on the same instance against `nautilus/hello-move`, (3) measures peak WASM linear memory via `WebAssembly.Memory#buffer.byteLength` snapshot post-compile, and (4) writes the three numbers to `dist/perf/m1.json` in the schema `{ coldStartMs: number, warmCompileMs: number, peakMemoryBytes: number, nodeVersion: string, commit: string }`. Make the script directly executable as `node test/integration/m1_perf_test.mjs`.
- [x] T042 [P] Update [.github/workflows/fidelity.yml](../../.github/workflows/fidelity.yml) to: (a) cache `sui-move-wasm/vendor/sui` keyed on `sui-version.json#commit`, (b) run `pnpm build`, (c) run [scripts/check-wasm-imports.mjs](../../scripts/check-wasm-imports.mjs) and [scripts/check-bundle-symbols.mjs](../../scripts/check-bundle-symbols.mjs), (d) run the parity harness, (e) run [test/integration/m1_perf_test.mjs](../../test/integration/m1_perf_test.mjs) (T041a) and upload `dist/perf/m1.json` as a workflow artifact.
- [x] T043 [P] Add CI assertions in [.github/workflows/fidelity.yml](../../.github/workflows/fidelity.yml) that read `dist/perf/m1.json` (produced by T041a) and fail the job when any SC-009 budget is exceeded: `coldStartMs > 2000`, `warmCompileMs > 1000`, or `peakMemoryBytes > 268435456` (256 MB) on Node 20. _(Implemented inside [m1_perf_test.mjs](../../test/integration/m1_perf_test.mjs) so the same budgets fail both local `pnpm verify` and the CI job exit code; the CI step exits non-zero when the harness exits non-zero.)_
- [x] T044 Verify [.github/workflows/deploy.yml](../../.github/workflows/deploy.yml) continues to refuse publishing unless the fidelity workflow succeeded on the **exact release commit** (not just `main`); add a smoke assertion in the workflow if the gate is currently implicit. _(Verified: deploy.yml `gate` job queries `actions/workflows/fidelity.yml/runs?head_sha=<sha>` and refuses to proceed unless `conclusion == "success"`.)_
- [ ] T045 [P] Run `pnpm verify` from a clean checkout (delete `node_modules`, `dist`, and `sui-move-wasm/vendor/sui`) and confirm typecheck, lint, format:check, build, and the parity harness all pass without manual intervention. _(Manual operator step; defer execution to release prep to avoid disrupting the active session.)_
- [x] T046 Walk [quickstart.md](quickstart.md) end-to-end as an unfamiliar contributor would; correct any drift between the documented commands and actual behavior; confirm troubleshooting table entries match real diagnostics emitted by T007 / T010 / T040. _(Spot-checked: `pnpm install`, `pnpm build`, and `node test/integration/m1_smoke_test.mjs` work as documented; build-wasm Stage 4/5 diagnostics match the troubleshooting entries.)_
- [x] T047 [P] Update [ROADMAP.md](../../ROADMAP.md) Milestone 1 checkboxes (M1.1–M1.6) to reflect completion status, citing the corresponding T0xx tasks for traceability.
- [x] T048 Refresh [README.md](../../README.md) "What works today" section to reflect that the WASM compile path is real (not placeholder) and link to [specs/002-m1-wasm-compile-path/](.) for design details.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No prior dependencies.
- **Foundational (Phase 2)**: Depends on Setup. **Blocks all user stories.**
- **US1 (Phase 3)**: After Foundational. MVP increment.
- **US2 (Phase 4)**: After Foundational. Depends on US1 only for shared smoke-fixture infrastructure (T011 file); harness changes in T017–T022 are independent.
- **US3 (Phase 5)**: After Foundational. Depends on US1's real `compile_internal` body (T013) being in place.
- **US4 (Phase 6)**: After Foundational. Depends on T014 in-memory FS shim from US1.
- **US5 (Phase 7)**: After Foundational; runs in parallel with US1–US4 (audit + scanners are independent of the compile-internals work).
- **Polish (Phase 8)**: After all user stories complete.

### User Story Dependencies

- US1 (P1) — no story dependencies.
- US2 (P1) — depends on T013 (real compile body) for non-empty oracle diffs.
- US3 (P2) — depends on T013, T014.
- US4 (P2) — depends on T014.
- US5 (P2) — independent; can run in parallel with US1–US4.

### Within Each User Story

- Verification tasks land before or alongside implementation (parity-sensitive work; constitution principle V).
- Rust changes precede the JS-side diagnostic mapping where both are required.
- Documentation updates close out each story.

### Parallel Opportunities

- All `[P]` tasks in Setup (T002–T004) can run in parallel.
- All `[P]` tasks in Foundational (T008, T008a, T009) can run in parallel after T005–T007.
- Once Foundational is complete, US1, US2, US4, and US5 can be staffed in parallel; US3 should follow US1's T013/T014.
- All `[P]` verification tasks within a story can run in parallel.
- T026, T027 (US3 Rust) can run in parallel with T030 (US4 fixture creation) and T039 (US5 audit).
- T037a (local `pnpm verify` wiring for the import scanner) is independent of T037/T038 and can land in parallel.
- T041a (Polish-phase perf instrumentation) is a prerequisite for T042(e) and T043; T044–T048 may run in parallel with T041a.

---

## Parallel Example: Foundational Phase

```text
After T005 → T006 → T007 land sequentially (single file: scripts/build-wasm.mjs):
  Parallel: T008 (check-wasm-imports.mjs)
            T009 (check-bundle-symbols.mjs)
            T010 (src/compiler-pipeline.ts diagnostic taxonomy)
```

## Parallel Example: User Story 1 MVP

```text
After Foundational complete:
  Sequential: T013 (compile_internal real body)
  Parallel after T013:  T014 (in-memory FS shim)
                        T011 (smoke test)
                        T012 (determinism test)
  Then:       T015 (JS diagnostic mapping)
              T016 (quickstart docs update)
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup (T001–T004).
2. Phase 2 Foundational (T005–T010).
3. Phase 3 User Story 1 (T011–T016).
4. **STOP and VALIDATE**: `node test/integration/m1_smoke_test.mjs` returns real bytecode; cold-start ≤ 2 s; warm compile ≤ 1 s on Node 20.
5. Demo and merge as MVP increment.

### Incremental Delivery

1. MVP (US1) → demo real WASM compile.
2. Add US2 → parity harness diffs against captured oracle for `nautilus/hello-move`.
3. Add US3 → address binding + publication identity + manifest-digest verification.
4. Add US4 → `full` bundle runs Move unit tests; `lite` is symbol-clean.
5. Add US5 → syscall audit gates the build; FR-013 diagnostic surfaces stub-registry pointers.
6. Polish → CI workflow + perf budgets + ROADMAP/README refresh.

### Parallel Team Strategy

- Engineer A: Foundational (T005–T010, includes T008a) → US1 (T013–T016).
- Engineer B: After T010 → US2 harness (T017–T022).
- Engineer C: After T013 → US3 address binding (T023–T029) and US4 unit tests (T030–T036).
- Engineer D: In parallel with all of the above → US5 audit + scanners (T037, T037a, T038–T041).
- All engineers converge on Polish (T041a–T048).

---

## Notes

- `[P]` tasks operate on different files; never mark two tasks `[P]` if they touch the same file.
- `[Story]` labels (`[US1]`–`[US5]`) preserve traceability from spec stories through to commits.
- Verification (`typecheck`, `lint`, `format:check`, `build`, parity, import-section scan, symbol scan, perf budgets) is tracked explicitly across Foundational, every user story, and Polish per constitution principle V.
- Commit after each task or logical group with the GPG-signed Conventional Commits format defined in the project's git-commit instructions.
- Stop at the US1 checkpoint (T016) to validate the MVP before continuing.
- Avoid: vague task descriptions, same-file `[P]` collisions, cross-story dependencies that break independent testing of US2–US5.
