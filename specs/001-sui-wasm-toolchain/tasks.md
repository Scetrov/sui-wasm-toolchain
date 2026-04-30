# Tasks: Sui WASM Toolchain

**Input**: Design documents from `/specs/001-sui-wasm-toolchain/`
**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Tests**: Verification tasks are REQUIRED by the constitution. Every task list covers `typecheck`, `lint`, `format:check`, `build`, fidelity and fixture parity, bundle-size enforcement, workflow validation, and documentation validation.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Path Conventions

- **TypeScript resolver/runtime**: `src/`
- **Rust/WASM compiler crate**: `sui-move-wasm/`
- **Build and patch scripts**: `scripts/`
- **Parity and fixture coverage**: `test/integration/`
- **Release and usage docs**: `README.md`, `CLI_PIPELINE.md`, `docs/`
- **CI gates**: `.github/workflows/`

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [x] T001 Create root build manifests in `package.json`, `tsconfig.json`, `tsup.config.ts`, and `eslint.config.js`
- [x] T002 Create pinned release metadata and prompt archive in `sui-version.json` and `docs/prompt.md`
- [x] T003 [P] Create release and usage documentation scaffolds in `README.md`, `CLI_PIPELINE.md`, and `docs/v1.68.0.md`
- [x] T004 [P] Create source, build, fixture, and vendored-tool directory scaffolds under `src/`, `scripts/`, `sui-move-wasm/`, `test/integration/`, and `local-bin/bin/`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST be complete before ANY user story can be implemented

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [x] T005 Define shared compiler exports and WASM type bindings in `src/index.ts` and `src/sui_move_wasm.js.d.ts`
- [x] T006 [P] Define resolver graph and TOML parsing scaffolds in `src/resolver.ts`, `src/dependencyGraph.ts`, `src/resolvedGraph.ts`, `src/compilationDependencies.ts`, and `src/tomlParser.ts`
- [x] T007 [P] Create Rust/WASM crate scaffolds in `sui-move-wasm/Cargo.toml`, `sui-move-wasm/build.rs`, `sui-move-wasm/build.sh`, `sui-move-wasm/src/lib.rs`, and `sui-move-wasm/src/manifest.rs`
- [x] T008 [P] Create deterministic build orchestration scaffolds in `scripts/build-wasm.mjs` and `scripts/build-config.json`
- [x] T009 [P] Create native-dependency stub and override placeholders in `scripts/stubs/` and `sui-move-wasm/overrides/`
- [x] T010 Create parity harness scaffolds in `test/integration/fidelity_test.mjs` and `test/integration/transactionAnalyzer.mjs`
- [x] T011 Create CI workflow scaffolds in `.github/workflows/fidelity.yml` and `.github/workflows/deploy.yml`
- [x] T012 Capture shared documentation and validation touchpoints in `README.md`, `CLI_PIPELINE.md`, `docs/v1.68.0.md`, and `specs/001-sui-wasm-toolchain/quickstart.md`

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Compile with CLI Parity (Priority: P1) 🎯 MVP

**Goal**: Let browser and Node.js consumers build Sui Move packages without invoking the CLI while matching pinned CLI output for modules, dependency order, digest, and `Move.lock` text.

**Independent Test**: Run the public build API against fixture packages through the `lite` and `full` bundles and compare generated modules, dependency order, digest, and `Move.lock` text to the pinned CLI oracle.

### Tests for User Story 1 ⚠️

- [x] T013 [P] [US1] Add module, dependency-order, digest, and `Move.lock` parity assertions in `test/integration/fidelity_test.mjs`
- [x] T014 [P] [US1] Add baseline compile fixtures and oracle cache conventions in `test/integration/fixtures/nautilus/`, `test/integration/fixtures/deepbook/`, and `test/integration/fixtures/apps/`

### Implementation for User Story 1

- [x] T015 [P] [US1] Implement public compiler initialization and build/test exports in `src/index.ts` and `src/sui_move_wasm.js.d.ts`
- [x] T016 [P] [US1] Implement WASM compile and optional test entrypoints in `sui-move-wasm/src/lib.rs` and `sui-move-wasm/src/manifest.rs`
- [x] T017 [US1] Implement workspace overlay, patching, build, and post-processing flow in `scripts/build-wasm.mjs` and `scripts/build-config.json`
- [x] T018 [US1] Wire `lite` and `full` bundle packaging in `package.json`, `tsup.config.ts`, and `sui-move-wasm/js/dist/`
- [x] T019 [US1] Document compiler API, bundle modes, and CLI parity mapping in `README.md` and `CLI_PIPELINE.md`

**Checkpoint**: At this point, User Story 1 should be fully functional and testable independently

---

## Phase 4: User Story 2 - Resolve Dependencies Reproducibly, Including MVR (Priority: P2)

**Goal**: Resolve git, local, address, and Move Registry dependencies deterministically, prefer authoritative lockfiles, support legacy lock migration, and preserve offline reproducibility once lock state exists.

**Independent Test**: Build mixed-source fixtures that exercise lock hydration, MVR resolution, legacy lock migration, address precedence, offline lock reuse, and diamond-conflict handling without requiring unrelated story work.

### Tests for User Story 2 ⚠️

- [x] T020 [P] [US2] Add resolver parity assertions for lock precedence, migration, address ordering, and diamond-conflict failures in `test/integration/fidelity_test.mjs`
- [x] T021 [P] [US2] Add online/offline MVR and transitive-diamond fixtures in `test/integration/fixtures/mvr/`

### Implementation for User Story 2

- [x] T022 [P] [US2] Implement GitHub fetch caching and immutable revision pinning in `src/fetcher.ts` and `src/packageFetcher.ts`
- [x] T023 [P] [US2] Implement lock-first graph hydration and package-group assembly in `src/dependencyGraph.ts`, `src/resolvedGraph.ts`, and `src/compilationDependencies.ts`
- [x] T024 [P] [US2] Implement V0/V3 migration and V4 lockfile generation in `src/lockfileMigration.ts` and `src/lockfileGenerator.ts`
- [x] T025 [P] [US2] Implement Move Registry parsing and resolution in `src/mvrResolver.ts`, `src/resolver.ts`, and `src/tomlParser.ts`
- [x] T026 [US2] Align Rust compiler input handling with JS-resolved address maps and dependency order in `sui-move-wasm/src/lib.rs` and `sui-move-wasm/src/manifest.rs`
- [x] T027 [US2] Document lockfile authority, address precedence, and MVR behavior in `README.md` and `CLI_PIPELINE.md`

**Checkpoint**: At this point, User Stories 1 AND 2 should both work independently

---

## Phase 5: User Story 3 - Verify, Gate, and Document Release Readiness (Priority: P3)

**Goal**: Provide a clean-checkout build and verification flow, mandatory parity checks on every PR, and fail-closed publish gating that only releases commits with successful fidelity evidence.

**Independent Test**: Run the documented clean-checkout flow with pinned assets, verify workflow behavior for success and failure cases, and confirm publish is blocked when the exact commit lacks fidelity success.

### Tests for User Story 3 ⚠️

- [x] T028 [P] [US3] Add clean-checkout verification coverage and quickstart command expectations in `test/integration/fidelity_test.mjs` and `specs/001-sui-wasm-toolchain/quickstart.md`
- [x] T029 [P] [US3] Add bundle-size and release-gate assertion coverage in `test/integration/fidelity_test.mjs` and `package.json`

### Implementation for User Story 3

- [x] T030 [P] [US3] Implement fidelity workflow asset download, caching, env wiring, and failure artifact upload in `.github/workflows/fidelity.yml`
- [x] T031 [P] [US3] Implement fail-closed publish gate and exact-commit fidelity check in `.github/workflows/deploy.yml`
- [x] T032 [US3] Implement verify scripts and bundle-size enforcement in `package.json` and `tsup.config.ts`
- [x] T033 [US3] Publish release notes and prompt archive updates in `docs/v1.68.0.md` and `docs/prompt.md`
- [x] T034 [US3] Finalize maintainer and user documentation in `README.md`, `CLI_PIPELINE.md`, and `specs/001-sui-wasm-toolchain/quickstart.md`

**Checkpoint**: All user stories should now be independently functional

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [x] T035 [P] Normalize fixture quarantine reasons and cached oracle naming in `test/integration/fidelity_test.mjs` and `test/integration/fixtures/`
- [x] T036 Clean up scaffolding-only placeholders across `src/`, `scripts/`, and `sui-move-wasm/`
- [x] T037 Optimize bundle size and rebuild performance in `scripts/build-wasm.mjs`, `package.json`, and `tsup.config.ts`
- [x] T038 [P] Run final parity, build, workflow, and quickstart validation using `specs/001-sui-wasm-toolchain/quickstart.md`, `.github/workflows/`, and `test/integration/fidelity_test.mjs`
- [x] T039 [P] Review synthetic-data and scope-boundary compliance in `test/integration/fixtures/`, `docs/`, and `README.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - User stories can then proceed in parallel if interfaces from Phase 2 stay stable
  - Or sequentially in priority order (P1 -> P2 -> P3)
- **Polish (Phase 6)**: Depends on all desired user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: Starts after Foundational completion - establishes first fully usable MVP build path
- **User Story 2 (P2)**: Starts after Foundational completion - shares compile contracts from Phase 2 but remains independently testable through resolver and fixture coverage
- **User Story 3 (P3)**: Starts after Foundational completion - depends on stable build and verification interfaces but remains independently testable through workflow and quickstart validation

### Within Each User Story

- Verification tasks MUST land before final sign-off
- TypeScript resolver and API changes land before dependent Rust/WASM contract adjustments when both are required
- Core implementation lands before integration wiring and documentation updates
- Story-specific docs and workflow wiring finish before the story checkpoint is considered complete

### Parallel Opportunities

- `T003` and `T004` can run in parallel after `T001` and `T002`
- `T006` through `T011` can run in parallel once `T005` defines shared contracts
- `T013` and `T014` can run in parallel for US1
- `T015` and `T016` can run in parallel for US1 once parity assertions exist
- `T020` and `T021` can run in parallel for US2
- `T022` through `T025` can run in parallel for US2 once shared resolver contracts are stable
- `T028` and `T029` can run in parallel for US3
- `T030` and `T031` can run in parallel for US3
- `T035`, `T038`, and `T039` can run in parallel during polish

---

## Parallel Example: User Story 1

```bash
# Launch User Story 1 verification tasks together:
T013 Add module, dependency-order, digest, and Move.lock parity assertions in test/integration/fidelity_test.mjs
T014 Add baseline compile fixtures and oracle cache conventions in test/integration/fixtures/nautilus/, test/integration/fixtures/deepbook/, and test/integration/fixtures/apps/

# Launch User Story 1 implementation tasks together after verification scaffolds exist:
T015 Implement public compiler initialization and build/test exports in src/index.ts and src/sui_move_wasm.js.d.ts
T016 Implement WASM compile and optional test entrypoints in sui-move-wasm/src/lib.rs and sui-move-wasm/src/manifest.rs
```

## Parallel Example: User Story 2

```bash
# Launch User Story 2 verification tasks together:
T020 Add resolver parity assertions for lock precedence, migration, address ordering, and diamond-conflict failures in test/integration/fidelity_test.mjs
T021 Add online/offline MVR and transitive-diamond fixtures in test/integration/fixtures/mvr/

# Launch User Story 2 implementation tasks together after contracts stabilize:
T022 Implement GitHub fetch caching and immutable revision pinning in src/fetcher.ts and src/packageFetcher.ts
T024 Implement V0/V3 migration and V4 lockfile generation in src/lockfileMigration.ts and src/lockfileGenerator.ts
T025 Implement Move Registry parsing and resolution in src/mvrResolver.ts, src/resolver.ts, and src/tomlParser.ts
```

## Parallel Example: User Story 3

```bash
# Launch User Story 3 implementation tasks together:
T030 Implement fidelity workflow asset download, caching, env wiring, and failure artifact upload in .github/workflows/fidelity.yml
T031 Implement fail-closed publish gate and exact-commit fidelity check in .github/workflows/deploy.yml
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational
3. Complete Phase 3: User Story 1
4. Stop and validate `lite` and `full` bundle parity on baseline fixtures
5. Demo browser and Node.js compilation from the public API

### Incremental Delivery

1. Complete Setup + Foundational -> foundation ready
2. Add User Story 1 -> verify pinned CLI parity -> demo MVP
3. Add User Story 2 -> verify lock-first and MVR offline reproducibility -> demo resolver completeness
4. Add User Story 3 -> verify CI and release gates -> demo release readiness
5. Finish polish tasks -> rerun full quickstart and parity validation

### Parallel Team Strategy

1. Team completes Setup + Foundational together
2. Once Foundational is done:
   - Developer A: User Story 1 compile path and WASM runtime
   - Developer B: User Story 2 resolver, lockfile, and MVR path
   - Developer C: User Story 3 CI, release gates, and docs
3. Rejoin for polish, bundle tuning, and final verification

---

## Notes

- [P] tasks target different files or clearly separable directories
- Every user story includes explicit verification before story sign-off
- Keep parity, reproducibility, CI gates, and docs visible in story phases instead of hiding them in polish
- Use `pnpm` for dependency installation, lockfile updates, and scripted verification even when script names stay npm-compatible
- Stop at each story checkpoint and validate independently before moving on
