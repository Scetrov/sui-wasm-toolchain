# Build Pipeline Contract: Vendor + Overlay + Cargo Build (M1)

**Owner**: [scripts/build-wasm.mjs](../../../scripts/build-wasm.mjs)
**Consumers**: `pnpm build`, `.github/workflows/fidelity.yml`, contributors running clean-checkout
builds.

## Inputs

- [sui-version.json](../../../sui-version.json) — pinned `commit`, `tarball.sha256`.
- [scripts/build-config.json](../../../scripts/build-config.json) — `patches`, `stubs`, `bundles`,
  `vendoredTools`.
- `sui-move-wasm/overrides/<version>/**` — per-version source overrides.
- `scripts/stubs/<crate>/**` — hollow stub crates referenced by the registry.
- `local-bin/bin/{wasm-bindgen,wasm2es6js,wasm-pack}` — vendored host tools (M2 consumes; M1 only
  requires their presence to be optional).

## Stages

### Stage 1 — Read pinned metadata

Read `sui-version.json` and `scripts/build-config.json`. Fail if `tarball.sha256` is missing on
pinned releases that have shipped after M1 lands.

### Stage 2 — Clean prior outputs

Remove `dist/`. Leave `sui-move-wasm/vendor/sui` alone unless Stage 3 decides to re-vendor.

### Stage 3 — Ensure vendored upstream

- If `sui-move-wasm/vendor/sui/.pinned-commit` matches `sui-version.json#commit` AND
  `.overlay-applied` exists with a hash matching the current overlay inputs → skip to Stage 5.
- If `.pinned-commit` does not match OR `.overlay-applied` is absent OR the overlay-input hash
  has changed:
  1. Remove `sui-move-wasm/vendor/sui` entirely.
  2. Download `https://codeload.github.com/MystenLabs/sui/tar.gz/<commit>`.
  3. Verify the downloaded byte stream against `sui-version.json#tarball.sha256`. On mismatch,
     abort and leave nothing extracted.
  4. Extract the tarball into `sui-move-wasm/vendor/sui` (single root directory).
  5. Write `.pinned-commit` with the verified commit SHA.

### Stage 4 — Apply overlay deterministically

In order:

1. Insert each entry from `patches.workspaceMembers` into the upstream root `Cargo.toml`'s
   `[workspace] members` array (after de-duplication).
2. Remove each entry from `patches.removeWorkspaceMembers` from the same array.
3. Copy the contents of `sui-move-wasm/overrides/<version>/**` into the vendored tree, preserving
   directory structure and overwriting matching files.
4. For each `stubs[]` entry, register a `[patch.crates-io]` substitution (or workspace-member
   substitution where the crate is workspace-local) pointing at `scripts/stubs/<crate>/`.
5. Compute `overlay_hash = sha256(pinned_commit || patches || stubs || override_tree)` and write
   it to `sui-move-wasm/vendor/sui/.overlay-applied`.

**Failure handling**: Any error between sub-steps 1–4 must remove `.overlay-applied` (if
present), surface a diagnostic naming the failed sub-step, and exit non-zero. The vendored tree
is left in place for inspection. The next build run re-vendors from scratch (Stage 3).

### Stage 5 — Cargo build per bundle

For each entry in `bundles`:

```sh
cargo build \
  --manifest-path sui-move-wasm/vendor/sui/sui-move-wasm/Cargo.toml \
  --release \
  --target wasm32-unknown-unknown \
  --no-default-features \
  --features <bundle.features joined>
```

Notes:

- `--target wasm32-unknown-unknown` is mandatory; no atomics, no shared memory, no `wasm32-wasip1`.
- The manifest path resolves through the vendored tree because `sui-move-wasm` is now a workspace
  member of the patched upstream.
- Environment passed to cargo:
  - `PATH` prefixed with `local-bin/bin/`.
  - `SUI_PINNED_COMMIT`, `SUI_PINNED_VERSION` exported for Rust `build.rs` consumption.

### Stage 6 — Copy raw `.wasm` artifact

After cargo, copy
`sui-move-wasm/vendor/sui/target/wasm32-unknown-unknown/release/sui_move_wasm.wasm` into
`dist/<bundle.outDir>/<bundle.wasmFile>`. M2 owns wasm-bindgen + wasm2es6js post-processing; M1
only guarantees the raw `.wasm` exists.

## Outputs

- `dist/lite/sui_move_wasm_lite_bg.wasm`
- `dist/full/sui_move_wasm_full_bg.wasm`
- `sui-move-wasm/vendor/sui/.overlay-applied` (sentinel)
- Non-zero exit code on any stage failure.

## Diagnostics

Each stage MUST emit a single-line `[build-wasm] <stage>: <message>` log. Failures MUST name the
stage and the offending input (e.g., `[build-wasm] stage-3: tarball SHA-256 mismatch (expected
<hex>, got <hex>)`). FR-013 diagnostics for disallowed transitive native deps MUST name the
offending crate AND reference `scripts/build-config.json#stubs`.

## Determinism Guarantees

- Identical pinned metadata + overlay inputs MUST produce byte-identical `.wasm` artifacts across
  runs and machines (modulo cargo's release-mode determinism, which is the upstream baseline).
- Idempotent fast path: when sentinel hash matches, Stage 3–4 do zero filesystem mutations.

## Out of Scope (Deferred)

- Wasm-bindgen / wasm2es6js post-processing — owned by M2.
- Bundle-size enforcement — owned by M2.4.
- Symbol-section + import-section CI scans — owned by M2.3 / M1.5 audit (this contract only
  requires the raw `.wasm` to exist).
