# WASM Entry Point Contract: `compile_internal` / `test_internal` (M1)

**Owner**: [sui-move-wasm/src/lib.rs](../../../sui-move-wasm/src/lib.rs)
**Boundary**: TypeScript ↔ Rust/WASM. JS-side caller is
[src/compiler-pipeline.ts](../../../src/compiler-pipeline.ts).

## `compile_package(input: JsValue) -> JsValue`

### Behavior

Consume a fully-resolved `CompileInput`, call the patched upstream `move-package::BuildConfig` +
`move-compiler` pipeline, return a `CompileOutput` containing base64-encoded modules in compiler
dependency order, hex dependency identifiers in the same order, and the 32-byte package digest.

### Invariants

- **No native syscalls.** No `std::fs`, `tokio`, `mio`, `tonic`, `reqwest`, `rocksdb`,
  `tokio-rustls`, native TLS, or threading primitives may appear in the produced `.wasm`'s import
  section. Stub registry replaces or prunes any disallowed transitive dep (FR-007).
- **Deterministic.** Repeated and concurrent invocations on the same WASM instance for identical
  inputs MUST return byte-identical output (FR-014, SC-007).
- **Resolver-supplied identity is authoritative.** `addressMapping`, `originalId`, `publishedAt`,
  and `manifestDigest` are honored exactly as the upstream CLI's `BuildConfig` resolver path does
  (FR-005). `manifestDigest` mismatch surfaces a structured diagnostic rather than being silently
  accepted (FR-015).
- **Digest parity.** `digest` MUST be byte-identical to the upstream `move-package` digest for
  the same input (FR-006). The implementation calls upstream's digest function directly; no
  re-implementation (Decision 7).

### Input contract (`CompileInput`)

See [data-model.md §`CompileInput`](../data-model.md). Required fields validated at the boundary:

- `files` non-empty; MUST contain a `Move.toml` entry.
- `dependencies` may be empty (root-only package) or contain entries in compiler order; the WASM
  side does not re-sort.
- `options.environment` MUST be a non-empty string the patched upstream recognizes (e.g.,
  `mainnet`, `testnet`, `devnet`, `localnet`); validation errors surface as diagnostics.

### Output contract (`CompileOutput`)

See [data-model.md §`CompileOutput`](../data-model.md).

- `modules`: at least one entry for any package containing source modules. Empty package +
  manifest-only is permissible.
- `dependencies`: same length and order as the compiler's internal dependency vector after
  resolution.
- `digest`: 64-character lowercase hex string (32 bytes).
- `warnings`: omitted (`None`) when no warnings; populated with combined text otherwise.

### Diagnostic categories (FR-015)

Returned as `Err(JsValue)` from `compile_package`; structured as
`<category>: <human-readable detail>`:

| Category                   | Trigger                                                                           |
| -------------------------- | --------------------------------------------------------------------------------- |
| `missing_dependency`       | A name referenced by `dependencyNames` is absent from `dependencies`.             |
| `address_conflict`         | Two dependencies map the same named address to different numeric values.          |
| `manifest_digest_mismatch` | Resolver-supplied `manifestDigest` does not equal the compiler's computed digest. |
| `parse_error`              | Move source fails to parse; detail includes file + line + upstream message.       |
| `compile_error`            | Compiler rejects after parsing; detail includes upstream diagnostic text.         |

Categories MUST align with upstream CLI classification so the parity harness can compare
`status` + `category` against the oracle.

#### Examples

- **`address_conflict`** — Two dependencies both declare `addr1 = "0x123"` and `addr1 = "0x456"`
  in their respective `[addresses]` tables; `compile_internal` rejects with
  `address_conflict: named address \`addr1\` resolved to two different values across dependencies`.
Per-call `options.addressOverrides` is also validated and surfaces this category if the
  override value fails to parse as a numeric address.
- **`manifest_digest_mismatch`** — A dependency's resolver-supplied `manifestDigest` does not
  match the digest computed at the WASM boundary from `(packageName, dependencyNames,
addressMapping, originalId, publishedAt)`. M1 keeps the JS-side computation
  ([src/compilationDependencies.ts](../../../src/compilationDependencies.ts)) and the WASM-side
  computation in lock-step (sha3-256 over the same canonical field stream); upstream
  `move-package` digest parity is tracked beyond M1. Implicit framework deps (`MoveStdlib`,
  `Sui`) carry an empty `manifestDigest` and are skipped.
- **Address binding (`addressMapping` precedence)** — `compile_internal` builds the
  named-address map in this order: (1) root package's `[addresses]` table, (2) per-dependency
  `addressMapping` entries (with conflict detection on disagreement), (3) per-call
  `options.addressOverrides` applied last, mirroring the CLI's `--with-address-overrides` flag.
  Changing any address in this stack changes module bytes + digest just as the CLI does for the
  same input deltas (US3, FR-005).
- **Publication identity (`publishedAt` vs `originalId`)** — Each dependency's `publishedAt`
  is what `compile_internal` emits in the dependency identifier list AND folds into the
  package digest (`compute_digest_for_modules_and_deps`). When `publishedAt != originalId` (the
  upgrade case), the digest and dependency list shift relative to the same input with
  `publishedAt == originalId`; the byte-for-byte module output may or may not change depending on
  whether the dependency is referenced by the root sources, matching CLI behavior.

## `test_package(input: JsValue) -> JsValue` (`full` bundle only)

### Behavior

Consume the same `CompileInput` and run Move unit tests via `move-unit-test` against an in-memory
filesystem. Return a `TestOutput` with pass/fail counts and combined runner output.

### Invariants

- **`full` bundle only.** Symbol must be absent from the `lite` bundle (`#[cfg(feature = "test")]`
  is the existing gate; this contract requires the build pipeline's symbol scan to confirm).
- **No native syscalls** (same constraint as `compile_package`).
- **Deterministic** for the same inputs across runs.

### Output contract

See [data-model.md §`TestOutput`](../data-model.md).

- `pass + fail` MUST equal the number of `#[test]` functions discovered in the package + its
  in-scope test-only dependencies.
- `output` text MUST be the upstream `move-unit-test` runner's combined stdout verbatim (i.e.,
  the same byte stream the patched `move-unit-test` writer emits when invoked by the upstream
  `sui move test` command for the same inputs). No reformatting, truncation, ANSI re-coloring,
  or summary substitution. Parity tests MAY compare `output` byte-for-byte against the captured
  CLI oracle; the M1 minimum required assertion is substring containment of each test's fully
  qualified name plus its outcome token (`[ PASS ]` / `[ FAIL ]`).

### Diagnostic categories

Same categories as `compile_package` (compilation runs first), plus:

| Category                      | Trigger                                                       |
| ----------------------------- | ------------------------------------------------------------- |
| `test_runtime_error`          | Move unit test panicked or returned an unexpected abort code. |
| `test_capability_unavailable` | Caller invoked a test entry point in the `lite` bundle.       |

## `parse_move_toml(text: &str) -> JsValue`

Unchanged by M1. Filesystem-free Move.toml inspection helper for resolver-side validation.

## Performance contract (M1 budgets)

Measured on Node 20 against the `nautilus/hello-move` fixture:

| Metric                                                                    | Budget   | Source |
| ------------------------------------------------------------------------- | -------- | ------ |
| Cold-start (`compile_package` first call after `WebAssembly.instantiate`) | ≤ 2 s    | SC-009 |
| Warm compile (`compile_package` subsequent calls, same instance)          | ≤ 1 s    | SC-009 |
| Peak WASM linear memory                                                   | ≤ 256 MB | SC-009 |

CI captures these on every fidelity workflow run and fails when any budget is exceeded.

## Concurrency contract

`compile_package` MUST be safe to invoke concurrently from multiple JS callers against the same
WASM instance for identical or non-overlapping inputs. There is no shared mutable state across
calls. The implementation must not introduce thread-local state that leaks between invocations
(FR-014).
