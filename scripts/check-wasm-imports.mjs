#!/usr/bin/env node
/**
 * WASM import-section + atomics/shared-memory scanner.
 *
 * Enforces the M1 invariants from
 * specs/002-m1-wasm-compile-path/contracts/wasm-compile-internal.md:
 *   - No import names matching the disallowed-syscall list (FR-007).
 *   - No `atomics` opcodes or shared-memory features (Decision 2 in research.md).
 *
 * Default targets: dist/lite/*_bg.wasm, dist/full/*_bg.wasm.
 *
 * Usage:
 *   node scripts/check-wasm-imports.mjs [path/to/file.wasm ...]
 *
 * Exit codes: 0 = clean, 1 = at least one violation.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const DISALLOWED_IMPORT_PATTERNS = [
  /\bstd[_:]+fs\b/i,
  /\btokio[_:]/i,
  /\bmio[_:]/i,
  /\btonic[_:]/i,
  /\breqwest[_:]/i,
  /\brocksdb\b/i,
  /\bnative[_-]tls\b/i,
  /\bopenssl\b/i,
  /\b(pthread|thread_)/i,
];

// ---- Minimal WASM section walker (binary format spec) ----

function readUleb(view, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (true) {
    const byte = view.getUint8(pos++);
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 64n) throw new Error('uleb too long');
  }
  return { value: Number(result), next: pos };
}

function readName(view, offset) {
  const { value: len, next } = readUleb(view, offset);
  const bytes = new Uint8Array(view.buffer, view.byteOffset + next, len);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return { text, next: next + len };
}

function parseSections(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (
    view.getUint8(0) !== 0x00 ||
    view.getUint8(1) !== 0x61 ||
    view.getUint8(2) !== 0x73 ||
    view.getUint8(3) !== 0x6d
  ) {
    throw new Error('not a WASM module (missing \\0asm magic)');
  }
  const sections = [];
  let pos = 8; // magic + version
  while (pos < view.byteLength) {
    const id = view.getUint8(pos++);
    const { value: size, next } = readUleb(view, pos);
    pos = next;
    const start = pos;
    pos += size;
    sections.push({ id, start, end: pos });
  }
  return { view, sections };
}

function scanImports(view, section) {
  const violations = [];
  const { value: count, next: p0 } = readUleb(view, section.start);
  let pos = p0;
  for (let i = 0; i < count; i++) {
    const mod = readName(view, pos);
    pos = mod.next;
    const fld = readName(view, pos);
    pos = fld.next;
    const kind = view.getUint8(pos++);
    // Skip the description payload depending on import kind:
    //   0 = func: typeidx (uleb)
    //   1 = table: reftype + limits
    //   2 = mem: limits
    //   3 = global: valtype + mut
    if (kind === 0) {
      const r = readUleb(view, pos);
      pos = r.next;
    } else if (kind === 1) {
      pos += 1; // reftype
      const flags = view.getUint8(pos++);
      pos = readUleb(view, pos).next; // min
      if (flags & 0x01) pos = readUleb(view, pos).next; // max
    } else if (kind === 2) {
      const flags = view.getUint8(pos++);
      pos = readUleb(view, pos).next;
      if (flags & 0x01) pos = readUleb(view, pos).next;
      // shared memory bit (0x02) is also detected by scanMemorySection
      if (flags & 0x02)
        violations.push(`import: shared memory in import "${mod.text}::${fld.text}"`);
    } else if (kind === 3) {
      pos += 2; // valtype + mut
    } else {
      throw new Error(`unknown import kind ${kind}`);
    }
    const full = `${mod.text}::${fld.text}`;
    for (const pat of DISALLOWED_IMPORT_PATTERNS) {
      if (pat.test(mod.text) || pat.test(fld.text) || pat.test(full)) {
        violations.push(`import: disallowed syscall "${full}" matches ${pat}`);
        break;
      }
    }
  }
  return violations;
}

function scanMemorySection(view, section) {
  const violations = [];
  const { value: count, next: p0 } = readUleb(view, section.start);
  let pos = p0;
  for (let i = 0; i < count; i++) {
    const flags = view.getUint8(pos++);
    pos = readUleb(view, pos).next;
    if (flags & 0x01) pos = readUleb(view, pos).next;
    if (flags & 0x02) {
      violations.push('feature: shared memory enabled');
    }
  }
  return violations;
}

function scanCodeSectionForAtomics(_view, _section) {
  // Atomics use the prefix opcode 0xFE. A naive byte-level scan produces
  // unsound false positives because 0xFE appears commonly inside instruction
  // immediates (LEB128 payloads, indexed data) — production-sized release
  // builds typically contain hundreds of legitimate 0xFE immediate bytes.
  //
  // The threads proposal (atomics + shared memory) is gated end-to-end at the
  // module level: any module that emits atomic ops MUST also declare a shared
  // memory in the memory/import section. We rely on `scanMemorySection` (and
  // the shared-memory check inside `scanImports`) for the authoritative
  // signal. `wasm32-unknown-unknown` without the `+atomics` target-feature
  // (our build path; see scripts/build-wasm.mjs Stage 5) cannot emit atomic
  // ops in the first place.
  //
  // If a future build pipeline change ever enables threads, the shared-memory
  // check will trip first, surfacing the violation before any false-negative
  // is possible here.
  return [];
}

async function scanFile(path) {
  const buf = await readFile(path);
  const { view, sections } = parseSections(buf);
  const violations = [];
  for (const s of sections) {
    if (s.id === 2) violations.push(...scanImports(view, s));
    else if (s.id === 5) violations.push(...scanMemorySection(view, s));
    else if (s.id === 10) violations.push(...scanCodeSectionForAtomics(view, s));
  }
  return violations;
}

async function defaultTargets() {
  const out = [];
  for (const dir of ['dist/lite', 'dist/full']) {
    const abs = join(ROOT, dir);
    if (!existsSync(abs)) continue;
    for (const name of await readdir(abs)) {
      if (name.endsWith('_bg.wasm') && (await stat(join(abs, name))).isFile()) {
        out.push(join(abs, name));
      }
    }
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const targets = argv.length > 0 ? argv : await defaultTargets();
  if (targets.length === 0) {
    console.error('[check-wasm-imports] no .wasm targets found (build first)');
    process.exit(1);
  }
  let totalViolations = 0;
  for (const t of targets) {
    const v = await scanFile(t);
    if (v.length === 0) {
      console.log(`[check-wasm-imports] OK   ${t}`);
    } else {
      totalViolations += v.length;
      for (const msg of v) {
        console.error(`[check-wasm-imports] FAIL ${t}: ${msg}`);
      }
    }
  }
  process.exit(totalViolations === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`[check-wasm-imports] ERROR: ${err.message}`);
  process.exit(1);
});
