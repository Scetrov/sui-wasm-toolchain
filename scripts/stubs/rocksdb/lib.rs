//! Hollow stub for the upstream `rocksdb` crate. The compile/test path runs
//! entirely in memory and never opens a column-family-backed store.
#![allow(dead_code)]

pub struct DB;
pub struct Options;

impl DB {
    pub fn open(_opts: &Options, _path: &str) -> Result<Self, String> {
        Err("rocksdb is unavailable in the WASM build (native-only stub).".into())
    }
}
