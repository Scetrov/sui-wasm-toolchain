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

#[cfg(feature = "build")]
mod in_memory_fs;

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
#[allow(dead_code)]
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

#[cfg(feature = "build")]
fn compile_internal(input: &CompileInput) -> Result<CompileOutput, String> {
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD as B64;
    use move_compiler::Compiler;
    use move_compiler::shared::NumericalAddress;
    use move_symbol_pool::Symbol;
    use sha2::{Digest, Sha256};
    use std::collections::BTreeMap;

    // 1. Validate every named dependency is resolved.
    let dep_index: BTreeMap<&str, &DependencyInput> = input
        .dependencies
        .iter()
        .map(|d| (d.package_name.as_str(), d))
        .collect();
    for dep in &input.dependencies {
        for needed in &dep.dependency_names {
            if !dep_index.contains_key(needed.as_str()) {
                return Err(format!(
                    "missing_dependency: package `{}` requires `{}` which is not in the resolved dependency set",
                    dep.package_name, needed,
                ));
            }
        }
    }

    // 2. Build named-address map + detect address conflicts.
    let mut named_address_map: BTreeMap<Symbol, NumericalAddress> = BTreeMap::new();
    // 2a. Pull root-package addresses from its Move.toml `[addresses]` table.
    if let Some(toml_text) = input
        .files
        .get("Move.toml")
        .or_else(|| input.files.get("/Move.toml"))
    {
        if let Ok(value) = toml_text.parse::<toml::Value>() {
            if let Some(addrs) = value.get("addresses").and_then(|v| v.as_table()) {
                for (name, val) in addrs {
                    let addr_str = match val.as_str() {
                        Some(s) => s,
                        None => continue,
                    };
                    let parsed = NumericalAddress::parse_str(addr_str).map_err(|e| {
                        format!(
                            "address_conflict: root package named address `{}` is not a valid numeric address (`{}`): {}",
                            name, addr_str, e,
                        )
                    })?;
                    named_address_map.insert(name.as_str().into(), parsed);
                }
            }
        }
    }
    // 2b. Merge per-dependency address maps; flag conflicts.
    for dep in &input.dependencies {
        for (name, addr_str) in &dep.address_mapping {
            let parsed = NumericalAddress::parse_str(addr_str).map_err(|e| {
                format!(
                    "address_conflict: dependency `{}` named address `{}` is not a valid numeric address (`{}`): {}",
                    dep.package_name, name, addr_str, e,
                )
            })?;
            let key: Symbol = name.as_str().into();
            if let Some(existing) = named_address_map.get(&key) {
                if existing != &parsed {
                    return Err(format!(
                        "address_conflict: named address `{}` resolved to two different values across dependencies",
                        name,
                    ));
                }
            } else {
                named_address_map.insert(key, parsed);
            }
        }
    }

    // 3. Materialize an in-memory VFS for the root + every dependency.
    let vfs_root = in_memory_fs::build_memory_vfs(&input.files)?;
    for dep in &input.dependencies {
        let prefix = format!("/deps/{}", dep.package_name);
        in_memory_fs::mount_files(&vfs_root, &prefix, &dep.files)?;
    }

    // 4. Discover target + dependency `.move` source paths.
    fn move_sources_under(
        files: &BTreeMap<String, String>,
        prefix: &str,
    ) -> Vec<Symbol> {
        files
            .keys()
            .filter(|k| k.ends_with(".move"))
            .map(|k| {
                let normalized = k.trim_start_matches('/');
                let joined = if prefix.is_empty() {
                    format!("/{normalized}")
                } else {
                    format!("{prefix}/{normalized}")
                };
                Symbol::from(joined.as_str())
            })
            .collect()
    }

    let targets: Vec<Symbol> = move_sources_under(&input.files, "");
    let mut deps: Vec<Symbol> = Vec::new();
    for dep in &input.dependencies {
        let prefix = format!("/deps/{}", dep.package_name);
        deps.extend(move_sources_under(&dep.files, &prefix));
    }

    if targets.is_empty() {
        return Err(
            "compile_error: root package contains no .move source files".to_string(),
        );
    }

    // 5. Drive the upstream compiler.
    let compiler = Compiler::from_files(
        Some(vfs_root),
        targets,
        deps,
        named_address_map.clone(),
    );

    let (files, units_res) = compiler
        .build()
        .map_err(|e| format!("compile_error: upstream compiler aborted: {e}"))?;

    let units = match units_res {
        Ok((units, _warnings)) => units,
        Err(diags) => {
            let buf = move_compiler::diagnostics::report_diagnostics_to_buffer(
                &files, diags, /* ansi_color */ false,
            );
            return Err(format!(
                "compile_error: {}",
                String::from_utf8_lossy(&buf),
            ));
        }
    };

    // 6. Serialize + base64-encode each emitted module.
    let mut modules: Vec<String> = Vec::with_capacity(units.len());
    for unit in &units {
        let bytes = unit.named_module.serialize();
        modules.push(B64.encode(&bytes));
    }

    // 7. Dependency identifiers in compiler order. The patched upstream
    //    digest API will be wired in T019 (US2). For now expose
    //    resolver-supplied published_at values which the parity oracle
    //    already cross-checks.
    let dependencies: Vec<String> = input
        .dependencies
        .iter()
        .map(|d| d.published_at.clone())
        .collect();

    // 8. Package digest — parity with upstream `move-package` (T019 / US2,
    //    research.md Decision 7).
    //
    //    The upstream algorithm is defined in
    //    `external-crates/move/crates/move-package/src/resolution/digest.rs`:
    //
    //      digest_str(bytes)         = format!("{:X}", Sha256::digest(bytes))
    //      hashed_files_digest(hexes)= sort_lex(hexes); SHA256(concat(hex bytes));
    //                                  format!("{:X}", finalize)
    //      compute_digest(paths)     = hashed_files_digest(filter+digest_str over
    //                                  every file under `sources/` + `scripts/`
    //                                  (+ `examples/` + `tests/` in dev_mode)
    //                                  whose extension is `.move`, plus the
    //                                  `Move.toml` manifest)
    //
    //    Re-implemented here against the in-memory file map because the
    //    upstream `compute_digest` walks the OS filesystem (`std::fs::read` /
    //    `walkdir`), which is forbidden in the WASM target by Constitution III.
    //    The hash bytes themselves are produced by the same SHA-256 routine
    //    upstream uses, so the byte-output is identical for identical inputs.
    //    The contract (contracts/wasm-compile-internal.md §Output) requires
    //    lowercase hex; upstream emits uppercase, so we lowercase the final
    //    string at the boundary.
    //
    //    `dev_mode` is not surfaced through `CompileOptions` yet; the CLI
    //    `sui move build` default is `dev_mode = false` and that is what the
    //    M1 parity oracle captures. Wire `dev_mode` here once a CompileOptions
    //    field is added (out of scope for T019).
    fn upstream_digest_str(bytes: &[u8]) -> String {
        format!("{:X}", Sha256::digest(bytes))
    }
    fn upstream_hashed_files_digest(mut hashed_files: Vec<String>) -> String {
        hashed_files.sort();
        let mut hasher = Sha256::new();
        for h in &hashed_files {
            hasher.update(h.as_bytes());
        }
        format!("{:X}", hasher.finalize())
    }
    fn is_digest_input(path: &str) -> bool {
        let p = path.trim_start_matches('/');
        if p == "Move.toml" {
            return true;
        }
        let in_dir = p.starts_with("sources/")
            || p.starts_with("scripts/");
        in_dir && p.ends_with(".move")
    }
    let mut file_hashes: Vec<String> = Vec::new();
    for (path_key, contents) in &input.files {
        if is_digest_input(path_key) {
            file_hashes.push(upstream_digest_str(contents.as_bytes()));
        }
    }
    let digest = upstream_hashed_files_digest(file_hashes).to_lowercase();

    // Suppress unused-warnings on CompileOptions; honored upstream once wired.
    let _ = (
        &input.options.environment,
        input.options.strip_metadata,
        input.options.suppress_warnings,
        input.options.ansi_color,
        input.options.lint,
    );

    Ok(CompileOutput {
        modules,
        dependencies,
        digest,
        warnings: None,
    })
}

#[cfg(not(feature = "build"))]
fn compile_internal(_input: &CompileInput) -> Result<CompileOutput, String> {
    Err(
        "compile_package: this build of sui-move-wasm was produced without the `build` feature; rebuild with --features build."
            .to_string(),
    )
}

#[cfg(feature = "build")]
fn render_diags(_diags: &move_compiler::diagnostics::Diagnostics) -> String {
    String::new()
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
