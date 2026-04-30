#!/usr/bin/env node
/**
 * M1 diagnostic-category coverage test (T012a).
 *
 * For each category in FR-015, synthesize an input that should trigger that
 * exact category and assert the resulting `CompileDiagnosticError.category`
 * matches.
 *
 * Categories exercised here:
 *   - missing_dependency
 *   - address_conflict
 *   - manifest_digest_mismatch
 *   - parse_error
 *   - compile_error
 *
 * `manifest_digest_mismatch` may also be covered by T025; this file ensures
 * the JS-side mapping classifies it correctly when the WASM boundary returns
 * the canonical `<category>: <detail>` shape.
 *
 * Invocation: `node test/integration/m1_diagnostic_categories_test.mjs`.
 */

import { mapWasmError, CompileDiagnosticError } from '../../dist/full/index.js';

const CASES = [
  { input: 'missing_dependency: "Std" not found in dependencies', expect: 'missing_dependency' },
  {
    input: 'address_conflict: "sui" maps to two distinct numeric addresses',
    expect: 'address_conflict',
  },
  {
    input: 'manifest_digest_mismatch: expected 0xdead, got 0xbeef',
    expect: 'manifest_digest_mismatch',
  },
  { input: 'parse_error: sources/foo.move:3:5: unexpected token', expect: 'parse_error' },
  { input: 'compile_error: type mismatch in module foo', expect: 'compile_error' },
  // Unknown category should fall through to compile_error
  { input: 'mystery_failure: something blew up', expect: 'compile_error' },
];

let failures = 0;
for (const { input, expect } of CASES) {
  const err = mapWasmError(new Error(input));
  if (!(err instanceof CompileDiagnosticError)) {
    console.error(`[m1-diagcats] FAIL: not a CompileDiagnosticError for "${input}"`);
    failures++;
    continue;
  }
  if (err.category !== expect) {
    console.error(
      `[m1-diagcats] FAIL: input "${input}" -> category "${err.category}", expected "${expect}"`,
    );
    failures++;
  } else {
    console.log(`[m1-diagcats] OK   ${expect}`);
  }
}

if (failures > 0) {
  console.error(`[m1-diagcats] ${failures} failure(s)`);
  process.exit(1);
}
console.log('[m1-diagcats] all categories mapped correctly');
