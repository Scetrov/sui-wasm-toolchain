# Research: Sui WASM Toolchain

## Decision 1: Single source of truth for upstream Sui release

- **Decision**: Use root `sui-version.json` as the only authoritative record for Sui version, upstream commit SHA, and framework freeze tag. Implementation starts by discovering the exact 40-character commit and framework-freeze SHA for version `1.68.0`, then all scripts, docs, harness logic, and workflows read from that file only.
- **Rationale**: Parity and reproducibility both fail if version literals drift across scripts, fixtures, and CI. Centralizing release metadata makes oracle dumps, source tarballs, release tags, and docs move in lockstep.
- **Alternatives considered**:
  - Hardcode version strings inside workflows and scripts. Rejected because drift is likely and violates constitution.
  - Derive version from package metadata only. Rejected because framework freeze and upstream commit are distinct values that package metadata does not fully describe.

## Decision 2: Keep resolution and lock authority in TypeScript; keep Rust/WASM compilation-only

- **Decision**: TypeScript owns dependency graph construction, git/MVR fetch, address precedence, lock hydration, legacy lock migration, manifest-digest generation, and final `PackageGroup` assembly. Rust/WASM accepts only in-memory files, pre-resolved dependencies, and build/test options, then performs compilation and optional tests.
- **Rationale**: The JS runtime is the portable place for network IO, caching, and lockfile logic. Narrowing Rust to in-memory compilation avoids new native-only dependencies and keeps browser/Node behavior aligned.
- **Alternatives considered**:
  - Re-implement manifest crawling and lock hydration inside Rust. Rejected because it widens the WASM host surface and duplicates authoritative resolver logic.
  - Split resolution logic between JS and Rust. Rejected because parity bugs become harder to localize and state ownership becomes ambiguous.

## Decision 3: Deterministic upstream workspace patching via scripted overlays and stub crates

- **Decision**: `scripts/build-wasm.mjs` performs all workspace prep in deterministic order: clean outputs, fetch pinned Sui source, overlay `sui-move-wasm/`, patch workspace members and crates, apply per-version source overrides, copy vendored crate forks, build with vendored host tools, then post-process outputs into `full` and `lite` bundles.
- **Rationale**: A single orchestration script is the only practical way to make clean-checkout builds reproducible, auditable, and cheap on re-run. Hollow stubs preserve compilation without silently disabling higher-level features.
- **Alternatives considered**:
  - Manual pre-build steps in contributor docs. Rejected because that breaks determinism and CI parity.
  - Host-installed `wasm-bindgen` and `wasm2es6js`. Rejected because toolchain drift would invalidate reproducibility.

## Decision 4: Move Registry resolution must round-trip through `Move.lock`

- **Decision**: Parse `r.mvr` references into typed records, resolve them to immutable git source plus published package address, then persist both source pinning and an `mvr` annotation into `[pinned.<env>.<pkg>]` lock entries. When authoritative lock data exists, builds skip further registry calls and succeed offline.
- **Rationale**: Registry lookups are mutable and network-bound. Lock round-tripping is the only way to preserve reproducibility and allow browser/Node builds to remain deterministic after first resolution.
- **Alternatives considered**:
  - Cache registry responses on disk. Rejected because browser execution and repo determinism cannot rely on host-local caches.
  - Re-query MVR on every build and trust latest response. Rejected because it breaks offline parity and mutable dependencies would drift.

## Decision 5: Public verification hinges on fixture parity, cached CLI dumps, and fail-closed CI gates

- **Decision**: Use `test/integration/fidelity_test.mjs` as the single oracle-comparison harness. It builds fixtures via WASM, compares against the pinned CLI dump, caches CLI results per fixture and pinned version, enforces order-sensitive comparisons, and is wired into a GitHub Actions fidelity workflow that publish/deploy depends on.
- **Rationale**: One harness and one CI gate reduce ambiguity about what counts as parity. Cached CLI dumps make PR feedback practical while still proving the pinned oracle relationship.
- **Alternatives considered**:
  - Separate ad hoc fixture scripts. Rejected because parity criteria would drift.
  - Publish without checking fidelity on the exact commit. Rejected because release trust would depend on manual discipline.

## Decision 6: Planning and docs remain `pnpm`-authoritative even if script names mirror npm conventions

- **Decision**: Contributor docs, CI commands, and lockfile management use `pnpm`. Script keys in `package.json` still use the prompt's requested names so `npm run <script>` remains possible, but the authoritative workflow and lockfile are `pnpm`-based.
- **Rationale**: This reconciles the project constitution with the prompt's script naming without fragmenting dependency management.
- **Alternatives considered**:
  - Switch constitution to npm. Rejected because it would weaken reproducibility rules already ratified for this repo.
  - Ignore the prompt's script names entirely. Rejected because the requested developer interface would no longer match the mission brief.
