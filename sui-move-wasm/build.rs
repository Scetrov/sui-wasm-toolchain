// build.rs — emit cargo:rerun-if-changed hints so the WASM artifact is rebuilt
// only when source or vendored crates change. Heavy lifting (workspace overlay,
// patching, vendored tool invocation) lives in `scripts/build-wasm.mjs`.

fn main() {
    println!("cargo:rerun-if-changed=src/");
    println!("cargo:rerun-if-changed=overrides/");
    println!("cargo:rerun-if-changed=Cargo.toml");
    println!("cargo:rerun-if-changed=../sui-version.json");
}
