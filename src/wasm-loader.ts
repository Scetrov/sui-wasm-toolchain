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
  // build pipeline runs. We import it dynamically so the lite bundle does not pull in
  // the full module's symbols.
  const shim = (await import(/* @vite-ignore */ `./${fileName.replace('_bg.wasm', '.js')}`)) as {
    default: (input?: unknown) => Promise<void>;
  };

  await shim.default(located);
  return { bundle: options.bundle, wasm: shim };
}
