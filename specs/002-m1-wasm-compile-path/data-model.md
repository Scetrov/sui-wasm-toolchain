# Phase 1 Data Model: Real WASM Compile Path (Roadmap M1)

This feature is a build-pipeline + compiler-internals change. It does not introduce a runtime
persistence layer or a new domain object graph. The "data model" here describes the structured
inputs, outputs, and on-disk artifacts that cross trust boundaries during the M1 work.

## Entity: Pinned Release Metadata

**Lives at**: [sui-version.json](../../sui-version.json) (extended in M1).

| Field            | Type                 | Required     | Purpose                                                                                              |
| ---------------- | -------------------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| `version`        | string (semver)      | yes          | Upstream Sui release version.                                                                        |
| `commit`         | string (40-char hex) | yes          | Immutable upstream commit SHA.                                                                       |
| `tag`            | string               | yes          | Framework freeze tag for mainnet pinning semantics.                                                  |
| `notes`          | string               | yes          | Free-form description; constitution-required pointer.                                                |
| `tarball.sha256` | string (64-char hex) | **new (M1)** | SHA-256 of `https://codeload.github.com/MystenLabs/sui/tar.gz/<commit>`; verified before extraction. |

**Validation rules**:

- `commit` MUST be a 40-character lowercase hex string.
- `tarball.sha256` MUST be a 64-character lowercase hex string when present.
- All build, parity, CI, and docs references resolve via this file (constitution principle II);
  no version literals elsewhere.

**State transitions**: Mutated only by the documented version-bump runbook (ROADMAP M5.3); the
build pipeline only reads it.

## Entity: Vendored Upstream Workspace

**Lives at**: `sui-move-wasm/vendor/sui/` (gitignored).

| Field                       | Type                     | Purpose                                                                                  |
| --------------------------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| `<extracted upstream tree>` | filesystem subtree       | Immutable input to the overlay step.                                                     |
| `.pinned-commit`            | text file (40-char SHA)  | Records the commit currently extracted; existing convention.                             |
| `.overlay-applied`          | text file (overlay hash) | **new (M1)** Sentinel; presence + matching hash signals overlay is complete and current. |

**Lifecycle**:

1. Empty or stale → `scripts/build-wasm.mjs` downloads tarball, verifies SHA-256, extracts.
2. Extracted but no `.overlay-applied` → overlay applied; sentinel written on success.
3. Sentinel present and hash matches current pinned commit + overlay inputs → fast path, no work.
4. Overlay step fails at any sub-stage → sentinel removed; tree left in place for diagnostics; next
   run re-vendors from scratch (clears `vendor/sui` first).

**Validation rules**:

- Sentinel hash MUST cover: pinned commit, `scripts/build-config.json#patches`,
  `scripts/build-config.json#stubs`, and the override tree under
  `sui-move-wasm/overrides/<version>/`.
- Sentinel absence is the only authoritative "needs overlay" signal; file presence alone is not
  trusted.

## Entity: Workspace Overlay

**Conceptual entity** — applied by the build orchestrator; not a single file.

**Inputs**:

- `scripts/build-config.json#patches.workspaceMembers` — members to insert (e.g., `sui-move-wasm`).
- `scripts/build-config.json#patches.removeWorkspaceMembers` — members to prune.
- `sui-move-wasm/overrides/<version>/**` — per-version source overrides copied verbatim.
- `scripts/build-config.json#stubs[]` — stub crate registry, applied via `[patch.crates-io]` or
  workspace-member substitution.

**Output**: The vendored tree mutated to a state where `cargo build --target
wasm32-unknown-unknown --features build` (and `... --features build,test`) succeeds without
native syscalls in the produced `.wasm`.

**Invariants**:

- Overlay application is deterministic: identical inputs produce identical on-disk state.
- Overlay is total or nothing: either the sentinel is written and all sub-stages succeeded, or
  the sentinel is absent and the next run re-vendors.

## Entity: Stub Registry Entry

**Lives at**: `scripts/build-config.json#stubs[]`.

| Field      | Type                        | Required | Purpose                                                          |
| ---------- | --------------------------- | -------- | ---------------------------------------------------------------- |
| `crate`    | string                      | yes      | Cargo crate name being replaced.                                 |
| `reason`   | string                      | yes      | Why the native crate is unsuitable for the WASM compile path.    |
| `stubPath` | string (repo-relative path) | yes      | Location of the hollow replacement crate under `scripts/stubs/`. |

**Validation rules**:

- Each `stubPath` MUST point to a directory containing a valid `Cargo.toml` and `lib.rs` that
  exports the same public surface upstream consumers reference (or compiles down to a no-op for
  unreachable code paths).
- New stubs MUST land here, not as ad-hoc per-version overrides (FR-012).

## Entity: `CompileInput` (Rust ↔ JS boundary)

**Lives at**: [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) (existing struct,
unchanged shape; M1 wires it into the real compiler).

| Field          | Type                       | Source      | Purpose                                                        |
| -------------- | -------------------------- | ----------- | -------------------------------------------------------------- |
| `files`        | `BTreeMap<String, String>` | TS resolver | In-memory file map for the root package (path → source text).  |
| `dependencies` | `Vec<DependencyInput>`     | TS resolver | Fully-resolved dependency graph in compiler order.             |
| `options`      | `CompileOptions`           | TS caller   | environment, stripMetadata, suppressWarnings, ansiColor, lint. |

**`DependencyInput` fields**:

| Field             | Type                       | Purpose                                                                  |
| ----------------- | -------------------------- | ------------------------------------------------------------------------ |
| `packageName`     | string                     | Move package name.                                                       |
| `addressMapping`  | `BTreeMap<String, String>` | Named-address → numeric address resolution.                              |
| `originalId`      | string (32-byte hex)       | Original publication id.                                                 |
| `publishedAt`     | string (32-byte hex)       | Current publication id (may differ for upgrades).                        |
| `manifestDigest`  | string (32-byte hex)       | Resolver-computed digest; compiler verifies.                             |
| `dependencyNames` | `Vec<String>`              | Names of this dep's own dependencies (already in `dependencies` vector). |
| `files`           | `BTreeMap<String, String>` | In-memory file map for this dep.                                         |

**Invariants**:

- `dependencies` ordering MUST match upstream compiler dependency order; the compiler does not
  re-sort.
- `addressMapping` keys MUST cover every named address referenced by the package's source.
- `manifestDigest` MUST equal the digest the patched upstream `move-package` would compute; a
  mismatch is a diagnostic, not silent acceptance (FR-005, FR-015).

## Entity: `CompileOutput` (Rust ↔ JS boundary)

**Lives at**: [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs) (existing struct, M1
populates it for real).

| Field          | Type                   | Purpose                                             |
| -------------- | ---------------------- | --------------------------------------------------- |
| `modules`      | `Vec<String>` (base64) | Compiled module bytes in compiler dependency order. |
| `dependencies` | `Vec<String>` (hex)    | Dependency identifiers in compiler order.           |
| `digest`       | string (32-byte hex)   | Package digest; byte-oracle for `Move.lock`.        |
| `warnings`     | `Option<String>`       | Compiler warning text when present.                 |

**Invariants**:

- `modules` order MUST be deterministic across repeated and concurrent invocations on the same
  WASM instance for identical inputs (FR-014, SC-007).
- `digest` MUST be byte-identical to the upstream `move-package` digest for the same input
  (FR-006, SC-003).

## Entity: `TestOutput` (Rust ↔ JS boundary, `full` bundle only)

**Lives at**: [sui-move-wasm/src/lib.rs](../../sui-move-wasm/src/lib.rs).

| Field      | Type             | Purpose                                                    |
| ---------- | ---------------- | ---------------------------------------------------------- |
| `pass`     | `u32`            | Count of passing Move unit tests.                          |
| `fail`     | `u32`            | Count of failing Move unit tests.                          |
| `output`   | string           | Combined runner output text suitable for parity debugging. |
| `warnings` | `Option<String>` | Compiler warning text when present.                        |

**Invariants**:

- Counts MUST match `sui move test` summary for the same inputs on the pinned release.
- `lite` bundle MUST not contain test entry-point symbols (FR-009, SC-006).

## Entity: Parity Harness Result (per fixture)

**Lives at**: in-memory output of
[test/integration/fidelity_test.mjs](../../test/integration/fidelity_test.mjs); CI surfaces it.

| Field           | Type                                                   | Purpose                                                               |
| --------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| `fixture`       | string                                                 | Repo-relative fixture path.                                           |
| `status`        | enum (`pass`, `fail`, `quarantined`, `oracle_pending`) | Outcome category.                                                     |
| `diffs`         | object                                                 | Per-dimension byte diffs (modules, dependencies, digest) when `fail`. |
| `oracleVersion` | string                                                 | Pinned release the oracle was captured against.                       |
| `pendingReason` | string                                                 | Why no oracle is available (when `oracle_pending`).                   |

**Invariants**:

- `oracle_pending` status does NOT block M1 (Decision 4).
- `quarantined` status MUST carry an inline blocker reason in the fixture definition
  (constitution + spec FR-017 from feature 001).
