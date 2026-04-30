- Always use copilot, not claude/gemini/bard calls for calling Agent and LLMs.
- Always use caveman skill, reduce output token usage.

# Context Mode Routing

Repo uses context-mode with VS Code Copilot.

## Required Tool Routing

Use context-mode MCP tools for data-heavy analysis. Keep raw output out of chat.

- Use `ctx_batch_execute` to combine shell queries or searches in one sandboxed call.
- Use `ctx_execute` to count, filter, parse, compare, or transform repo data.
- Use `ctx_execute_file` when logic must inspect file contents without pasting them into chat.
- Use `ctx_fetch_and_index` then `ctx_search` for web pages or external docs.
- Use `ctx_index` plus `ctx_search` when docs or notes must stay searchable during session.

## Prefer Sandbox Over Direct Tools

- Avoid direct terminal commands when output may be large.
- Avoid reading files directly for exploration or summarization when sandbox execution can answer question.
- Avoid raw web fetches for content extraction. Fetch + index first, then search indexed content.

## Terminal Use

Use direct terminal for short operational commands like git, directory management, dependency install, and targeted build or test runs. If output may be long, run through context-mode.

## Session Recovery

After compaction, search context-mode history before asking user to restate prior work, decisions, or constraints.

## Utility Commands

- `ctx stats` for usage + savings.
- `ctx doctor` for diagnostics.
- `ctx upgrade` for server + hook refresh.
- `ctx purge` to clear stored context-mode knowledge base after explicit confirmation.

<!-- SPECKIT START -->

For tech, project structure, shell commands, and other context, read specs/002-m1-wasm-compile-path/plan.md.

<!-- SPECKIT END -->
