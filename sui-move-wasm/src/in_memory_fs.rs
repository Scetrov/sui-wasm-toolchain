//! In-memory filesystem shim for the WASM compile path (T014).
//!
//! The patched upstream `move-compiler` driver (`Compiler::from_files`) reads
//! source bytes through a `vfs::VfsPath`. Because the WASM compile entry
//! point consumes a fully-resolved `BTreeMap<String, String>` file map and
//! must not perform any host filesystem syscalls (FR-007), we materialize the
//! map into a `vfs::impls::memory::MemoryFS` rooted at `/`.
//!
//! The map keys are treated as POSIX-style absolute paths; intermediate
//! directories are created on demand. Empty directories are not represented
//! (the compiler walks into directories as it discovers `.move` source files).

use std::collections::BTreeMap;

use vfs::{VfsPath, impls::memory::MemoryFS};

/// Build a fresh `VfsPath` rooted at `/` populated with the provided
/// `path -> contents` map. Each entry is written exactly once. Returns an
/// error string if any path component is empty or any I/O against the in-memory
/// filesystem fails (which only happens for malformed paths).
pub fn build_memory_vfs(files: &BTreeMap<String, String>) -> Result<VfsPath, String> {
    let root = VfsPath::new(MemoryFS::new());
    for (path, contents) in files {
        write_file(&root, path, contents.as_bytes())?;
    }
    Ok(root)
}

/// Mount additional files (e.g. dependency packages rooted under `/deps/<pkg>/`)
/// into an existing in-memory VFS. Sub-directories are auto-created.
pub fn mount_files(
    root: &VfsPath,
    prefix: &str,
    files: &BTreeMap<String, String>,
) -> Result<(), String> {
    let prefix = normalize_prefix(prefix);
    for (rel, contents) in files {
        let joined = format!("{prefix}/{}", rel.trim_start_matches('/'));
        write_file(root, &joined, contents.as_bytes())?;
    }
    Ok(())
}

fn normalize_prefix(prefix: &str) -> String {
    let trimmed = prefix.trim_matches('/');
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("/{trimmed}")
    }
}

fn write_file(root: &VfsPath, path: &str, bytes: &[u8]) -> Result<(), String> {
    let normalized = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    };
    let target = root
        .join(normalized.trim_start_matches('/'))
        .map_err(|e| format!("in_memory_fs: bad path `{path}`: {e}"))?;
    if let Some(parent) = parent_of(&normalized) {
        if !parent.is_empty() {
            let parent_node = root
                .join(parent.trim_start_matches('/'))
                .map_err(|e| format!("in_memory_fs: bad parent for `{path}`: {e}"))?;
            parent_node
                .create_dir_all()
                .map_err(|e| format!("in_memory_fs: mkdir -p `{parent}` failed: {e}"))?;
        }
    }
    let mut sink = target
        .create_file()
        .map_err(|e| format!("in_memory_fs: create_file `{path}` failed: {e}"))?;
    use std::io::Write;
    sink.write_all(bytes)
        .map_err(|e| format!("in_memory_fs: write `{path}` failed: {e}"))?;
    Ok(())
}

fn parent_of(path: &str) -> Option<&str> {
    let trimmed = path.trim_end_matches('/');
    trimmed.rsplit_once('/').map(|(p, _)| p)
}
