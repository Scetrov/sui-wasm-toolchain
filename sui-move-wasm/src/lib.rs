//! Sui WASM compiler crate — narrow JS/WASM entry points.
//!
//! Constitution III: this crate consumes only pre-resolved in-memory inputs and
//! must not introduce native-only filesystem, thread, socket, or syscall
//! dependencies. All resolution, fetching, lockfile work, and MVR handling lives
//! on the TypeScript side.

#![deny(unsafe_op_in_unsafe_fn)]

use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

mod manifest;

#[derive(Deserialize)]
struct CompileInput {
    files: std::collections::BTreeMap<String, String>,
    dependencies: Vec<DependencyInput>,
    options: CompileOptions,
}

#[derive(Deserialize)]
struct DependencyInput {
    #[serde(rename = "packageName")]
    package_name: String,
    #[serde(rename = "addressMapping")]
    address_mapping: std::collections::BTreeMap<String, String>,
    #[serde(rename = "originalId")]
    original_id: String,
    #[serde(rename = "publishedAt")]
    published_at: String,
    #[serde(rename = "manifestDigest")]
    manifest_digest: String,
    #[serde(rename = "dependencyNames")]
    dependency_names: Vec<String>,
    files: std::collections::BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct CompileOptions {
    environment: String,
    #[serde(rename = "stripMetadata")]
    strip_metadata: bool,
    #[serde(rename = "suppressWarnings")]
    suppress_warnings: bool,
    #[serde(rename = "ansiColor")]
    ansi_color: bool,
    lint: bool,
}

#[derive(Serialize)]
struct CompileOutput {
    modules: Vec<String>,
    dependencies: Vec<String>,
    digest: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    warnings: Option<String>,
}

#[derive(Serialize)]
struct TestOutput {
    pass: u32,
    fail: u32,
    output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    warnings: Option<String>,
}

/// Initialize panic hook (called automatically when the JS shim runs).
#[wasm_bindgen(start)]
pub fn __wasm_start() {
    #[cfg(feature = "panic-hook")]
    console_error_panic_hook::set_once();
}

/// Compile one Move package. Returns base64-encoded modules in compiler order.
#[wasm_bindgen]
pub fn compile_package(input: JsValue) -> Result<JsValue, JsValue> {
    let parsed: CompileInput =
        serde_wasm_bindgen::from_value(input).map_err(to_js_err)?;
    let out = compile_internal(&parsed).map_err(to_js_err)?;
    serde_wasm_bindgen::to_value(&out).map_err(to_js_err)
}

/// Run Move unit tests. Available only when the crate is built with the `test`
/// feature (the `full` bundle).
#[wasm_bindgen]
#[cfg(feature = "test")]
pub fn test_package(input: JsValue) -> Result<JsValue, JsValue> {
    let parsed: CompileInput =
        serde_wasm_bindgen::from_value(input).map_err(to_js_err)?;
    let out = test_internal(&parsed).map_err(to_js_err)?;
    serde_wasm_bindgen::to_value(&out).map_err(to_js_err)
}

/// Filesystem-free Move.toml inspection helper for resolver-side validation.
#[wasm_bindgen]
pub fn parse_move_toml(text: &str) -> Result<JsValue, JsValue> {
    let parsed = manifest::parse(text).map_err(to_js_err)?;
    serde_wasm_bindgen::to_value(&parsed).map_err(to_js_err)
}

fn compile_internal(input: &CompileInput) -> Result<CompileOutput, String> {
    // The real implementation hands `input` to the patched upstream
    // move-package + move-compiler crates and collects the compiled modules.
    // The overlay wiring is performed by scripts/build-wasm.mjs; this function
    // depends on that overlay being present at build time.
    //
    // Until the overlay is materialized in a given checkout, we surface a clear
    // diagnostic so consumers do not silently get empty output.
    let _ = (&input.files, &input.dependencies, &input.options);
    Err(
        "compile_package: WASM compile entry point requires the patched upstream Sui workspace overlay produced by scripts/build-wasm.mjs.".to_string(),
    )
}

#[cfg(feature = "test")]
fn test_internal(input: &CompileInput) -> Result<TestOutput, String> {
    let _ = input;
    Err(
        "test_package: WASM test entry point requires the patched upstream Sui workspace overlay produced by scripts/build-wasm.mjs.".to_string(),
    )
}

fn to_js_err<E: std::fmt::Display>(e: E) -> JsValue {
    JsValue::from_str(&e.to_string())
}
