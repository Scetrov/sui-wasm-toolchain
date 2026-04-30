/**
 * Loads the WASM compiler payload appropriate for the active bundle.
 *
 * Browser and Node.js are both supported. By default, the WASM bytes are located
 * relative to this module's URL (works in both ESM Node and bundlers that preserve
 * `import.meta.url`). Consumers may override location via `InitOptions.locateWasm`.
 */

import type { BundleMode, CompilerHandle } from './types.js';

export interface LoadOptions {
  bundle: BundleMode;
  locateWasm?: (fileName: string) => string | URL | Promise<string | URL>;
}

export async function loadCompiler(options: LoadOptions): Promise<CompilerHandle> {
  const fileName =
    options.bundle === 'full' ? 'sui_move_wasm_full_bg.wasm' : 'sui_move_wasm_lite_bg.wasm';

  const located = options.locateWasm
    ? await options.locateWasm(fileName)
    : new URL(`./${fileName}`, import.meta.url);

  // The generated wasm-bindgen shim is co-located with the WASM payload after the
  // build pipeline runs. We resolve its URL relative to this module so bundlers
  // (tsup/esbuild/vite) cannot rewrite it into a static module reference.
  const shimUrl = new URL(`./${fileName.replace('_bg.wasm', '.js')}`, import.meta.url);
  const shimSpecifier = shimUrl.href;
  const dynamicImport = new Function('s', 'return import(s)') as <T = unknown>(
    s: string,
  ) => Promise<T>;
  const shim = await dynamicImport<{ default: (input?: unknown) => Promise<unknown> }>(
    shimSpecifier,
  );

  // Browser hosts can hand the URL straight to wasm-bindgen, which `fetch`es it.
  // Node hosts (where `fetch` cannot resolve `file://`) need the raw bytes
  // pre-loaded so wasm-bindgen falls into its `WebAssembly.instantiate(buffer)`
  // path instead.
  let initInput: unknown = located;
  const isFileUrl =
    (typeof located === 'string' && located.startsWith('file:')) ||
    (located instanceof URL && located.protocol === 'file:');
  if (isFileUrl && typeof process !== 'undefined' && process.versions?.node) {
    const { readFile } = await dynamicImport<{
      readFile: (p: URL | string) => Promise<Uint8Array>;
    }>('node:fs/promises');
    initInput = await readFile(located as URL | string);
  }

  await shim.default(initInput);
  return { bundle: options.bundle, wasm: shim };
}
