# Prompt Archive

This file preserves the canonical prompt(s) used to generate the Sui WASM toolchain
specification, plan, and tasks. It exists to make the original intent inspectable from
the repository alongside the pinned release metadata in [`sui-version.json`](../sui-version.json).

## Pinned Release

- Source of truth: [`sui-version.json`](../sui-version.json)
- Version: `1.68.0`
- Per-release notes: [`docs/v1.68.0.md`](./v1.68.0.md)

## Primary Prompt

The original feature prompt lives at `.github/prompts/generate-project.prompt.md` (when
present) and was used to drive `/speckit.specify`, `/speckit.plan`, and `/speckit.tasks`.
The resulting design artifacts under `specs/001-sui-wasm-toolchain/` are the binding
contract; this file only records provenance.

## Update Policy

When the pinned Sui release advances, append a new section here that links to the new
release notes file and records the prompt revision (if any) used for the cut. Never
delete prior sections; this file is an append-only audit log.
