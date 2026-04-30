# Data Model: Sui WASM Toolchain

## Entity: Pinned Release

- **Purpose**: Defines the upstream Sui release that all compilation, fixtures, docs, and CI gates must target.
- **Fields**:
  - `version`: human-readable Sui release string, initially `1.68.0`
  - `commit`: full 40-character upstream Git SHA used for source checkout and CLI parity
  - `tag`: framework freeze identifier used for `mainnet` pinning semantics
- **Validation**:
  - `commit` must be 40 lowercase hexadecimal characters
  - every release reference outside this entity must be derived from this file, not duplicated
- **Relationships**:
  - one Pinned Release governs many Verification Runs
  - one Pinned Release governs many Parity Fixtures

## Entity: Build Request

- **Purpose**: Represents one compile or test invocation from browser or Node.js.
- **Fields**:
  - `files`: map of relative package paths to contents, including `Move.toml`, source files, and optional `Move.lock`
  - `dependencies`: ordered list of resolved package groups prepared by TypeScript
  - `options`: test mode, lint flag, ANSI color, warning suppression, selected network, metadata stripping
  - `runtime`: browser or Node.js
- **Validation**:
  - `Move.toml` must exist
  - package file paths must be normalized and deterministic
  - dependency order must already match compiler input expectations
- **State transitions**:
  - `received` -> `resolved` -> `compiled` -> `verified` or `failed`

## Entity: Package Source Descriptor

- **Purpose**: Identifies where a dependency package came from before compilation.
- **Variants**:
  - `git`: repository URL, subdirectory, immutable revision SHA
  - `mvr`: registry identity plus resolved git descriptor and published package address
  - `local`: relative path source declared by manifest or lock
  - `address`: direct on-chain package address source
- **Validation**:
  - mutable git refs must be rewritten to immutable 40-character SHAs before lock persistence
  - MVR descriptors must carry both registry identity and resolved source identity

## Entity: Resolved Package

- **Purpose**: Normalized dependency node used to build compilation groups and lockfile entries.
- **Fields**:
  - `packageName`
  - `source`
  - `addressMapping`: named addresses after precedence resolution
  - `originalId`: original published identifier used for compilation context
  - `publishedAt`: latest published package identifier
  - `manifestDigest`: serialized repin-trigger digest
  - `dependencyNames`: ordered direct dependencies
- **Validation**:
  - same package name cannot resolve to multiple immutable revisions in one graph
  - system packages `0x3` and `0xb` are excluded from emitted dependency output
  - `manifestDigest` must match CLI-compatible serialization rules
- **Relationships**:
  - many Resolved Packages form one dependency graph
  - one Resolved Package may originate from one Move Registry Resolution

## Entity: Move Registry Resolution

- **Purpose**: Captures conversion from `@scope/name(@version)?` syntax to immutable compilation inputs.
- **Fields**:
  - `scope`
  - `name`
  - `versionSpec`: optional tag, release label, or object ID
  - `network`: selected chain context
  - `endpoint`: resolved registry endpoint
  - `git`: source repository URL
  - `subdir`: package path inside repository
  - `rev`: immutable commit SHA
  - `publishedAt`: latest published package address from registry
  - `annotation`: canonical lockfile `mvr` string
- **Validation**:
  - canonical annotation must round-trip from manifest to lock entry and back
  - offline mode may reuse prior pinned lock data but may not invent missing registry data
- **State transitions**:
  - `declared` -> `resolved-online` -> `pinned-in-lock` -> `reused-offline`

## Entity: Lockfile Entry

- **Purpose**: Represents one authoritative pinned dependency record in `Move.lock` V4.
- **Fields**:
  - `environment`
  - `packageName`
  - `source`
  - `mvr`: optional registry annotation
  - `manifestDigest`
  - `originalPublishedId`
  - `latestPublishedId`
  - `addressMappings`
- **Validation**:
  - must preserve CLI ordering and field serialization
  - V0/V3 migration must retain lineage in migrated V4 output and optional `Published.toml`
- **Relationships**:
  - many Lockfile Entries belong to one Build Request
  - one Lockfile Entry may refer back to one Move Registry Resolution

## Entity: Parity Fixture

- **Purpose**: Stores a representative package and expected comparison mode for verification.
- **Fields**:
  - `name`
  - `path`
  - `environment`
  - `cliDumpCache`
  - `skipCliParity`: optional documented blocker reason
  - `fixtureClass`: `nautilus`, `deepbook`, `apps`, or `mvr`
- **Validation**:
  - MVR fixture set must include inline refs, explicit version pin, offline lock reuse, and shared transitive dependency behavior
  - quarantined fixtures must still complete WASM smoke build and include blocker text

## Entity: Verification Run

- **Purpose**: Captures evidence that one repository commit satisfies release quality gates.
- **Fields**:
  - `commitSha`
  - `pinnedRelease`
  - `bundleMode`: `lite` or `full`
  - `cliBinaryPath`
  - `repoOverridePath`
  - `githubTokenPresent`
  - `mvrEndpointOverride`
  - `comparisonResults`: modules, dependencies, digest, lockfile, bundle size, docs checks
  - `workflowConclusion`
- **Validation**:
  - deploy gate only passes when fidelity workflow conclusion is `success` for the exact commit
  - artifact upload occurs when any parity comparison fails

## Relationship Summary

- One Pinned Release controls many Verification Runs and many Parity Fixtures.
- One Build Request compiles against many Resolved Packages and may emit many Lockfile Entries.
- One Move Registry Resolution may feed one Resolved Package and one Lockfile Entry.
- One Verification Run evaluates many Parity Fixtures against one Pinned Release.
