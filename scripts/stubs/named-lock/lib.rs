//! Hollow stub for the upstream `named-lock` crate.
//!
//! `named-lock` provides a cross-process file lock backed by `flock(2)` on
//! Unix and `LockFileEx` on Windows. The crate has no `cfg(wasm32)` path and
//! fails to compile for `wasm32-unknown-unknown`. The Move package manager
//! uses it (via `move-package::package_lock::PackageLock`) to serialize
//! filesystem mutations across processes that share a checkout.
//!
//! The WASM compile path is single-threaded, runs entirely in the host's
//! linear memory, and never touches a shared on-disk checkout, so the
//! cross-process lock is a no-op. This stub satisfies the API surface used by
//! upstream (`NamedLock::create`, `NamedLock::lock`, `NamedLockGuard`) with
//! always-success behavior.
#![allow(dead_code)]

use std::fmt;
use std::marker::PhantomData;

#[derive(Debug)]
pub enum Error {
    InvalidCharacter,
    EmptyName,
    Other(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidCharacter => f.write_str("named-lock(stub): invalid character"),
            Error::EmptyName => f.write_str("named-lock(stub): empty name"),
            Error::Other(s) => write!(f, "named-lock(stub): {s}"),
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

pub struct NamedLock {
    _name: String,
}

impl NamedLock {
    pub fn create(name: &str) -> Result<Self> {
        if name.is_empty() {
            return Err(Error::EmptyName);
        }
        Ok(Self { _name: name.to_string() })
    }

    pub fn try_lock(&self) -> Result<NamedLockGuard<'_>> {
        Ok(NamedLockGuard { _phantom: PhantomData })
    }

    pub fn lock(&self) -> Result<NamedLockGuard<'_>> {
        Ok(NamedLockGuard { _phantom: PhantomData })
    }
}

pub struct NamedLockGuard<'a> {
    _phantom: PhantomData<&'a NamedLock>,
}
