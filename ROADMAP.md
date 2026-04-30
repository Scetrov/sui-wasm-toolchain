# Roadmap: Production-Grade Bytecode-Compatible WASM Toolchain

> Goal: A browser- and Node-capable Sui Move compiler that produces **byte-for-byte
> identical** modules, dependency order, package digest, and `Move.lock` V4 text to
> the pinned upstream Sui CLI release ([`sui-version.json`](sui-version.json)) — with
> no CLI invocation in product code, fully reproducible from a clean checkout, and
> gated by fail-closed CI.

The Spec Kit task list ([specs/001-sui-wasm-toolchain/tasks.md](specs/001-sui-wasm-toolchain/tasks.md))
covers contracts, scaffolds, and CI plumbing — those are complete. This roadmap
tracks the **remaining work to make the toolchain actually compile Move bytecode in
the browser at parity with `sui` `1.68.0`**.

Status legend: `[ ]` not started · `[~]` partial / scaffolded · `[x]` done.

---

## Milestone 1 — Real WASM Compile Path (P0, blocks everything)

The Rust crate currently exposes the public `wasm_bindgen` surface but
[`compile_internal`](sui-move-wasm/src/lib.rs#L107) and `test_internal` return
"requires the patched upstream Sui workspace overlay" errors. No bytecode is
emitted yet.

- [x] **M1.1 — Vendor pinned upstream Sui workspace.**
      Automate `sui-move-wasm/vendor/sui` clone + checkout of the SHA in
      [`sui-version.json`](sui-version.json) inside [`scripts/build-wasm.mjs`](scripts/build-wasm.mjs#L34)
      (currently only verifies a `.pinned-commit` stamp and exits if missing).
      _Implemented in tasks T005, T007 (tarball + sha256 + sentinel-based rollback)._
- [x] **M1.2 — Apply workspace overlay deterministically.**
      Implement the documented stage 4 in [`scripts/build-wasm.mjs`](scripts/build-wasm.mjs):
      insert `sui-move-wasm` as a workspace member, prune
      `scripts/build-config.json#patches.removeWorkspaceMembers`, copy per-version
      source overrides from [`sui-move-wasm/overrides/`](sui-move-wasm/overrides/),
      and inject hollow stubs from [`scripts/stubs/`](scripts/stubs/) via
      `[patch.crates-io]` / workspace-member replacement. _Implemented in T006._
- [x] **M1.3 — Wire `move-package` + `move-compiler` into `compile_internal`.**
      Replace the placeholder `Err(...)` in [`sui-move-wasm/src/lib.rs`](sui-move-wasm/src/lib.rs#L107)
      with a real call into the patched upstream compiler that:
  1. Builds an in-memory `PackageGraph` from `CompileInput.dependencies`. _T013, T014._
  2. Honors `addressMapping`, `originalId`, `publishedAt`, `manifestDigest` exactly
     as the CLI's `BuildConfig` resolver path does. _T026, T027._
  3. Returns base64-encoded modules in compiler dependency order. _T013._
- [x] **M1.4 — Compute the 32-byte package digest in Rust.**
      Match the upstream `move-package` digest algorithm bit-for-bit (input ordering,
      hash domain separator, manifest canonicalization). _Implemented in T019 with
      Blake2b-256 over the sorted `(blake2b256(module_bytes) ++ dep_object_ids)`
      construction matching `MovePackage::compute_digest_for_modules_and_deps`._
- [x] **M1.5 — Eliminate native syscalls along the compile path.**
      Audit the patched workspace for `std::fs`, `tokio`, `rocksdb`, `tonic`,
      `reqwest`, `mio`, native TLS, and threading. Replace with stubs or in-memory
      shims; extend [`scripts/build-config.json#stubs`](scripts/build-config.json) as needed.
      _Stubs registered for `rocksdb`, `tokio-rustls`, `fastcrypto-zkp`, `named-lock`;
      enforced by `scripts/check-wasm-imports.mjs` (T008/T008a) and `pnpm verify`
      (T037a). FR-013 build-time diagnostic implemented in T040._
- [ ] **M1.6 — Bring up the `test` feature (`full` bundle).**
      Wire `move-unit-test` into `test_internal` with an in-memory file system,
      capture pass/fail counts and combined output, and confirm no native deps
      leak in. _Partial: lite-bundle symbol scan (T009/T033), `test_capability_unavailable`
      diagnostic (T035), and US4 fixture + driver (T030/T032) are landed; T034
      (real `move-unit-test` runner integration in `test_internal`) is **deferred
      beyond M1** pending wasm-friendly stubs for `rayon` / `clap` / `colored`._

**Exit criteria:** `cargo build --target wasm32-unknown-unknown --features build`
and `... --features build,test` both succeed against the pinned upstream commit
in CI without manual intervention, and `compile_package` returns non-empty
modules for the `nautilus/hello-move` fixture.

---

## Milestone 2 — Reproducible Build Pipeline & Bundle Emission

[`scripts/build-wasm.mjs`](scripts/build-wasm.mjs#L80) currently runs `cargo
build` and copies the raw `.wasm` — it skips wasm-bindgen / wasm2es6js
post-processing, so [`src/wasm-loader.ts`](src/wasm-loader.ts#L20) cannot find
the `_bg.wasm` + shim `.js` pair it dynamically imports.

- [ ] **M2.1 — Vendor host tools.**
      Populate [`local-bin/bin/`](local-bin/bin/) with pinned `wasm-bindgen
0.2.95`, `wasm2es6js 0.2.95`, and `wasm-pack 0.13.0` binaries (or a
      reproducible `pnpm` postinstall fetch with checksum verification).
- [ ] **M2.2 — Run wasm-bindgen + wasm2es6js post-processing.**
      After cargo build, generate `dist/{lite,full}/sui_move_wasm_{lite,full}_bg.wasm`
      plus the JS shim and TypeScript declarations the loader expects.
- [ ] **M2.3 — Split `lite` and `full` payloads cleanly.**
      Confirm the `lite` build excludes all `test` feature symbols
      (use `wasm-objdump` or equivalent in CI to assert no `move_unit_test` symbols
      in `dist/lite`).
- [ ] **M2.4 — Enforce bundle-size budgets in CI, not just locally.**
      Hook [`scripts/check-bundle-size.mjs`](scripts/check-bundle-size.mjs) into the
      fidelity workflow with the budgets from
      [`scripts/build-config.json#bundles`](scripts/build-config.json) (`lite` ≤ 6 MB,
      `full` ≤ 13 MB).
- [ ] **M2.5 — Idempotent rebuild fast path.**
      Skip cargo and post-processing when the pinned commit, overlay hash, and
      feature set are unchanged (research decision 3, plan §"Performance Goals").
- [ ] **M2.6 — `tsup` integration.**
      Verify [`tsup.config.ts`](tsup.config.ts) injects `__SUI_WASM_BUNDLE__` per
      bundle and emits ESM + CJS entrypoints that resolve the WASM loader correctly
      in browser bundlers (Vite, webpack, Next.js) and in Node 20 ESM.

**Exit criteria:** `pnpm build` from a clean checkout produces working `dist/lite`
and `dist/full` bundles importable in both Node 20 and a Vite/Webpack browser
sandbox, with size budgets enforced in CI.

---

## Milestone 3 — Resolver Parity Hardening

The TypeScript resolver stack is implemented but parity coverage is currently
gated by Milestone 1 (no real bytecode to diff against the CLI oracle).

- [ ] **M3.1 — Capture CLI oracle dumps for every fixture.**
      Run pinned `sui` against each [`test/integration/fixtures/`](test/integration/fixtures/)
      package and commit `expected.1.68.0.json` files (modules, dep order, digest,
      `Move.lock`). Document the capture command in
      [`specs/001-sui-wasm-toolchain/quickstart.md`](specs/001-sui-wasm-toolchain/quickstart.md).
- [ ] **M3.2 — Add real Move sources to skeleton fixtures.**
      Several fixtures (e.g. `deepbook/deepbook-skeleton`, `apps/multi-dep-app`,
      `mvr/mvr-diamond`, `mvr/mvr-inline`) only ship `Move.toml` + `fixture.json`
      with no `sources/*.move`. Add minimal synthetic Move modules sufficient to
      exercise each parity dimension.
- [ ] **M3.3 — Diamond-conflict failure parity.**
      Confirm the resolver raises the same diagnostic shape the CLI emits when
      transitive deps disagree on an address.
- [ ] **M3.4 — Address-precedence + system-package filtering.**
      Add explicit fixtures for `[addresses]` overrides in nested deps and for
      Sui/Move framework packages being filtered out of compile inputs.
- [ ] **M3.5 — `Move.lock` V0 → V4 and V3 → V4 migration parity.**
      Provide before/after lock pairs in fixtures and assert byte-for-byte parity
      with `sui move manage-package` (or the equivalent migration the CLI runs).

**Exit criteria:** All non-quarantined fixtures pass full parity (modules, deps,
digest, lock text) against the cached CLI oracle on the pinned version.

---

## Milestone 4 — Move Registry (MVR) End-to-End

- [ ] **M4.1 — Default MVR endpoint per network.**
      Confirm [`src/mvrResolver.ts`](src/mvrResolver.ts) selects mainnet/testnet
      endpoints matching the upstream CLI defaults; allow `MVR_ENDPOINT` override.
- [ ] **M4.2 — Round-trip lock annotation.**
      When a `r.mvr` dep is resolved online, persist both the immutable git source
      and the registry identity in the V4 lock so rebuilds are offline-reproducible.
- [ ] **M4.3 — Offline-only MVR fixture parity.**
      Build [`test/integration/fixtures/mvr/`](test/integration/fixtures/mvr/) with
      `MVR_ENDPOINT` unset and `GITHUB_TOKEN` unset; assert success and identical
      output to an online run.
- [ ] **M4.4 — Explicit unavailability errors.**
      When a registry name is unknown and no lock entry exists, surface a
      CLI-shaped error rather than a network/timeout exception.

**Exit criteria:** MVR fixtures pass parity in both online and offline modes; lock
files round-trip without drift.

---

## Milestone 5 — CI, Release Gate, and Versioning Workflow

- [ ] **M5.1 — Fidelity workflow runs the real build.**
      Update [`.github/workflows/fidelity.yml`](.github/workflows/fidelity.yml) to
      fetch the vendored Sui checkout (cached by SHA), run `pnpm build`, capture
      CLI oracles when missing, run the parity harness, and upload diffs on
      failure.
- [ ] **M5.2 — Deploy gate hard-blocks on missing fidelity.**
      Verify [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) refuses
      to publish unless the fidelity workflow succeeded on the **exact release
      commit** (not just `main`).
- [ ] **M5.3 — Pinned-version bump runbook.**
      Document the end-to-end procedure for advancing
      [`sui-version.json`](sui-version.json) (vendor refresh, override audit, stub
      audit, oracle re-capture, release notes under `docs/vX.Y.Z.md`, prompt
      archival under [`docs/prompt.md`](docs/prompt.md)).
- [ ] **M5.4 — Automated release tagging.**
      Ensure published releases are tagged automatically from CI (constitution
      gate: no manual tagging) and that tags are protected.
- [ ] **M5.5 — Supply-chain hardening.**
      Pin GitHub Actions by SHA, enable Dependabot (per Ensono default
      instructions), and add SBOM + provenance attestation for published bundles.

**Exit criteria:** A clean tag push triggers a verified, attested release with no
manual steps; an intentionally broken parity PR cannot merge or publish.

---

## Milestone 6 — Browser & Node Consumer Ergonomics

- [ ] **M6.1 — Bundler smoke tests.**
      Add minimal example apps (Vite, webpack, Next.js, Node ESM, Node CJS) under
      a new `examples/` directory; build them in CI to catch loader regressions.
- [ ] **M6.2 — `locateWasm` documentation + recipes.**
      Document how to override WASM URL resolution for Cloudflare Workers,
      service workers, and bundlers that hash asset filenames.
- [ ] **M6.3 — Streaming instantiation.**
      Use `WebAssembly.instantiateStreaming` where available; fall back to
      `instantiate` for Node and non-streaming hosts.
- [ ] **M6.4 — Memory + perf budgets.**
      Establish baseline cold-start and warm-compile timings for the canonical
      fixtures; add regression assertions in CI.
- [ ] **M6.5 — Threading policy.**
      Decide on (and document) wasm32 single-threaded vs `wasm32-unknown-unknown`
  - atomics; ensure no upstream crate requires threads on the compile path.

**Exit criteria:** A consumer can `pnpm add sui-wasm-toolchain` and compile a Move
package in a browser tab and in Node 20 within documented size + time budgets.

---

## Milestone 7 — Documentation & Long-Term Maintenance

- [ ] **M7.1 — Public API reference site.**
      Generate from TSDoc + the contract in
      [`specs/001-sui-wasm-toolchain/contracts/public-api.md`](specs/001-sui-wasm-toolchain/contracts/public-api.md).
- [ ] **M7.2 — Architecture deep-dive (AsciiDoc under `/docs`).**
      Per Ensono default instructions: architecture, deployment, API, security
      sections; ADRs for the JS/WASM split, MVR offline policy, and stub strategy.
- [ ] **M7.3 — Security review.**
      OWASP Top 10 pass focused on the network resolver path
      ([`src/fetcher.ts`](src/fetcher.ts), [`src/packageFetcher.ts`](src/packageFetcher.ts),
      [`src/mvrResolver.ts`](src/mvrResolver.ts)); validate input sanitization and
      SSRF guards on user-supplied registry endpoints.
- [ ] **M7.4 — Quarantine ledger.**
      Keep [`docs/v1.68.0.md`](docs/v1.68.0.md#L28) "Known Quarantines" section
      current; require any new quarantine to land with an inline blocker reason
      per spec FR-017.

---

## Cross-Cutting Risks

- **Upstream churn.** Each pinned-version bump may pull new native-only crates
  into the workspace graph; M1.5 audit must be repeated. Centralize stub
  registry in [`scripts/build-config.json`](scripts/build-config.json).
- **Digest / lock-text drift.** Treat the CLI's `Move.lock` as the byte oracle;
  diff serialized inputs before changing resolver behavior.
- **MVR semantics drift.** Persist both git-immutable source and registry
  identity in lock entries; cover online + lock-only modes per fixture family.
- **Tooling drift (`pnpm` vs `npm`).** Constitution requires `pnpm` authority;
  `npm`-style script names remain only as invocation conveniences.

---

## Definition of Production-Ready

The toolchain is production-ready when **all** of the following hold for the
pinned Sui release in [`sui-version.json`](sui-version.json):

1. `pnpm install && pnpm build && pnpm verify` succeeds from a clean checkout
   with no manual prep beyond cloning this repo.
2. Every non-quarantined fixture in [`test/integration/fixtures/`](test/integration/fixtures/)
   produces byte-identical modules, dependency order, digest, and `Move.lock`
   text vs the pinned CLI oracle.
3. `dist/lite` ≤ 6 MB, `dist/full` ≤ 13 MB, both load in browser and Node 20.
4. Fidelity workflow is green on the release commit; deploy workflow refuses
   to publish without it.
5. A new pinned Sui version can be cut by editing
   [`sui-version.json`](sui-version.json) and following the documented runbook
   (M5.3) — no other source files require manual edits.
