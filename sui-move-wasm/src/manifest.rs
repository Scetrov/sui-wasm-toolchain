//! Filesystem-free Move.toml parsing helper. The TypeScript layer owns the
//! authoritative resolver implementation; this module exists so the WASM crate
//! can validate manifest inputs without re-implementing the full resolver.

use serde::Serialize;

#[derive(Serialize)]
pub struct ParsedManifest {
    pub package_name: String,
    pub published_at: Option<String>,
    pub dependency_names: Vec<String>,
}

/// Parse a Move.toml string into a minimal structural summary. Returns an error
/// string when the document does not contain a `[package]` table with a `name`.
pub fn parse(text: &str) -> Result<ParsedManifest, String> {
    let value: toml::Value =
        toml::from_str(text).map_err(|e| format!("Move.toml parse error: {e}"))?;

    let pkg = value
        .get("package")
        .and_then(|v| v.as_table())
        .ok_or_else(|| "Move.toml: missing [package] table".to_string())?;

    let name = pkg
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Move.toml: [package].name must be a string".to_string())?
        .to_string();

    let published_at = pkg
        .get("published-at")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let deps = value
        .get("dependencies")
        .and_then(|v| v.as_table())
        .map(|t| t.keys().cloned().collect::<Vec<_>>())
        .unwrap_or_default();

    Ok(ParsedManifest {
        package_name: name,
        published_at,
        dependency_names: deps,
    })
}
