<!--
Sync Impact Report
Version change: 1.1.0 -> 1.2.0
Modified principles:
- Template Principle 1 -> I. Upstream Fidelity Is Law
- II. Deterministic Reproducibility -> II. Deterministic Reproducibility
- Template Principle 3 -> III. Typed JS Resolution, Portable WASM Compilation
- Template Principle 4 -> IV. Lockfile-Authoritative Dependency Resolution
- V. Verification Gates Over Convenience -> V. Verification Gates Over Convenience
Added sections:
- Technical Constraints & Boundaries
- Delivery Workflow
Removed sections:
- None
Templates requiring updates:
- ✅ .specify/templates/plan-template.md
- ✅ .specify/templates/spec-template.md
- ✅ .specify/templates/tasks-template.md
- ✅ .specify/templates/commands/ (directory not present; no command templates required syncing)
Follow-up TODOs:
- None
-->

# Sui WASM Toolchain Constitution

## Core Principles

### I. Upstream Fidelity Is Law

Every compiler-affecting behavior MUST match the pinned upstream Sui CLI release defined in
`sui-version.json`. Parity includes module bytes and order, dependency list and order, package
digest, and `Move.lock` V4 contents for the same inputs and environment. Any divergence MUST be
fixed at the root cause or quarantined with an inline blocker reason and tracking issue; output
normalization that hides a mismatch is forbidden. Rationale: the project exists to deliver
trustworthy CLI-equivalent results without invoking the CLI in product code.

### II. Deterministic Reproducibility

`pnpm install`, `pnpm build`, and `pnpm verify` MUST succeed from a clean checkout using pinned
inputs, vendored host tools, and documented environment variables only. `pnpm` is the mandatory
JavaScript package manager for contributor workflows, CI, lockfile generation, and script
execution. All Sui release metadata MUST be read from `sui-version.json`; duplicate version
literals elsewhere are forbidden. Re-runs MUST be idempotent and cheap when the workspace is
already pinned, and lock-backed builds MUST remain offline-reproducible once dependency state is
captured. Rationale: determinism is a product requirement, not a best-effort property.

### III. Typed JS Resolution, Portable WASM Compilation

Dependency discovery, fetch, graph resolution, address mapping, lockfile migration, and MVR
resolution MUST live in typed TypeScript. Rust/WASM MUST consume explicit in-memory inputs, keep
its host boundary narrow, and avoid new native-only filesystem, thread, socket, or syscall
dependencies. Browser and Node.js support MUST be preserved together for every public API change.
Rationale: a strict JS/WASM split keeps the compiler portable, auditable, and testable.

### IV. Lockfile-Authoritative Dependency Resolution

When a `Move.lock` V3 or V4 file is self-consistent, resolution MUST hydrate from the lock before
manifest crawling. Mutable sources MUST be pinned to concrete 40-character SHAs, MVR resolutions
MUST round-trip through `Move.lock`, and ordering semantics MUST match the CLI's sorted structures
and compiler dependency order exactly. Offline success with an existing lock is mandatory,
including for MVR-backed packages. Rationale: reproducible dependency state is the foundation of
parity and offline builds.

### V. Verification Gates Over Convenience

Every change MUST keep `typecheck`, `lint`, `format:check`, `build`, bundle size limits, fixture
parity, and documentation requirements green or explicitly justified; implementation is not done
until all these checks pass. GitHub Actions is the mandatory CI platform for repository automation;
required validation, publish, and deploy gates MUST be implemented as version-controlled workflows
under `.github/workflows/`. CI publish and deploy paths MUST fail closed unless the fidelity
workflow has passed on the exact release commit. Release tags MUST be created by automated release
workflows, not by ad hoc manual tagging. Public API, CLI pipeline mapping, release notes, and fixture
coverage MUST be updated in the same change when behavior changes. Rationale: release quality is
proven by automated evidence, not intent.

## Technical Constraints & Boundaries

- The supported implementation stack is TypeScript, Rust edition 2024, and `wasm32-unknown-unknown`.
- `pnpm` is the sole supported JavaScript package manager. `pnpm-lock.yaml` is the authoritative
  dependency lockfile, and `package-lock.json` or `yarn.lock` MUST NOT be committed.
- GitHub Actions workflows under `.github/workflows/` are the sole supported CI/CD entry points for
  validation, release, publish, and deployment automation.
- The product path MUST NOT invoke the Sui CLI binary; the CLI is an external oracle for parity
  verification only.
- Vendored toolchain binaries in `local-bin/` are the canonical host tools for WASM post-processing;
  registry-packaged substitutes are forbidden.
- Fixtures MUST prefer real git or MVR sources plus lockfiles; relying on vendored local Move
  dependencies to simulate resolver behavior is forbidden.
- The codebase MUST stay within the documented scope: no publisher, LSP, scaffolding generator, or
  unrelated product features without a constitutional amendment.
- Synthetic data only. Secrets, personal data, payment data, and other sensitive records MUST NOT be
  added to fixtures, logs, docs, or prompts.

## Delivery Workflow

- Every spec and implementation plan MUST identify fidelity impact, reproducibility impact, JS/WASM
  boundary changes, lockfile implications, fixture updates, and required documentation updates.
- Any change to JavaScript dependencies, install steps, or script invocation MUST preserve `pnpm`
  as the documented and automated execution path.
- Any change that affects validation, publishing, or deployment MUST specify the impacted GitHub
  Actions workflows, required status checks, and whether automated release tagging behavior changes.
- Before changing Rust overrides or stubs, contributors MUST inspect the pinned upstream Sui source at
  the exact commit in `sui-version.json` and verify the target API rather than assuming signatures.
- Changes to dependency resolution, `Move.lock`, address handling, fixture sources, or MVR behavior
  MUST include integration coverage that exercises both the happy path and the expected failure or
  offline path.
- Quarantined parity tests are allowed only as a temporary exception, and each quarantine MUST name
  the blocker and tracking issue in the fixture definition.
- Reviews and PR approvals MUST verify constitution compliance, with explicit attention to pinned
  version usage, output ordering, lockfile authority, and CI gate changes.

## Governance

This constitution overrides conflicting local habits, draft templates, and undocumented workflow
conventions. Day-to-day implementation guidance may live in `.github/copilot-instructions.md`, but
this constitution is the highest-priority project rule set.

Amendments MUST include: the proposed rule change, the reason for the change, the impacted templates
or workflow files, and any migration steps needed to keep existing specs or tasks valid.

Versioning policy is semantic:

- MAJOR: remove or materially redefine a core principle or governance requirement.
- MINOR: add a new principle, a new mandatory section, or a materially stronger delivery gate.
- PATCH: clarify wording, fix ambiguity, or make non-semantic editorial improvements.

Compliance review expectations are mandatory:

- Every `/speckit.plan` output MUST pass the Constitution Check before research and after design.
- Every `/speckit.tasks` output MUST include verification and documentation work required by this
  constitution.
- Every PR review MUST confirm parity impact, reproducibility impact, CI workflow impact, and
  release-gate impact.

**Version**: 1.2.0 | **Ratified**: 2026-04-30 | **Last Amended**: 2026-04-30
