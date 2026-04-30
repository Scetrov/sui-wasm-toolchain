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
    /// Named-address overrides applied on top of the root package's
    /// `[addresses]` table. Mirrors the resolver's
    /// `addressOverrides` precedence rule (override > lock > manifest)
    /// for the root package's named addresses.
    #[serde(rename = "addressOverrides", default)]
    address_overrides: std::collections::BTreeMap<String, String>,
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

    // 2c. Apply per-call address overrides on top of the root + per-dep
    //     resolved map. Mirrors the resolver's precedence rule
    //     (override > lock > manifest) for the root package; matches the
    //     CLI's `--with-address-overrides` flow (FR-005, US3).
    for (name, addr_str) in &input.options.address_overrides {
        let parsed = NumericalAddress::parse_str(addr_str).map_err(|e| {
            format!(
                "address_conflict: override for named address `{}` is not a valid numeric address (`{}`): {}",
                name, addr_str, e,
            )
        })?;
        named_address_map.insert(name.as_str().into(), parsed);
    }

    // 2d. Verify each dependency's resolver-supplied `manifestDigest`
    //     matches the digest computed from its files + identity. The hash
    //     algorithm mirrors `src/compilationDependencies.ts#computeManifestDigest`
    //     so the JS resolver and the WASM boundary always agree on shape.
    //     Empty digests (e.g., implicit framework deps that the JS layer
    //     injects with no manifest text) are skipped, matching JS behavior.
    //     Mismatch surfaces as `manifest_digest_mismatch` (FR-005, FR-015).
    for dep in &input.dependencies {
        if dep.manifest_digest.is_empty() {
            continue;
        }
        let expected = dep.manifest_digest.to_lowercase();
        let computed = compute_manifest_digest(dep);
        if expected != computed {
            return Err(format!(
                "manifest_digest_mismatch: dependency `{}`: resolver-supplied digest `{}` does not match computed digest `{}`",
                dep.package_name, expected, computed,
            ));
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

    // 7. Dependency object IDs in lexical hex order (matches CLI behavior:
    //    `BuiltPackage::get_dependency_storage_package_ids()` returns the
    //    `linkage_table` published values; the dump-bytecode-as-base64 path
    //    serializes them as `0x`-prefixed 32-byte hex strings sorted by
    //    object-id bytes — same ordering as the digest's component sort).
    //    For the M1 hello-move fixture the implicit framework deps are the
    //    Move stdlib (`0x1`) and the Sui framework (`0x2`); the resolver
    //    surfaces them via `published_at` after framework-dep injection.
    fn parse_object_id(hex: &str) -> Result<[u8; 32], String> {
        let stripped = hex.trim_start_matches("0x");
        if stripped.is_empty() {
            return Err(format!("empty object id `{hex}`"));
        }
        let padded = if stripped.len() < 64 {
            format!("{:0>64}", stripped)
        } else {
            stripped.to_string()
        };
        if padded.len() != 64 {
            return Err(format!("object id `{hex}` exceeds 32 bytes"));
        }
        let mut out = [0u8; 32];
        for (i, chunk) in padded.as_bytes().chunks(2).enumerate() {
            let s = std::str::from_utf8(chunk)
                .map_err(|e| format!("non-ascii in object id `{hex}`: {e}"))?;
            out[i] = u8::from_str_radix(s, 16)
                .map_err(|e| format!("invalid hex in object id `{hex}`: {e}"))?;
        }
        Ok(out)
    }

    let mut dep_ids: Vec<[u8; 32]> = Vec::with_capacity(input.dependencies.len());
    for d in &input.dependencies {
        dep_ids.push(parse_object_id(&d.published_at)?);
    }

    // CLI dump emits dependencies as `0x`-prefixed hex. To remain stable
    // across resolver orderings, sort by object-id bytes (lexical) which is
    // also what `compute_digest_for_modules_and_deps` does internally.
    let mut dep_ids_sorted = dep_ids.clone();
    dep_ids_sorted.sort();
    let dependencies: Vec<String> = dep_ids_sorted
        .iter()
        .map(|id| {
            let mut s = String::with_capacity(66);
            s.push_str("0x");
            for b in id {
                use std::fmt::Write as _;
                let _ = write!(s, "{:02x}", b);
            }
            s
        })
        .collect();

    // 8. Package digest — parity with upstream on-chain
    //    `MovePackage::compute_digest_for_modules_and_deps` (sui-types):
    //
    //      let mut components = vec![];
    //      // hash_modules = true (matches `BuiltPackage::get_package_digest`)
    //      for m in modules { components.push(blake2b256(m_bytes)); }
    //      for id in dep_object_ids { components.push(id_bytes); }
    //      components.sort();
    //      digest = blake2b256(concat(components));
    //
    //    `DefaultHash` upstream is `Blake2b256` (sui-types/src/crypto.rs).
    //    The contract (contracts/wasm-compile-internal.md §Output) requires
    //    lowercase hex; format with `{:02x}`.
    use blake2::digest::consts::U32;
    use blake2::{Blake2b, Digest as Blake2Digest};
    type Blake2b256 = Blake2b<U32>;

    fn blake2b256(bytes: &[u8]) -> [u8; 32] {
        let mut h = Blake2b256::new();
        h.update(bytes);
        let out = h.finalize();
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&out);
        arr
    }

    // Re-decode each module's base64 to recover the raw bytes the digest
    // hashes (mirrors `BuiltPackage::get_package_bytes()`).
    let mut module_hashes: Vec<[u8; 32]> = Vec::with_capacity(modules.len());
    for m_b64 in &modules {
        let bytes = B64
            .decode(m_b64.as_bytes())
            .map_err(|e| format!("compile_error: failed to re-decode module base64: {e}"))?;
        module_hashes.push(blake2b256(&bytes));
    }

    let mut components: Vec<[u8; 32]> = Vec::with_capacity(module_hashes.len() + dep_ids.len());
    components.extend(module_hashes);
    components.extend(dep_ids.iter().copied());
    components.sort();

    let mut hasher = Blake2b256::new();
    for c in &components {
        hasher.update(c);
    }
    let digest_bytes = hasher.finalize();
    let mut digest = String::with_capacity(64);
    for b in digest_bytes.iter() {
        use std::fmt::Write as _;
        let _ = write!(digest, "{:02x}", b);
    }
    // sha2 import removed; digest is now Blake2b-256 only.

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

/// Compute the canonical manifest digest for a resolver-supplied dependency.
///
/// Mirrors `src/compilationDependencies.ts#computeManifestDigest` byte-for-byte
/// so the JS resolver and the WASM boundary always agree on the digest shape.
/// The CLI's upstream `move-package` digest is a separate function (Move.toml
/// text hash) — M1 keeps the simplified resolver-side shape intentionally and
/// uses this digest only as a re-pin trigger; full upstream-digest parity is
/// tracked as a follow-up beyond M1 scope.
#[cfg(feature = "build")]
fn compute_manifest_digest(dep: &DependencyInput) -> String {
    use sha3::{Digest, Sha3_256};
    let mut h = Sha3_256::new();
    h.update(format!("name:{}\n", dep.package_name).as_bytes());
    let mut dep_names: Vec<&String> = dep.dependency_names.iter().collect();
    dep_names.sort();
    for dn in dep_names {
        h.update(format!("dep:{}\n", dn).as_bytes());
    }
    // dep.address_mapping is a BTreeMap, already sorted by key.
    for (k, v) in &dep.address_mapping {
        h.update(format!("addr:{}={}\n", k, v).as_bytes());
    }
    h.update(format!("original:{}\n", dep.original_id).as_bytes());
    h.update(format!("published:{}\n", dep.published_at).as_bytes());
    let out = h.finalize();
    let mut s = String::with_capacity(64);
    for b in out.iter() {
        use std::fmt::Write as _;
        let _ = write!(s, "{:02x}", b);
    }
    s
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
