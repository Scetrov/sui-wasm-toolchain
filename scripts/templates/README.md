# Workspace patch templates injected into the upstream Sui Cargo workspace

# during build-wasm.mjs stage 4. Each `*.toml.tmpl` file is rendered with the

# pinned commit and stub paths from scripts/build-config.json.

#

# Templates exist so the patched workspace stays auditable and reproducible

# without committing a vendored copy of the upstream Cargo manifest.
