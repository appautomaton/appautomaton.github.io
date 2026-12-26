"""Write generated Markdown pages into the documentation template."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from pathlib import Path

CONTENT = Path(__file__).resolve().parent.parent / "site" / "src" / "content" / "docs"


def write_pages(
    content: Path, owned: Iterable[str], pages: Mapping[Path, str]
) -> tuple[int, int]:
    """Make the owned paths under ``content`` hold exactly ``pages``.

    Files whose bytes already match keep their modification time. Markdown pages
    that are no longer generated are removed. Other files are left alone.

    Args:
        content: Folder that receives the pages.
        owned: Files or folders under ``content`` that the caller generates.
        pages: Page text by destination path.

    Returns:
        The number of pages written and the number removed.

    Raises:
        RuntimeError: If a symbolic link could redirect a write or a removal.
        ValueError: If a page lies outside the owned paths.
    """
    roots = [content / name for name in owned]
    found = [entry for root in roots for entry in (root, *root.rglob("*"))]
    for entry in (content, *found):
        if entry.is_symlink():
            raise RuntimeError(f"refusing to write through a symlink: {entry}")
    for page in pages:
        if not any(page == root or root in page.parents for root in roots):
            raise ValueError(f"page lies outside the generated folders: {page}")

    updated = 0
    for page, text in pages.items():
        payload = text.encode()
        if page.is_file() and page.read_bytes() == payload:
            continue
        page.parent.mkdir(parents=True, exist_ok=True)
        page.write_bytes(payload)
        updated += 1

    removed = 0
    for entry in sorted(found, reverse=True):
        if entry.is_dir():
            if entry not in roots and not any(entry.iterdir()):
                entry.rmdir()
        elif entry.suffix == ".md" and entry.exists() and entry not in pages:
            entry.unlink()
            removed += 1
    return updated, removed
