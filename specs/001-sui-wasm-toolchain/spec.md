# Feature Specification: Sui WASM Toolchain

**Feature Branch**: `[001-sui-wasm-toolchain]`  
**Created**: 2026-04-30  
**Status**: Draft  
**Input**: User description: "Build specification from `.github/prompts/generate-project.prompt.md` for a browser- and Node-capable Sui Move WASM toolchain with exact CLI parity, Move Registry support, reproducible builds, fidelity verification, CI gates, and documentation."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Compile with CLI Parity (Priority: P1)

As an application developer, I need to compile a Sui Move package in the browser or in Node.js without invoking the Sui CLI, and receive the same compiled modules, dependency ordering, package digest, and lockfile output as the pinned upstream Sui release.

**Why this priority**: Exact build parity is the core product value. Without it, the toolchain cannot be trusted as a replacement build path.

**Independent Test**: Can be fully tested by compiling a fixture package through the public API in browser-compatible and Node.js flows, then comparing modules, dependency list, digest, and `Move.lock` output against the pinned upstream oracle for the same environment.

**Acceptance Scenarios**:

1. **Given** a package with valid sources and supported dependencies, **When** a user builds it through the public compiler API for a supported environment, **Then** the resulting modules, dependency order, package digest, and `Move.lock` text match the pinned upstream oracle exactly.
2. **Given** the same package is built in browser and Node.js contexts, **When** both builds complete successfully, **Then** they return equivalent outputs for the same inputs and environment.
3. **Given** a package requests build-only output, **When** the lightweight distribution is used, **Then** compilation succeeds without requiring test-only capabilities.

---

### User Story 2 - Resolve Dependencies Reproducibly, Including MVR (Priority: P2)

As a package maintainer, I need the toolchain to resolve git, local, direct-address, and Move Registry dependencies in the same way every time, prefer existing lock data when valid, and keep succeeding offline once dependency state has been pinned.

**Why this priority**: Reproducible resolution is required for parity, offline use, and trust in published build artifacts.

**Independent Test**: Can be fully tested by building packages that use mixed dependency styles, including MVR references and legacy lockfiles, then validating lock hydration, lock migration, offline rebuild behavior, address resolution, and conflict diagnostics independently of the test-runner path.

**Acceptance Scenarios**:

1. **Given** a package with a self-consistent V3 or V4 `Move.lock`, **When** the build starts, **Then** dependency resolution hydrates from the lock before manifest crawling and reproduces the pinned dependency state.
2. **Given** a package declares MVR dependencies and has no existing lock, **When** the registry is reachable, **Then** the build resolves each registry name to concrete source and published metadata and persists that pinned state into `Move.lock` for future reuse.
3. **Given** a package declares MVR dependencies and already has a consistent pinned lock, **When** the registry is unavailable, **Then** the build succeeds without a second registry lookup.
4. **Given** two transitive dependencies resolve the same package name to different immutable revisions, **When** the graph is built, **Then** the build fails with a clear conflict diagnostic rather than silently deduplicating.

---

### User Story 3 - Verify, Gate, and Document Release Readiness (Priority: P3)

As a repository maintainer, I need one clean-checkout build-and-verify workflow, mandatory parity checks on every pull request, and release gating that prevents publishing unless the exact commit has already passed fidelity verification.

**Why this priority**: Automated evidence is required to keep parity claims credible and releases reproducible.

**Independent Test**: Can be fully tested by running the documented validation workflow from a clean checkout, observing CI behavior on pull requests and release commits, and confirming required documentation artifacts are updated for the pinned release.

**Acceptance Scenarios**:

1. **Given** a clean checkout with pinned inputs and required tool assets, **When** a maintainer runs the documented build and verify commands, **Then** the full validation flow completes without undocumented manual steps.
2. **Given** a pull request changes compiler, resolver, lockfile, fixture, or workflow behavior, **When** CI runs, **Then** parity verification executes and blocks success if the pinned oracle comparison fails.
3. **Given** a release publish workflow starts for a commit that has not passed fidelity verification, **When** the deployment gate checks workflow history, **Then** publish is blocked.

### Edge Cases

- An MVR dependency is requested while offline and no pinned `Move.lock` entry exists for that package.
- A legacy lockfile migrates successfully to V4 but contains published identifier lineage that must remain traceable.
- Root manifest addresses, lockfile environment addresses, and development-only addresses disagree for the same named address.
- A package graph includes same-name transitive dependencies from different immutable revisions.
- A fixture needs smoke-test coverage but cannot yet pass CLI parity; quarantine must remain explicit and rare.
- Bundle outputs exceed allowed size budgets even though functional parity still passes.
- A version reference is updated in one location but not in the single source-of-truth release metadata file.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: System MUST provide a supported compiler initialization path for both browser and Node.js consumers.
- **FR-002**: System MUST compile Sui Move packages from in-memory project inputs without invoking the Sui CLI in the product execution path.
- **FR-003**: System MUST emit compiled modules, dependency identifiers, package digest, and `Move.lock` output that exactly match the pinned upstream oracle for the same package inputs and selected environment.
- **FR-004**: System MUST store pinned upstream release metadata in one root source of truth and require all build, verification, documentation, and workflow references to read from that source.
- **FR-005**: System MUST provide a build-only distribution and a build-plus-test distribution, with clear public guidance on when to use each.
- **FR-006**: System MUST support package dependency declarations that use git, local, direct-address, and Move Registry reference styles.
- **FR-007**: System MUST accept Move Registry declarations in inline dependency form and resolver-block form, including optional network and endpoint overrides.
- **FR-008**: System MUST resolve each Move Registry dependency to both immutable source metadata and published package metadata, then persist the resolved state into `Move.lock` so later builds can reproduce it offline.
- **FR-009**: System MUST complete builds without registry network access when a self-consistent pinned lock already contains the required Move Registry resolutions.
- **FR-010**: System MUST fail with a clear registry-unavailable error when a Move Registry dependency must be resolved but no authoritative lock data exists.
- **FR-011**: System MUST prefer self-consistent V3 or V4 `Move.lock` data over manifest crawling and MUST migrate legacy lock state to V4 without losing published identifier lineage.
- **FR-012**: System MUST reproduce upstream ordering and filtering rules for modules, dependency lists, manifest digests, named-address precedence, and excluded system packages.
- **FR-013**: System MUST pin mutable dependency references to immutable full revisions before persisting lock state.
- **FR-014**: System MUST detect same-name, different-revision diamond dependencies and abort with a clear conflict diagnostic.
- **FR-015**: System MUST provide a fidelity harness that compares toolchain output against the pinned upstream oracle for each committed fixture and caches oracle dumps by pinned release.
- **FR-016**: System MUST include fixture coverage for existing package classes and for a Move Registry package that exercises inline refs, explicit version pins, offline lock reuse, and shared transitive dependency behavior.
- **FR-017**: System MUST allow explicit fixture quarantine from oracle comparison only when the fixture remains smoke-tested and the blocker reason is documented inline.
- **FR-018**: System MUST provide a reproducible clean-checkout build-and-verify workflow that succeeds with pinned inputs and no undocumented manual steps.
- **FR-019**: System MUST enforce repository quality gates for type safety, linting, formatting, bundle-size budgets, parity verification, and required documentation updates before release.
- **FR-020**: System MUST gate automated publishing on successful fidelity verification for the exact release commit.
- **FR-021**: System MUST document public API usage, parity behavior, Move Registry usage, release-specific patch notes, and validation workflow expectations.
- **FR-022**: System MUST remain within documented scope by excluding registry authoring, unrelated developer tooling, and any product-path fallback that invokes the Sui CLI.

## Constitution Alignment _(mandatory)_

- **CA-001**: Feature has direct parity impact. It changes compiler-adjacent behavior across dependency resolution, lock generation, Move Registry hydration, fixture coverage, and release validation. Modules, dependency ordering, digest, and `Move.lock` V4 output must remain exact for all affected fixtures and environments.
- **CA-002**: Reproducibility impact is direct. Existing locks, fixture oracle dumps, vendored host tools, and pinned release metadata must remain sufficient for clean-checkout build and verify flows. Once dependency state is captured in `Move.lock`, offline rebuilds remain mandatory, including for Move Registry packages.
- **CA-003**: JS owns dependency discovery, fetch, graph resolution, address precedence, lock migration, lock generation, and Move Registry resolution. WASM owns in-memory compilation, optional in-memory testing, and emission of compiler outputs from the pre-resolved dependency graph. Rust-side manifest parsing remains narrow and filesystem-free.
- **CA-004**: Verification and docs impact is broad. This feature requires `typecheck`, `lint`, `format:check`, `build`, fixture parity, bundle-size enforcement, CI workflow validation, public API docs, CLI pipeline mapping, prompt archival, and per-release notes updates.
- **CA-005**: Package manager and workspace state changes must remain reproducible under the constitutionally required `pnpm` workflow and authoritative lockfile rules. Script entry points may remain npm-compatible by name, but contributor automation and lockfile state must stay deterministic and singular.
- **CA-006**: GitHub Actions workflow impact is direct. Mandatory fidelity validation, release asset usage, publish gating, required status checks, and automated release-tag expectations must be version-controlled and fail closed when fidelity evidence is missing.

### Key Entities _(include if feature involves data)_

- **Pinned Release**: Authoritative record of upstream Sui version, source commit, and framework freeze used for parity, fixtures, documentation, and CI tooling.
- **Build Request**: User-supplied package files, selected environment, and build options for one compile or test execution.
- **Resolved Package**: Normalized dependency unit containing immutable source identity, address mapping inputs, and published package metadata required for compilation.
- **Move Registry Resolution**: Authoritative mapping from a registry name reference to immutable source identity, published package address, selected network, and lockfile annotation.
- **Parity Fixture**: Versioned sample package and expected oracle comparison context used to prove byte-for-byte equivalence and offline reproducibility.
- **Verification Run**: Clean-checkout build, parity comparison, quality checks, and release-gate evidence tied to one pinned release and one repository commit.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 100% of committed parity fixtures build successfully through the public compiler path in both supported runtime contexts where applicable.
- **SC-002**: For 100% of non-quarantined fixtures, generated modules, dependency identifiers and order, package digest, and `Move.lock` text are identical to the pinned upstream oracle output.
- **SC-003**: 100% of committed Move Registry fixtures pass both online resolution and offline lock-only rebuild validation for the pinned release.
- **SC-004**: A clean checkout can complete the documented build and verification flow with zero undocumented manual steps and with no network dependence beyond pinned source and dependency retrieval.
- **SC-005**: Automated publishing is blocked for 100% of release attempts whose exact commit lacks a successful fidelity verification result.
- **SC-006**: Build-only distribution size stays at or below 6 MB and full distribution size stays at or below 13 MB for release candidates.
- **SC-007**: 100% of parity-affecting changes ship with updated public API docs, CLI pipeline mapping, and release-specific notes in the same change set.

## Assumptions

- Official upstream source and binary artifacts for the pinned release can be mirrored or otherwise made available to CI and local verification flows.
- Fixture inputs use synthetic or public package sources only and do not introduce sensitive or proprietary data into the repository.
- Move Registry records expose enough source and published metadata to support deterministic compilation and lockfile pinning.
- Existing contributor automation remains `pnpm`-authoritative per constitution, even if script names are invoked through npm-compatible commands in some environments.
- Registry authoring, unrelated developer tooling, and non-parity product features remain out of scope for this feature.
