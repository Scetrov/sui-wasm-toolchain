#!/usr/bin/env bash
# Convenience shell wrapper around the deterministic WASM build pipeline.
# All real logic lives in scripts/build-wasm.mjs (constitution: deterministic
# reproducibility). This script exists so contributors can invoke the build with a
# single shell command from anywhere in the repo.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec node "${ROOT}/scripts/build-wasm.mjs" "$@"
