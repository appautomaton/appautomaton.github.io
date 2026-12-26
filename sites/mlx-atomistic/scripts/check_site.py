#!/usr/bin/env python
"""Check that a documentation build is complete before it is assembled.

    python scripts/check_site.py
"""

from __future__ import annotations

import json
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from pages import CONTENT

DIST = Path(__file__).resolve().parent.parent / "site" / "dist"
SITE = "https://appautomaton.com/mlx-atomistic/"


class LinkParser(HTMLParser):
    """Collect anchor destinations without interpreting scripts or examples."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            self.links.extend(value for key, value in attrs if key == "href" and value)


def check_links(dist: Path) -> list[str]:
    """Return internal links whose destinations are absent from the build."""

    pages = sorted(dist.rglob("*.html"))
    if not pages:
        return [f"no HTML pages found in {dist}"]
    failures = []
    site = urlsplit(SITE)
    for page in pages:
        relative = page.relative_to(dist).as_posix()
        page_url = SITE + relative.removesuffix("index.html")
        parser = LinkParser()
        parser.feed(page.read_text(encoding="utf-8"))
        for href in sorted(set(parser.links)):
            destination = urlsplit(urljoin(page_url, href))
            if destination.netloc != site.netloc:
                continue
            if not destination.path.startswith(site.path):
                continue
            route = unquote(destination.path.removeprefix(site.path))
            target = dist / route
            if not target.is_file() and not (target / "index.html").is_file():
                failures.append(f"broken link in {relative}: {href}")
    return failures


def check_routes(content: Path, dist: Path) -> list[str]:
    """Return generated Markdown pages that the build did not publish."""

    sources = sorted(content.rglob("*.md"))
    if not sources:
        return [f"no generated pages found in {content}"]
    failures = []
    for source in sources:
        route = source.relative_to(content).with_suffix("")
        if route.name == "index":
            route = route.parent
        if not (dist / route / "index.html").is_file():
            failures.append(f"page was not published: {route.as_posix()}/")
    return failures


def check_search(dist: Path) -> list[str]:
    """Return gaps between the searchable pages and the Pagefind index."""

    pagefind = dist / "pagefind"
    entry = pagefind / "pagefind-entry.json"
    if not entry.is_file():
        return ["the search index is missing"]
    languages = json.loads(entry.read_text(encoding="utf-8"))["languages"]
    failures = [
        f"search metadata is missing for {name}"
        for name, language in languages.items()
        if not (pagefind / f"pagefind.{language['hash']}.pf_meta").is_file()
    ]
    pages = sum(
        "data-pagefind-body" in page.read_text(encoding="utf-8") for page in dist.rglob("*.html")
    )
    indexed = sum(language["page_count"] for language in languages.values())
    fragments = sum(1 for _ in pagefind.glob("fragment/*.pf_fragment"))
    if not pages or not pages == indexed == fragments:
        failures.append(
            f"search covers {indexed} pages with {fragments} fragments, "
            f"but the build has {pages} searchable pages"
        )
    return failures


def main() -> int:
    """Report every problem in the build and fail when there is one."""

    failures = [*check_links(DIST), *check_routes(CONTENT, DIST), *check_search(DIST)]
    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print("Every generated page is published, linked and searchable")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
