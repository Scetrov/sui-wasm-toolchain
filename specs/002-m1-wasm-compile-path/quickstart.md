# Quickstart: Real WASM Compile Path (Roadmap M1)

This quickstart describes the developer flow once M1 lands. It is forward-looking; some steps
fail today against the placeholder `compile_internal` and become green as M1 implementation
proceeds.

## Prerequisites

- Node 20 LTS
- `pnpm` 9+ (constitution principle II)
- `cargo` with the `wasm32-unknown-unknown` target installed
  (`rustup target add wasm32-unknown-unknown`)
- Network access to `https://codeload.github.com` for the initial vendoring step (subsequent
  builds are offline once `sui-move-wasm/vendor/sui` is populated and the sentinel is current)

## Clean-checkout build

```sh
pnpm install
pnpm build
```

`pnpm build` invokes [scripts/build-wasm.mjs](../../scripts/build-wasm.mjs), which:

1. Reads pinned metadata from [sui-version.json](../../sui-version.json).
2. Vendors the upstream Sui workspace at the pinned commit via tarball + SHA-256 verification
   into `sui-move-wasm/vendor/sui/`.
3. Applies the workspace overlay (insert `sui-move-wasm`, prune configured members, copy
   per-version overrides, apply stub registry) and writes `.overlay-applied`.
4. Runs `cargo build --target wasm32-unknown-unknown --features build` (lite bundle) and
   `... --features build,test` (full bundle).
5. Copies the raw `.wasm` artifacts into `dist/lite/` and `dist/full/`.

Wasm-bindgen post-processing and bundle-size enforcement are owned by ROADMAP M2.

## Verify

```sh
pnpm verify
```

Runs `typecheck`, `lint`, `format:check`, and the parity harness. The parity harness:

- Runs the WASM compile path against each fixture under
  [test/integration/fixtures/](../../test/integration/fixtures/).
- For fixtures with a captured CLI oracle dump (see
  [docs/v1.68.0.md](../../docs/v1.68.0.md)), diffs modules, dependency order, and digest;
  reports `pass` or `fail`.
- For fixtures without a captured oracle, reports `oracle_pending` and does NOT block M1.
- For quarantined fixtures, reports `quarantined` with the inline blocker reason from the fixture
  definition.

## Smoke test (M1 acceptance)

```sh
node test/integration/m1_smoke_test.mjs
```

The M1 smoke entry point is a standalone script (not a `pnpm` workspace filter) because this
repository is a single package, not a monorepo. `pnpm test:integration` runs the full fidelity
harness; the standalone smoke script targets only the `nautilus/hello-move` fixture for fast
iteration during M1.

Expected outcome under M1:

- `compile_package` returns one or more non-empty base64-encoded modules.
- Zero error diagnostics.
- Cold-start ≤ 2 s, warm compile ≤ 1 s, peak WASM linear memory ≤ 256 MB on Node 20.

## Capturing CLI oracle dumps (per fixture)

Until ROADMAP M3.1 lands a single canonical capture script, the documented capture command for an
ad-hoc fixture is:

```sh
SUI_CLI=$(which sui) \
  node test/integration/transactionAnalyzer.mjs \
    --capture-oracle test/integration/fixtures/<family>/<name>
```

The captured file is committed alongside the fixture as
`test/integration/fixtures/<family>/<name>/expected.<version>.json`. The fidelity harness picks
it up automatically on the next run.

## Re-vendor / re-overlay

Force a clean re-vendor:

```sh
rm -rf sui-move-wasm/vendor/sui
pnpm build
```

Force only an overlay re-application (keep the vendored tree, drop the sentinel):

```sh
rm sui-move-wasm/vendor/sui/.overlay-applied
pnpm build
```

The next `pnpm build` detects the missing sentinel and re-applies the overlay deterministically.

## Troubleshooting

| Symptom                                             | Likely cause                                                                        | Action                                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `[build-wasm] stage-3: tarball SHA-256 mismatch`    | Upstream tarball regeneration drift, or `sui-version.json#tarball.sha256` is stale. | Re-compute the SHA-256 of the upstream tarball at the pinned commit and update `sui-version.json` via the M5.3 runbook.             |
| `[build-wasm] stage-4: overlay sub-step <n> failed` | Per-version override or stub conflict.                                              | Inspect `sui-move-wasm/vendor/sui` (left in place for diagnostics), fix the conflicting override or stub, re-run.                   |
| `compile_package: <category>: ...`                  | Structured diagnostic from real compile path.                                       | Match the category to [contracts/wasm-compile-internal.md](contracts/wasm-compile-internal.md) and address the resolver-side input. |
| `test_capability_unavailable`                       | `lite` bundle invoked a test entry point.                                           | Switch to the `full` bundle for test workloads.                                                                                     |
| Performance regression in CI                        | Compile-path change exceeded SC-009 budgets.                                        | Profile against `nautilus/hello-move`; the fidelity workflow uploads timings as artifacts.                                          |
| `oracle_pending` in fidelity output                 | Fixture has no captured CLI oracle for the pinned release.                          | Capture the oracle (see "Capturing CLI oracle dumps") or rely on M3.1 graduation.                                                   |

## What M1 does NOT change

- The TypeScript resolver, lockfile generator, lockfile migration, MVR resolver, and fetcher.
- The `Move.lock` V4 text format (still emitted by JS).
- The bundle-size budgets (`lite` ≤ 6 MB, `full` ≤ 13 MB) — enforced under M2.
- The deploy gate (still requires fidelity success on the exact release commit).
