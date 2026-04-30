# Hollow Crate Stubs

Each subdirectory here is a minimal `Cargo` crate that exposes the same crate
name as a native-only upstream dependency, with an empty (or panicking) public
surface. The build pipeline (`scripts/build-wasm.mjs`) overlays these stubs into
the patched workspace so that `cargo build --target wasm32-unknown-unknown` does
not pull in unsupported native crates.

When adding a new stub:

1. Add an entry under `stubs` in `scripts/build-config.json`.
2. Document the upstream crate name and the reason for stubbing.
3. Provide minimal `Cargo.toml` and `lib.rs` files so the crate compiles.
4. Do NOT silently weaken consumer features; if a stub would change behavior, add a
   test fixture that exercises the dependent code path and document the gap.
