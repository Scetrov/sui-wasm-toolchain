#!/usr/bin/env python3
"""
Caveman Memory Compression Orchestrator

Usage:
    python scripts/compress.py <filepath>
"""

import re
from pathlib import Path

# Filenames and paths that almost certainly hold secrets or PII. Even with the
# local compressor, auto-rewriting these files is a bad default because the
# skill targets prose docs, not credentials or key material.
SENSITIVE_BASENAME_REGEX = re.compile(
    r"(?ix)^("
    r"\.env(\..+)?"
    r"|\.netrc"
    r"|credentials(\..+)?"
    r"|secrets?(\..+)?"
    r"|passwords?(\..+)?"
    r"|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?"
    r"|authorized_keys"
    r"|known_hosts"
    r"|.*\.(pem|key|p12|pfx|crt|cer|jks|keystore|asc|gpg)"
    r")$"
)

SENSITIVE_PATH_COMPONENTS = frozenset({".ssh", ".aws", ".gnupg", ".kube", ".docker"})

SENSITIVE_NAME_TOKENS = (
    "secret", "credential", "password", "passwd",
    "apikey", "accesskey", "token", "privatekey",
)

FENCE_OPEN_REGEX = re.compile(r"^(\s{0,3})(`{3,}|~{3,})(.*)$")
HEADING_LINE_REGEX = re.compile(r"^(#{1,6}\s+.*)$")
BULLET_LINE_REGEX = re.compile(r"^(\s*[-*+]\s+)(.*)$")
CHECKLIST_LINE_REGEX = re.compile(r"^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$")
NUMBERED_LINE_REGEX = re.compile(r"^(\s*\d+\.\s+)(.*)$")
QUOTE_LINE_REGEX = re.compile(r"^(>\s*)(.*)$")
TABLE_SEPARATOR_REGEX = re.compile(r"^\s*\|?[\s:-]+\|[\s|:-]*$")
INLINE_CODE_REGEX = re.compile(r"(`+)(.+?)\1")
MARKDOWN_LINK_REGEX = re.compile(r"\[[^\]]+\]\([^)]+\)")
URL_REGEX = re.compile(r"https?://[^\s)]+")
ENV_VAR_REGEX = re.compile(r"\$[A-Z_][A-Z0-9_]*")
PATH_REGEX = re.compile(r"(?:\./|\.\./|/|[A-Za-z]:\\)[\w\-/\\\.]+|[\w\-.]+[/\\][\w\-/\\\.]+")

PHRASE_REPLACEMENTS = [
    (re.compile(r"\bin order to\b", re.IGNORECASE), "to"),
    (re.compile(r"\bmake sure to\b", re.IGNORECASE), "ensure"),
    (re.compile(r"\bthe reason is because\b", re.IGNORECASE), "because"),
    (re.compile(r"\byou should\b", re.IGNORECASE), ""),
    (re.compile(r"\bremember to\b", re.IGNORECASE), ""),
    (re.compile(r"\bit might be worth\b", re.IGNORECASE), ""),
    (re.compile(r"\byou could consider\b", re.IGNORECASE), ""),
    (re.compile(r"\bit would be good to\b", re.IGNORECASE), ""),
    (re.compile(r"\bis responsible for\b", re.IGNORECASE), "manage"),
    (re.compile(r"\bare responsible for\b", re.IGNORECASE), "manage"),
]

WORD_REPLACEMENTS = [
    (re.compile(r"\butilize\b", re.IGNORECASE), "use"),
    (re.compile(r"\butilizes\b", re.IGNORECASE), "uses"),
    (re.compile(r"\bextensive\b", re.IGNORECASE), "big"),
    (re.compile(r"\badditionally\b", re.IGNORECASE), ""),
    (re.compile(r"\bfurthermore\b", re.IGNORECASE), ""),
    (re.compile(r"\bhowever\b", re.IGNORECASE), ""),
    (re.compile(r"\bapplication\b", re.IGNORECASE), "app"),
    (re.compile(r"\brepository\b", re.IGNORECASE), "repo"),
    (re.compile(r"\brepositories\b", re.IGNORECASE), "repos"),
    (re.compile(r"\bconfiguration\b", re.IGNORECASE), "config"),
    (re.compile(r"\btechnologies\b", re.IGNORECASE), "tech"),
    (re.compile(r"\binformation\b", re.IGNORECASE), "info"),
]

DROP_WORDS = (
    "a",
    "an",
    "the",
    "just",
    "really",
    "basically",
    "actually",
    "simply",
    "essentially",
    "generally",
)

PROTECTED_PATTERNS = (
    MARKDOWN_LINK_REGEX,
    INLINE_CODE_REGEX,
    URL_REGEX,
    ENV_VAR_REGEX,
    PATH_REGEX,
)


def is_sensitive_path(filepath: Path) -> bool:
    """Heuristic denylist for files that should not be auto-rewritten."""
    name = filepath.name
    if SENSITIVE_BASENAME_REGEX.match(name):
        return True
    lowered_parts = {p.lower() for p in filepath.parts}
    if lowered_parts & SENSITIVE_PATH_COMPONENTS:
        return True
    # Normalize separators so "api-key" and "api_key" both match "apikey".
    lower = re.sub(r"[_\-\s.]", "", name.lower())
    return any(tok in lower for tok in SENSITIVE_NAME_TOKENS)


from .detect import should_compress
from .validate import validate

MAX_FILE_SIZE = 500_000


def _protect_exact_regions(text: str) -> tuple[str, list[str]]:
    protected: list[str] = []

    def replacer(match: re.Match[str]) -> str:
        token = f"@@CAVEMAN_{len(protected)}@@"
        protected.append(match.group(0))
        return token

    for pattern in PROTECTED_PATTERNS:
        text = pattern.sub(replacer, text)

    return text, protected


def _restore_exact_regions(text: str, protected: list[str]) -> str:
    for index, value in enumerate(protected):
        text = text.replace(f"@@CAVEMAN_{index}@@", value)
    return text


def _compress_prose_segment(text: str) -> str:
    stripped = text.strip()
    if not stripped:
        return text

    protected_text, protected = _protect_exact_regions(text)

    for pattern, replacement in PHRASE_REPLACEMENTS:
        protected_text = pattern.sub(replacement, protected_text)

    for pattern, replacement in WORD_REPLACEMENTS:
        protected_text = pattern.sub(replacement, protected_text)

    for word in DROP_WORDS:
        protected_text = re.sub(rf"\b{word}\b", "", protected_text, flags=re.IGNORECASE)

    protected_text = re.sub(r"\s+", " ", protected_text)
    protected_text = re.sub(r"\s+([,.;:!?])", r"\1", protected_text)
    protected_text = re.sub(r"\(\s+", "(", protected_text)
    protected_text = re.sub(r"\s+\)", ")", protected_text)
    protected_text = protected_text.strip()

    if not protected_text:
        return text

    return _restore_exact_regions(protected_text, protected)


def _compress_table_line(line: str) -> str:
    if TABLE_SEPARATOR_REGEX.match(line):
        return line

    leading_pipe = line.startswith("|")
    trailing_pipe = line.endswith("|")
    cells = line.split("|")
    compressed_cells = [cell if not cell.strip() else f" {_compress_prose_segment(cell.strip())} " for cell in cells]

    compressed = "|".join(compressed_cells)
    if leading_pipe and not compressed.startswith("|"):
        compressed = f"|{compressed}"
    if trailing_pipe and not compressed.endswith("|"):
        compressed = f"{compressed}|"
    return compressed


def _compress_line(line: str) -> str:
    if not line.strip():
        return line
    if HEADING_LINE_REGEX.match(line):
        return line
    if line.lstrip().startswith("<!--"):
        return line
    if re.match(r"^\[[^\]]+\]:\s+", line):
        return line
    if line.startswith(("    ", "\t")):
        return line
    if "|" in line and line.count("|") >= 2:
        return _compress_table_line(line)

    for pattern in (CHECKLIST_LINE_REGEX, BULLET_LINE_REGEX, NUMBERED_LINE_REGEX, QUOTE_LINE_REGEX):
        match = pattern.match(line)
        if match:
            prefix, body = match.groups()
            compressed_body = _compress_prose_segment(body)
            return f"{prefix}{compressed_body}" if compressed_body else line

    indent_match = re.match(r"^(\s*)(.*)$", line)
    assert indent_match is not None
    indent, body = indent_match.groups()
    compressed_body = _compress_prose_segment(body)
    return f"{indent}{compressed_body}" if compressed_body else line


def compress_markdown(text: str) -> str:
    lines = text.splitlines()
    result: list[str] = []

    in_frontmatter = False
    in_fence = False
    fence_char = ""
    fence_len = 0

    for index, line in enumerate(lines):
        if index == 0 and line.strip() == "---":
            in_frontmatter = True
            result.append(line)
            continue

        if in_frontmatter:
            result.append(line)
            if line.strip() == "---":
                in_frontmatter = False
            continue

        if in_fence:
            result.append(line)
            close_match = FENCE_OPEN_REGEX.match(line)
            if (
                close_match
                and close_match.group(2)[0] == fence_char
                and len(close_match.group(2)) >= fence_len
                and close_match.group(3).strip() == ""
            ):
                in_fence = False
            continue

        open_match = FENCE_OPEN_REGEX.match(line)
        if open_match:
            in_fence = True
            fence_char = open_match.group(2)[0]
            fence_len = len(open_match.group(2))
            result.append(line)
            continue

        result.append(_compress_line(line))

    compressed = "\n".join(result)
    if text.endswith("\n"):
        compressed += "\n"
    return compressed


# ---------- Core Logic ----------


def compress_file(filepath: Path) -> bool:
    # Resolve and validate path
    filepath = filepath.resolve()
    if not filepath.exists():
        raise FileNotFoundError(f"File not found: {filepath}")
    if filepath.stat().st_size > MAX_FILE_SIZE:
        raise ValueError(f"File too large to compress safely (max 500KB): {filepath}")

    # Refuse files that look like they contain secrets or PII.
    if is_sensitive_path(filepath):
        raise ValueError(
            f"Refusing to compress {filepath}: filename looks sensitive "
            "(credentials, keys, secrets, or known private paths). "
            "Rename the file if this is a false positive."
        )

    print(f"Processing: {filepath}")

    if not should_compress(filepath):
        print("Skipping (not natural language)")
        return False

    original_text = filepath.read_text(errors="ignore")
    backup_path = filepath.with_name(filepath.stem + ".original.md")

    # Check if backup already exists to prevent accidental overwriting
    if backup_path.exists():
        print(f"⚠️ Backup file already exists: {backup_path}")
        print("The original backup may contain important content.")
        print("Aborting to prevent data loss. Please remove or rename the backup file if you want to proceed.")
        return False

    print("Compressing locally...")
    compressed = compress_markdown(original_text)

    # Save original as backup, write compressed to original path
    backup_path.write_text(original_text)
    filepath.write_text(compressed)

    print("\nValidation attempt 1")
    result = validate(backup_path, filepath)

    if not result.is_valid:
        print("❌ Validation failed:")
        for err in result.errors:
            print(f"   - {err}")
        filepath.write_text(original_text)
        backup_path.unlink(missing_ok=True)
        print("❌ Validation failed — original restored")
        return False

    print("Validation passed")

    return True
