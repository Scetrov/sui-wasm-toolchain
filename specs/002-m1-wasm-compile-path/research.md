# Phase 0 Research: Real WASM Compile Path (Roadmap M1)

All NEEDS CLARIFICATION items from the spec were resolved in the clarify session
([spec.md §Clarifications](spec.md)). This document records the supporting research and
best-practices analysis behind each Technical Context decision.

## Decision 1 — Vendor pinned upstream via tarball + SHA-256

**Decision**: Download `https://codeload.github.com/MystenLabs/sui/tar.gz/<sha>` where `<sha>` is
read from `sui-version.json#commit`, verify against a SHA-256 recorded in `sui-version.json`, then
extract into `sui-move-wasm/vendor/sui`.

**Rationale**:

- Tarball download is faster than `git clone --filter=blob:none` (no history, no refs negotiation),
  works without the `git` binary on minimal CI runners, and produces a stable byte stream that can
  be hashed end-to-end.
- A recorded SHA-256 is the only way to detect upstream tarball regeneration drift (GitHub
  occasionally re-packs archive output formats; without the hash we cannot tell a regeneration
  from a tampered download).
- Aligns with constitution principle II: the only network step is bounded, hash-verified, and
  cacheable.

**Alternatives considered**:

- Shallow `git clone` at the SHA — requires `git` in CI, slower, harder to hash deterministically
  (pack-file ordering is not stable).
- Authenticated GitHub API + `GITHUB_TOKEN` — adds a secret to the build path with no benefit when
  the public archive endpoint is unauthenticated and rate-limit-tolerant for our cadence.
- Git submodule pinned to the SHA — bloats the working tree, complicates clean-checkout semantics,
  and forces every contributor to manage submodule state manually.

## Decision 2 — Build target `wasm32-unknown-unknown`, single-threaded

**Decision**: Use `wasm32-unknown-unknown` with no atomics or shared-memory features. Any upstream
crate that requires threads is replaced via the stub registry or pruned from the compile path.

**Rationale**:

- Broadest browser + Node compatibility; no `SharedArrayBuffer` / COOP+COEP requirement on
  consumers.
- Constitution principle III explicitly forbids new native-only thread dependencies; threading
  must be a stub-or-prune problem, not a target-feature concession.
- Move compilation is an embarrassingly serial workload at the package boundary; threading would
  not improve `nautilus/hello-move` warm-compile times within the M1 budget.

**Alternatives considered**:

- `wasm32-unknown-unknown` + atomics + bulk-memory + `wasm-bindgen-rayon` — moves threading from a
  stub problem to a host problem, violating principle III and complicating browser deployment.
- `wasm32-wasip1` — gives a sandboxed std::fs but is not browser-runnable; would require dual
  builds and undermines the "one bundle works in both hosts" promise.

## Decision 3 — Sentinel-based overlay rollback

**Decision**: Track overlay success with a `.overlay-applied` sentinel inside
`sui-move-wasm/vendor/sui`. On any overlay failure, remove the sentinel only (leave the broken
tree on disk). On the next run, treat a missing sentinel as "must re-vendor and re-overlay from
scratch", which wipes `vendor/sui` first.

**Rationale**:

- Preserves debug evidence (the half-state on disk) for the failing contributor or CI run.
- Idempotent fast path: when the sentinel is present and matches the pinned commit + overlay
  hash, the build skips both vendoring and overlay work (research decision aligned with
  ROADMAP M2.5).
- Matches the existing `.pinned-commit` stamp pattern already in
  [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs).

**Alternatives considered**:

- Delete `vendor/sui` on failure — destroys debug evidence, costs another full re-download on the
  retry attempt.
- Atomic temp-dir + rename — cleanest in theory but the overlay touches files at many depths and
  some upstream crates have absolute path assumptions during `cargo` resolution; renaming a
  partially-resolved cargo workspace is fragile.
- Snapshot + restore — doubles disk usage and adds a non-trivial restore failure mode.

## Decision 4 — Oracle-pending parity policy for M1

**Decision**: SC-003 (byte-identical parity) is evaluated only on fixtures that have a captured
CLI oracle dump for the pinned release. Fixtures without an oracle are reported by the parity
harness as "oracle pending" and do not block M1. Full-coverage parity formally graduates with
ROADMAP M3.1.

**Rationale**:

- Parity-without-oracle is unverifiable; reporting "pass" against no baseline would be a worse
  kind of green than "oracle pending."
- M1 is the milestone where parity becomes *measurable*; the milestone where parity becomes
  *exhaustive* is M3 by design.
- Keeps M1 shippable on its own merits (real bytecode + smoke fixture + harness wiring) instead
  of folding M3.1 oracle-capture work into M1's blast radius.

**Alternatives considered**:

- Block M1 on capturing all oracles first — collapses M3.1 into M1 and inflates scope.
- Smoke only, drop SC-003 from M1 entirely — loses the harness-wired-and-running gate.
- One fixture per family — arbitrary and creates a confusing partial-parity definition.

## Decision 5 — Explicit M1 performance budgets

**Decision**: On Node 20, M1 compile path budgets are cold-start ≤ 2 s, warm
`nautilus/hello-move` compile ≤ 1 s, and peak WASM linear memory ≤ 256 MB. CI captures these
on every run and fails when any budget is exceeded.

**Rationale**:

- Anchors M6.4 (perf regression assertions) to a concrete baseline instead of an uncalibrated
  "does not regress" gate.
- Each budget is observable from JS without instrumentation: cold-start = wall time of first
  `compile_internal` after `WebAssembly.instantiate`; warm compile = wall time of subsequent
  call; peak memory = `WebAssembly.Memory#buffer.byteLength` snapshot post-compile.
- 256 MB linear-memory ceiling fits comfortably in browser default limits (4 GiB max, but most
  tabs OOM well before 1 GiB).

**Alternatives considered**:

- Defer to M6 — leaves M1 with no lower bound on acceptability; trivially shippable
  pathological compile paths would slip through.
- Budget vs upstream CLI × 5 — couples M1 to ambient hardware variance of the CLI oracle run,
  making CI flaky.

## Decision 6 — Stub registry as single source of truth

**Decision**: All native-crate replacements land in `scripts/build-config.json#stubs` and point
at hollow crates under `scripts/stubs/<crate>/`. New stubs land in this registry rather than as
ad-hoc workspace overrides or per-file patches.

**Rationale**:

- Centralization is required by ROADMAP cross-cutting risk "Upstream churn" — version bumps must
  be auditable from one location.
- Existing entries (`rocksdb`, `tokio-rustls`, `fastcrypto-zkp`) already follow this pattern.
- A pinned-version bump that introduces a disallowed crate must fail with a diagnostic that names
  the crate and points at this registry (FR-013).

**Alternatives considered**:

- Per-version `[patch.crates-io]` blocks scattered across `sui-move-wasm/overrides/` — duplicates
  state, makes audits expensive.
- `cargo` features only — many native deps are unconditional in their parent crate and cannot be
  feature-gated away without source patching.

## Decision 7 — Digest computation parity

**Decision**: Compute the 32-byte package digest by calling the patched upstream `move-package`
digest function directly rather than re-implementing it on our side.

**Rationale**:

- The digest algorithm is the byte-oracle for downstream `Move.lock` text (cross-cutting risk
  "Digest / lock-text drift"); any divergence breaks parity at the lock boundary.
- Re-implementing in our crate would create a second source of truth and a permanent maintenance
  cost on every upstream version bump.
- Calling upstream means digest changes track upstream automatically when version bumps land.

**Alternatives considered**:

- Re-implement using `blake2` / `sha2` directly — fast to write, slow to keep aligned across
  upstream changes.
- Compute digest in JS — pulls manifest canonicalization into TS, expanding the boundary surface
  and contradicting principle III.

## Open Questions Carried Into Implementation

None blocking. All items above are decisions, not open questions. Implementation may surface
secondary stub additions during the M1.5 audit; those land in
`scripts/build-config.json#stubs` per Decision 6 and do not require spec amendment.
