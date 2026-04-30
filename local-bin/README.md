# local-bin

Canonical location for vendored host tools used by the deterministic WASM build
pipeline (constitution: vendored toolchain binaries in `local-bin/` are the canonical
host tools for WASM post-processing; registry-packaged substitutes are forbidden).

Expected contents (populated by maintainers, not checked in by default):

- `bin/wasm-bindgen` — pinned wasm-bindgen CLI
- `bin/wasm2es6js` — pinned wasm2es6js helper
- `bin/wasm-pack` — pinned wasm-pack driver

The build script (`scripts/build-wasm.mjs`) prepends `local-bin/bin` to `PATH` before
invoking any WASM post-processing step. Versions are governed by
[`sui-version.json`](../sui-version.json) and [`scripts/build-config.json`](../scripts/build-config.json).
