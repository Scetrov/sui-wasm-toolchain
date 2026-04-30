# Per-version source overrides applied by `scripts/build-wasm.mjs` after the

# upstream Sui workspace is overlaid. Files placed here mirror the upstream

# directory structure; the build script copies them into the patched checkout

# before invoking `cargo build --target wasm32-unknown-unknown`.

#

# Add narrow, surgical patches only. Each override MUST cite the upstream file

# being replaced and the reason (typically: removing a native-only dependency

# without weakening consumer features).
