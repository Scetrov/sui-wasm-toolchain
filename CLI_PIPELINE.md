# CLI Parity Pipeline Mapping

This document maps Sui CLI commands and their internal pipeline stages to the equivalent
public API surface in this library. Parity is enforced by the integration harness in
[`test/integration/fidelity_test.mjs`](./test/integration/fidelity_test.mjs) against the
pinned release in [`sui-version.json`](./sui-version.json).

## Build Path

| Sui CLI                                    | Library                         | Notes                                                                                            |
| ------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `sui move build`                           | `buildMovePackage(...)`         | Modules, dependency order, digest, and `Move.lock` text are compared verbatim against CLI output |
| `sui move build --skip-fetch-latest`       | `buildMovePackage(...)`         | Default behavior when an authoritative `Move.lock` is supplied                                   |
| `sui move build --dump-bytecode-as-base64` | `buildMovePackage(...).modules` | Library output is already base64-ordered to match CLI dump format                                |

## Test Path

| Sui CLI                  | Library                       | Notes                                    |
| ------------------------ | ----------------------------- | ---------------------------------------- |
| `sui move test`          | `testMovePackage(...)`        | Available only in the `full` bundle      |
| `sui move test <filter>` | `testMovePackage({ filter })` | Filter passes through to the WASM runner |

## Resolver / Lockfile Path

| Sui CLI behavior                                | Library equivalent                                   |
| ----------------------------------------------- | ---------------------------------------------------- |
| Lock-first hydration of `Move.lock` V3/V4       | `dependencyGraph` hydrates from supplied lock        |
| Manifest crawling fallback                      | `resolver` + `packageFetcher` perform GitHub fetches |
| MVR `r.mvr = "@scope/name(@version)?"` parsing  | `mvrResolver` + `tomlParser`                         |
| V0/V3 → V4 migration                            | `lockfileMigration` + `lockfileGenerator`            |
| Address precedence and named-address resolution | `resolvedGraph` + `compilationDependencies`          |
| System package filtering (`0x3`, `0xb`)         | Built into `resolvedGraph`                           |

## Environment Variables (Verification Only)

These are consumed exclusively by the parity harness and CI workflows; the product
path never reads them.

| Variable            | Purpose                                                    |
| ------------------- | ---------------------------------------------------------- |
| `SUI_CLI`           | Absolute path to pinned Sui CLI binary used as oracle      |
| `SUI_REPO_OVERRIDE` | Absolute path to mirrored upstream Sui source for parity   |
| `GITHUB_TOKEN`      | Optional, raises GitHub fetch rate limits                  |
| `MVR_ENDPOINT`      | Optional, overrides registry endpoint for online MVR tests |

## Deliberate Non-Parity

- Library does not invoke the Sui CLI binary; the CLI is an external oracle only.
- Library does not write to disk in the product path; lock outputs are returned as
  strings and the consumer is responsible for persistence.
- Library has no publisher, LSP, or scaffolding generator; parity is scoped to build,
  test, resolve, and lockfile output.
