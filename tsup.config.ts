import { defineConfig } from 'tsup';

// Two bundles per the public API contract:
// - `lite`: build-only path, browser+node compatible, must stay <= 6 MB.
// - `full`: build + test path, must stay <= 13 MB.
// Bundle-size enforcement runs in scripts/check-bundle-size.mjs after tsup emits
// JS, alongside the WASM payload produced by scripts/build-wasm.mjs.
export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'dist/full',
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    // false: build:wasm runs first and emits the .wasm + wasm-bindgen JS shim into
    // these dirs; cleaning here would delete them.
    clean: false,
    splitting: false,
    treeshake: true,
    target: 'es2022',
    platform: 'neutral',
    define: {
      __SUI_WASM_BUNDLE__: '"full"',
    },
  },
  {
    entry: { index: 'src/index.ts' },
    outDir: 'dist/lite',
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    clean: false,
    splitting: false,
    treeshake: true,
    target: 'es2022',
    platform: 'neutral',
    define: {
      __SUI_WASM_BUNDLE__: '"lite"',
    },
  },
]);
