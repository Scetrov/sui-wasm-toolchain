# Feature Specification: Real WASM Compile Path (Roadmap M1)

**Feature Branch**: `002-m1-wasm-compile-path`
**Created**: 2026-04-30
**Status**: Draft
**Input**: User description: "please start on M1 from ROADMAP.md" — Milestone 1: Real WASM Compile Path. Replace the placeholder `compile_internal` / `test_internal` errors in the Rust WASM crate with a real compile pipeline that produces byte-identical Move bytecode, dependency order, and package digest matching the pinned upstream Sui release in `sui-version.json`, with no native syscalls along the compile path.

## Clarifications

### Session 2026-04-30

- Q: How should the build pipeline obtain the pinned upstream Sui workspace from a clean checkout? → A: Download a tarball from `https://codeload.github.com/MystenLabs/sui/tar.gz/<sha>` and verify against a checksum recorded alongside the pinned commit before extracting into `sui-move-wasm/vendor/sui`.
- Q: What WASM target and threading policy must the compile path adopt for M1? → A: `wasm32-unknown-unknown`, single-threaded only; any upstream crate that requires threads is stubbed or pruned via the stub registry.
- Q: How must the build pipeline guarantee "fail closed and leave no partially-patched vendored tree behind" when overlay application fails? → A: Use a `.overlay-applied` sentinel; on failure leave the broken tree in place but remove the sentinel, and on the next run treat a missing sentinel as a signal to re-vendor and re-overlay from scratch.
- Q: What is the parity scope for declaring M1 done when CLI oracle dumps are not yet captured for every fixture? → A: M1 done = `nautilus/hello-move` smoke compile passes and the parity harness is wired; SC-003 is evaluated only on fixtures whose oracles exist, with remaining fixtures reported as "oracle pending" without blocking M1.
- Q: What performance budgets must the M1 compile path meet? → A: Cold-start ≤ 2 s, `nautilus/hello-move` warm compile ≤ 1 s, peak WASM linear memory ≤ 256 MB on Node 20.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Compile Move Package to Bytecode in WASM (Priority: P1)

As an application developer using the toolchain, I need the WASM bundle to actually compile a fully-resolved Move package input into compiled modules, instead of returning a placeholder "requires the patched upstream Sui workspace overlay" error, so that the public compiler API produces real, executable Move bytecode in browser and Node.js environments.

**Why this priority**: Without a real compile path, every other roadmap milestone (bundle emission, fidelity verification, MVR end-to-end, release gating) is blocked. This is the minimum viable slice that turns the toolchain from scaffolding into a working product.

**Independent Test**: Can be fully tested by passing the existing `nautilus/hello-move` fixture through the resolved-graph → compiler boundary in WASM and observing that the returned modules are non-empty, base64-encoded, and decode to valid Move bytecode for the pinned upstream release.

**Acceptance Scenarios**:

1. **Given** a fully-resolved compile input for the `nautilus/hello-move` fixture, **When** the public compiler API is invoked against the build-only WASM bundle, **Then** the response contains one or more non-empty base64-encoded modules and zero error diagnostics.
2. **Given** the same compile input is run twice in succession, **When** both calls complete, **Then** the returned module bytes, dependency order, and package digest are identical across runs.
3. **Given** a compile input that omits a required dependency, **When** the compiler is invoked, **Then** the WASM call returns a structured error that names the missing dependency rather than a generic placeholder string.

---

### User Story 2 - Byte-Identical Modules and Digest vs Pinned CLI (Priority: P1)

As a release engineer, I need the WASM compile output for every fixture in `test/integration/fixtures/` to match the pinned `sui` CLI release recorded in `sui-version.json` byte-for-byte across modules, dependency order, and the 32-byte package digest, so that fidelity verification can finally enforce parity instead of comparing against a placeholder error.

**Why this priority**: Parity is the constitutional product promise. M1 is the first milestone where parity is even measurable; without it, M3 (resolver hardening) and M5 (release gate) cannot graduate from scaffolding.

**Independent Test**: Can be fully tested by capturing CLI oracle dumps for each fixture against the pinned commit and running the existing fidelity harness; success requires zero diffs in modules, dependency list, and digest for every non-quarantined fixture.

**Acceptance Scenarios**:

1. **Given** a fixture with a captured CLI oracle dump for the pinned release, **When** the WASM compile path runs against the same input, **Then** the emitted module bytes are byte-identical to the oracle in the same dependency order.
2. **Given** the same fixture inputs, **When** the package digest is computed by the WASM path, **Then** the resulting 32-byte digest matches the upstream `move-package` digest exactly.
3. **Given** a fixture that the upstream CLI rejects with a specific diagnostic, **When** the WASM path compiles the same input, **Then** the WASM path also fails and the failure category (e.g., missing dependency, address conflict, parse error) matches the upstream classification.

---

### User Story 3 - Honor Resolver-Provided Address and Publication State (Priority: P2)

As a package author, I need the WASM compile call to honor the address mapping, original package id, published-at id, and manifest digest provided by the JS resolver, so that the compiled bytecode reflects the same publication identity the upstream CLI would emit for the same lock state.

**Why this priority**: Address binding and publication identity drive the digest and downstream lock generation. Getting this wrong silently breaks parity for any fixture that has been published or republished.

**Independent Test**: Can be fully tested by constructing two compile inputs that differ only in `addressMapping` / `publishedAt` and confirming the emitted bytecode and digest differ in exactly the ways the CLI does for the same input deltas.

**Acceptance Scenarios**:

1. **Given** a compile input whose `addressMapping` rebinds a named address, **When** the WASM compiler runs, **Then** the emitted modules reference the rebound numeric address and the digest matches the CLI digest for the same rebinding.
2. **Given** a compile input that supplies `publishedAt` distinct from `originalId`, **When** compilation succeeds, **Then** the upgrade-path metadata embedded in the modules matches what the CLI emits for the same upgrade.
3. **Given** a compile input whose `manifestDigest` disagrees with the digest the compiler would compute from the supplied manifest, **When** compilation runs, **Then** the call surfaces a diagnostic identifying the mismatch rather than silently accepting the supplied value.

---

### User Story 4 - Run Move Unit Tests in the `full` Bundle (Priority: P2)

As a package author, I need `test_internal` in the `full` WASM bundle to actually execute Move unit tests with an in-memory filesystem and return per-test pass/fail counts plus combined output, so that the `full` distribution delivers the test capability promised by its name.

**Why this priority**: The `full` bundle is documented as the build-plus-test distribution. Until tests run, the `full` bundle is functionally identical to `lite` minus a payload tax, undermining the bundle split decision.

**Independent Test**: Can be fully tested by invoking `test_internal` against a fixture containing at least one passing and one failing Move unit test, and confirming the returned summary matches the upstream `sui move test` summary for the same input.

**Acceptance Scenarios**:

1. **Given** a fixture with one passing and one failing `#[test]` module, **When** `test_internal` runs in the `full` bundle, **Then** the response reports one pass, one fail, and the combined test output text contains both test names.
2. **Given** the `lite` bundle, **When** any caller attempts to invoke a test entry point, **Then** the call fails fast with a clear "test capability not present in lite bundle" error and the bundle contains no Move unit-test symbols.

---

### User Story 5 - No Native Syscalls Along the Compile Path (Priority: P2)

As a browser consumer, I need the WASM compile and test paths to contain no native filesystem, network, threading, or TLS syscalls, so that the bundle loads and runs in `wasm32-unknown-unknown` browser hosts without polyfills, fallbacks, or unexpected import errors.

**Why this priority**: Even one stray `std::fs`, `tokio`, `rocksdb`, `tonic`, `reqwest`, `mio`, or native-TLS reference along the live compile path will fail browser instantiation and silently exclude the WASM target from CI.

**Independent Test**: Can be fully tested by inspecting the built `.wasm` artifact's import section and asserting no disallowed syscall imports are present, in addition to a smoke test that instantiates the bundle in a browser-equivalent host.

**Acceptance Scenarios**:

1. **Given** the build-only WASM artifact for the pinned release, **When** its import section is inspected, **Then** it contains no imports referencing native filesystem, native networking, threading primitives, or native TLS.
2. **Given** the build-plus-test WASM artifact, **When** the same inspection runs, **Then** the same constraint holds and no test-runner-specific native imports leak in.
3. **Given** a new pinned release pulls in a transitive crate that requires a disallowed syscall, **When** the build runs, **Then** the build fails with a diagnostic naming the offending crate and pointing at the stub registry.

### Edge Cases

- The pinned upstream commit is missing locally and the build script must vendor it from scratch deterministically.
- The upstream tarball download fails partway through or its SHA-256 checksum does not match the recorded value; the build must abort and leave no partial vendored tree behind.
- The workspace overlay must be applied to a clean upstream checkout without leaving the vendored tree in a half-patched state on failure.
- A per-version source override exists in `sui-move-wasm/overrides/` for one pinned release but not another; the build must apply only the overrides matching the current pinned commit.
- A stub crate replaces a workspace member that the upstream graph still references transitively from a non-compile-path crate; the build must still succeed without pulling the native crate back in.
- Two fixtures resolve to identical compile inputs after resolution; output bytes and digest must match exactly across both runs.
- The compile call is invoked concurrently from multiple JS callers against the same WASM instance; results must remain deterministic and isolated.
- A Move source contains valid syntax for upstream but exercises a path that would normally hit `std::fs`; the WASM build must complete without falling through to a native syscall.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The build pipeline MUST vendor the pinned upstream Sui workspace at the exact commit recorded in `sui-version.json` into `sui-move-wasm/vendor/sui` from a clean checkout by downloading a source tarball from `https://codeload.github.com/MystenLabs/sui/tar.gz/<sha>`, verifying it against a SHA-256 checksum recorded alongside the pinned commit metadata, and extracting it without requiring `git`, authentication, or any manual step.
- **FR-002**: The build pipeline MUST apply the workspace overlay deterministically, including inserting `sui-move-wasm` as a workspace member, pruning configured workspace members, copying matching per-version source overrides, and applying configured stub replacements via `[patch.crates-io]` or workspace-member substitution.
- **FR-003**: The build pipeline MUST fail closed when overlay application fails at any stage. Failure handling MUST remove the `.overlay-applied` sentinel under `sui-move-wasm/vendor/sui` while leaving the broken tree in place for diagnostics, and the next build run MUST treat a missing sentinel as a signal to re-vendor and re-overlay from scratch.
- **FR-004**: The Rust crate's `compile_internal` entry point MUST replace the current placeholder error with a real call into the patched upstream `move-package` and `move-compiler` pipeline that consumes the resolver-provided `CompileInput` and returns base64-encoded modules in compiler dependency order.
- **FR-005**: The compile path MUST honor the resolver-provided `addressMapping`, `originalId`, `publishedAt`, and `manifestDigest` exactly as the upstream CLI's `BuildConfig` resolver path does.
- **FR-006**: The Rust crate MUST compute the 32-byte package digest using the same input ordering, hash domain separator, and manifest canonicalization as the upstream `move-package` digest implementation.
- **FR-007**: The compile path MUST be free of native filesystem, native networking, threading, and native TLS syscalls; any disallowed transitive dependency MUST be replaced via the configured stub registry or pruned from the compile path. The build target MUST be `wasm32-unknown-unknown` with no atomics or shared-memory features enabled, and any upstream crate that requires threads MUST be stubbed or pruned rather than resolved by enabling target-level threading.
- **FR-008**: The Rust crate's `test_internal` entry point in the `full` bundle MUST execute Move unit tests over an in-memory filesystem and return per-test pass/fail counts plus combined output text.
- **FR-009**: The `lite` bundle MUST exclude all Move unit-test symbols and MUST surface a clear error when a caller attempts to invoke a test entry point.
- **FR-010**: The build MUST succeed in CI for both `cargo build --target wasm32-unknown-unknown --features build` and `... --features build,test` against the pinned commit with no manual intervention.
- **FR-011**: The compile path MUST return a non-empty module set for the `nautilus/hello-move` fixture when invoked through the resolved-graph → WASM boundary.
- **FR-012**: The stub registry in `scripts/build-config.json` MUST be the single source of truth for native-crate replacements; new stubs MUST land in that registry rather than as ad-hoc overrides.
- **FR-013**: When a transitive dependency that requires a disallowed syscall is introduced by a pinned-version bump, the build MUST fail with a diagnostic that names the offending crate and references the stub registry.
- **FR-014**: The compile call MUST remain deterministic under repeated and concurrent invocation against the same WASM instance for identical inputs.
- **FR-015**: The compile call MUST surface structured diagnostics for missing dependencies, address conflicts, manifest-digest mismatches, and parse errors, with categories that align with the upstream CLI's classification.

## Constitution Alignment _(mandatory)_

- **CA-001**: Direct parity impact. This milestone introduces the first real compile output, so modules, dependency ordering, and the 32-byte package digest are all produced for the first time and MUST match the pinned CLI oracle byte-for-byte for every non-quarantined fixture. `Move.lock` V4 text is unaffected at the WASM boundary by this milestone (lock generation remains JS-side), but the digest the lock embeds MUST be the parity-correct digest produced here.
- **CA-002**: Direct reproducibility impact. The vendoring + overlay pipeline MUST run from a clean checkout with only `sui-version.json`, `scripts/build-config.json`, the override tree, and the stub registry as inputs. No undocumented manual prep, no ambient global state, and no network access beyond the pinned upstream Git fetch are permitted. Existing `pnpm` lockfile and fixture caches remain authoritative.
- **CA-003**: Boundary work spans both sides. JS owns: invoking the build pipeline, passing fully-resolved `CompileInput` (address mapping, original id, published-at, manifest digest, dependency graph) into WASM, and surfacing structured errors. Rust/WASM owns: vendoring overlay logic in the build script, the real `compile_internal` and `test_internal` implementations, digest computation, and the stub-driven syscall-free boundary. New per-version source overrides and stubs land in `sui-move-wasm/overrides/` and `scripts/stubs/` respectively.
- **CA-004**: Verification and docs impact is broad. Required: `typecheck`, `lint`, `format:check`, `build` (both bundles), fixture parity once oracles are captured, bundle-size checks, CI workflow updates to actually run the real build, and documentation updates covering the vendoring + overlay procedure, the stub registry contract, and the `nautilus/hello-move` smoke-test expectation.
- **CA-005**: No new `pnpm` dependencies are required by this milestone. Workspace settings, install instructions, and lockfile state remain unchanged. Any host-tool additions (e.g., wasm-bindgen pinning) are deferred to M2.
- **CA-006**: GitHub Actions workflow impact is required. The fidelity workflow MUST be updated to vendor the pinned upstream tree (cached by SHA), run the real `pnpm build`, and execute the parity harness; the deploy workflow MUST continue to refuse publishing without successful fidelity on the exact release commit. No manual release tagging is introduced.

### Key Entities _(include if feature involves data)_

- **Vendored Upstream Workspace**: The pinned-commit clone of the Sui repository under `sui-move-wasm/vendor/sui`, treated as immutable input to the overlay step.
- **Workspace Overlay**: The deterministic transformation that inserts `sui-move-wasm` as a workspace member, prunes configured members, applies per-version source overrides, and substitutes native crates with stubs.
- **Stub Registry**: The mapping in `scripts/build-config.json` from native crate names (e.g., `rocksdb`, `tokio-rustls`, `fastcrypto-zkp`) to in-tree hollow stubs under `scripts/stubs/`.
- **CompileInput**: The fully-resolved package input passed from JS into WASM, including dependency graph, address mapping, original id, published-at, and manifest digest.
- **CompileOutput**: The WASM response containing base64-encoded modules in dependency order, the 32-byte package digest, and structured diagnostics.
- **Move Package Digest**: The 32-byte canonical digest computed over manifest + sources + dependency identity, byte-identical to the upstream `move-package` algorithm.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: From a clean checkout, `pnpm build` completes the full vendor → overlay → cargo build pipeline for both `lite` and `full` bundles with zero manual intervention.
- **SC-002**: `compile_internal` returns a non-empty module set for the `nautilus/hello-move` fixture and zero error diagnostics under the build-only bundle.
- **SC-003**: For every fixture in `test/integration/fixtures/` that has a captured CLI oracle dump for the pinned release and is not quarantined, emitted modules, dependency order, and package digest are byte-identical to that oracle. Fixtures without a captured oracle are reported as "oracle pending" by the parity harness and do not block M1; full-coverage parity formally graduates with M3.1.
- **SC-004**: The built `.wasm` artifacts for both bundles contain zero imports referencing native filesystem, native networking, threading primitives, or native TLS, verified by an automated import-section inspection in CI.
- **SC-005**: `test_internal` in the `full` bundle reports correct pass/fail counts and combined output for a fixture containing at least one passing and one failing Move unit test, matching the upstream summary.
- **SC-006**: The `lite` bundle contains zero Move unit-test symbols, verified by an automated symbol scan in CI.
- **SC-007**: Repeated and concurrent invocations of `compile_internal` against the same input return byte-identical module sets and digests across runs.
- **SC-008**: A pinned-version bump that introduces a disallowed native dependency causes the build to fail with a diagnostic that names the offending crate and references the stub registry.
- **SC-009**: On Node 20, the M1 compile path meets the following performance budgets: cold-start (first `compile_internal` call after WASM instantiation) ≤ 2 s, warm compile of `nautilus/hello-move` ≤ 1 s, and peak WASM linear memory ≤ 256 MB. CI captures these measurements on every run and fails when any budget is exceeded.

## Assumptions

- The pinned upstream release in `sui-version.json` (currently `1.68.0` at commit `16bf4d124ac5d9fbe9314552d02cfdf55e30d377`) remains the parity oracle for the duration of this milestone; any version bump triggers a fresh oracle capture before parity claims are re-asserted.
- CLI oracle dumps for each fixture (the actual capture work tracked under M3.1) are produced in parallel with this milestone or as a prerequisite to declaring parity success; this spec does not block on M3.1 reaching done state, but SC-003 cannot be evaluated without those dumps.
- Bundle emission post-processing (wasm-bindgen, wasm2es6js, size-budget enforcement) remains owned by Milestone 2 and is out of scope here. This milestone only requires `cargo build` to succeed and produce a `.wasm` artifact suitable for M2 to consume.
- Network access to the upstream Sui Git repository is available during the vendoring step; offline rebuilds are supported once the vendored tree is cached.
- The existing JS resolver stack already produces correct `CompileInput` shapes; resolver-side parity hardening remains owned by Milestone 3.
- Move Registry end-to-end (M4) is out of scope; MVR-resolved inputs that reach the compile path are treated identically to any other resolved dependency.
