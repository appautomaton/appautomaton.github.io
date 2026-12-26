#!/usr/bin/env python
"""Render the guides of a mlx-atomistic checkout as Starlight pages.

    python scripts/sync_site_docs.py path/to/mlx-atomistic
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

from pages import CONTENT, write_pages

# Guides are filed by name, so the project can add one without a change here.
# These lists hold the guides whose name does not say where they belong.
SECTION_GUIDES = {
    "foundations": {"dft-foundations", "runtime-boundaries", "testing", "units"},
    "mm": {"metal-interaction-engine", "molecular-mechanics", "production-md", "real-mm-core"},
}
SECTION_PREFIXES = {"dft-": "dft", "md-": "mm"}
DEFAULT_SECTION = "project"

OWNED = ("overview.md", "foundations", "mm", "dft", "benchmarks", "project")
RELATIVE_LINK_RE = re.compile(r"(?P<prefix>\]\()(?P<target>(?![/#])[^)\s]+)(?P<suffix>\))")
HTTP_PREFIXES = ("http://", "https://", "mailto:")
GITHUB_BLOB = "https://github.com/appautomaton/mlx-atomistic/blob/main"
SITE_BASE = "/mlx-atomistic"
SUMMARY_LENGTH = 200
# Reports open with a line about the record itself. It does not say what they are about.
RECORD_RE = re.compile(r"(Date|Last updated|Engine|Evidence status)\b")
EVIDENCE_LABEL_RE = re.compile(r"^`(source|project-derived|historical-frozen|current-verified)` ")


def _section(stem: str) -> str:
    """Return the sidebar folder for a guide in the top level of ``docs/``."""

    for section, guides in SECTION_GUIDES.items():
        if stem in guides:
            return section
    for prefix, section in SECTION_PREFIXES.items():
        if stem.startswith(prefix):
            return section
    return DEFAULT_SECTION


def published_guides(project: Path) -> dict[Path, Path]:
    """Map every published guide to its page path. ``docs/README.md`` is not one."""

    guides = {}
    for source in sorted((project / "docs").glob("*.md")):
        if source.name == "overview.md":
            guides[source.resolve()] = Path(source.name)
        elif source.name != "README.md":
            guides[source.resolve()] = Path(_section(source.stem)) / source.name
    for source in sorted((project / "docs" / "benchmarks").glob("*.md")):
        name = "index.md" if source.name == "README.md" else source.name
        guides[source.resolve()] = Path("benchmarks") / name
    return guides


def _split_title(source: Path) -> tuple[str, str]:
    """Extract the required leading Markdown title and page body."""

    text = source.read_text(encoding="utf-8")
    first, separator, remainder = text.partition("\n")
    if not separator or not first.startswith("# "):
        msg = f"canonical documentation must start with one H1 title: {source}"
        raise ValueError(msg)
    return first[2:].strip(), remainder.lstrip("\n")


def _summary(body: str) -> str:
    """Return the opening sentences of a guide as plain text for search results."""

    for block in re.split(r"\n\s*\n", body):
        if re.match(r"\s*(#|\||>|<|```|[-*+] |\d+\. |!\[)", block):
            continue
        text = EVIDENCE_LABEL_RE.sub("", " ".join(block.split()))
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
        text = re.sub(r"[`*]", "", text)
        summary = ""
        for sentence in re.split(r"(?<=[.!?]) (?=[A-Z])", text):
            if RECORD_RE.match(sentence):
                continue
            if summary and len(summary) + len(sentence) >= SUMMARY_LENGTH:
                break
            summary = f"{summary} {sentence}".strip()
        if len(summary) > SUMMARY_LENGTH:
            summary = summary[:SUMMARY_LENGTH].rsplit(" ", 1)[0].rstrip(",;:") + "\u2026"
        if summary:
            return summary
    return ""


def site_link(target: str, *, source: Path, project: Path, guides: dict[Path, Path]) -> str:
    """Translate one relative link in a guide for the published site."""

    if target.startswith(HTTP_PREFIXES):
        return target
    path_text, marker, fragment = target.partition("#")
    resolved = (source.parent / path_text).resolve()
    page = guides.get(resolved)
    if page is not None:
        # Starlight publishes directory URLs, not the generated Markdown files.
        # Root-relative URLs also avoid resolving a sibling beneath this page.
        route = page.with_suffix("")
        if route.name == "index":
            route = route.parent
        return f"{SITE_BASE}/{route.as_posix()}/{marker}{fragment}"
    try:
        repository_path = resolved.relative_to(project)
    except ValueError:
        return target
    if not resolved.exists():
        msg = f"broken relative documentation link in {source}: {target}"
        raise ValueError(msg)
    return f"{GITHUB_BLOB}/{repository_path.as_posix()}{marker}{fragment}"


def render(source: Path, *, project: Path, guides: dict[Path, Path]) -> str:
    """Render one guide as Starlight Markdown."""

    title, body = _split_title(source)

    def replace(match: re.Match[str]) -> str:
        target = site_link(match["target"], source=source, project=project, guides=guides)
        return f"{match['prefix']}{target}{match['suffix']}"

    metadata = ["---", f"title: {json.dumps(title)}"]
    if source.name == "overview.md":
        metadata.append(
            "description: Apple Silicon-native atomistic simulation with MLX and Metal."
        )
    elif summary := _summary(body):
        metadata.append(f"description: {json.dumps(summary)}")
    metadata.extend(
        ("---", "", "<!-- Generated by scripts/sync_site_docs.py; do not edit. -->", "", "")
    )
    return "\n".join(metadata) + RELATIVE_LINK_RE.sub(replace, body).rstrip() + "\n"


def main() -> None:
    """Generate the guide pages from a project checkout."""

    parser = argparse.ArgumentParser(description="Render the project guides.")
    parser.add_argument("project", type=Path, help="mlx-atomistic checkout to read")
    project = parser.parse_args().project.resolve()
    guides = published_guides(project)
    if Path("overview.md") not in guides.values():
        parser.error(f"docs/overview.md is missing from {project}")
    pages = {
        CONTENT / page: render(source, project=project, guides=guides)
        for source, page in guides.items()
    }
    updated, removed = write_pages(CONTENT, OWNED, pages)
    print(f"Generated {len(pages)} guide page(s) ({updated} updated, {removed} removed)")


if __name__ == "__main__":
    main()
