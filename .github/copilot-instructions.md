# Context Mode Routing

This repository is configured to use context-mode with VS Code Copilot.

## Required Tool Routing

Use context-mode MCP tools for data-heavy analysis so raw output stays out of chat context.

- Use `ctx_batch_execute` to combine multiple shell queries or searches into one sandboxed call.
- Use `ctx_execute` for counting, filtering, parsing, comparing, or transforming repository data.
- Use `ctx_execute_file` when logic must inspect file contents without pasting those contents into the conversation.
- Use `ctx_fetch_and_index` followed by `ctx_search` for web pages or external docs.
- Use `ctx_index` plus `ctx_search` when documentation or notes should remain searchable across the session.

## Prefer Sandbox Over Direct Tools

- Avoid direct terminal commands when they are expected to emit large output.
- Avoid reading files directly for exploration or summarization when sandbox execution can answer the question.
- Avoid raw web fetches for content extraction; fetch and index first, then search the indexed content.

## Terminal Use

Keep direct terminal usage for short, operational commands such as git, directory management, dependency installation, and targeted build or test execution. If the command is likely to produce long output, run it through context-mode instead.

## Session Recovery

When a session resumes after compaction, search context-mode history before asking the user to restate prior work, decisions, or constraints.

## Utility Commands

- `ctx stats` for usage and savings.
- `ctx doctor` for diagnostics.
- `ctx upgrade` for server and hook refresh.
- `ctx purge` to clear the stored context-mode knowledge base after explicit confirmation.

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
<!-- SPECKIT END -->
