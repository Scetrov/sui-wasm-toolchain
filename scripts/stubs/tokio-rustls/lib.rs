//! Hollow stub for the upstream `tokio-rustls` crate. WASM compile/test never
//! opens TCP sockets; resolver fetch happens on the TypeScript side.
#![allow(dead_code)]

pub struct TlsConnector;
pub struct TlsAcceptor;
