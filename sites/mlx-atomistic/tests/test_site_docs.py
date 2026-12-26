"""Regression checks for the scripts that render and check the documentation."""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from check_site import check_links, check_routes, check_search  # noqa: E402
from pages import write_pages  # noqa: E402
from sync_site_docs import _summary, published_guides, render, site_link  # noqa: E402


class FolderTestCase(TestCase):
    """Give each test an empty folder."""

    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()

    def write(self, path, text=""):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        return target


class GuideTests(FolderTestCase):
    def test_guides_are_filed_by_name(self):
        expected = {
            "overview.md": "overview.md",
            "dft-foundations.md": "foundations/dft-foundations.md",
            "dft-scf-core.md": "dft/dft-scf-core.md",
            "md-acceleration.md": "mm/md-acceleration.md",
            "mlmm-explicit-water.md": "project/mlmm-explicit-water.md",
            "production-md.md": "mm/production-md.md",
            "dft-new-guide.md": "dft/dft-new-guide.md",
            "new-guide.md": "project/new-guide.md",
            "benchmarks/README.md": "benchmarks/index.md",
            "benchmarks/md-suite.md": "benchmarks/md-suite.md",
        }
        for name in (*expected, "README.md"):
            self.write(f"docs/{name}")
        guides = published_guides(self.root)
        docs = self.root / "docs"
        filed = {
            source.relative_to(docs).as_posix(): page.as_posix() for source, page in guides.items()
        }
        self.assertEqual(filed, expected)

    def test_sibling_cross_section_index_and_repository_urls(self):
        names = (
            "dft-foundations.md",
            "dft-production-core.md",
            "dft-core-observables.md",
            "benchmarks/README.md",
            "benchmarks/md-suite.md",
        )
        for name in names:
            self.write(f"docs/{name}")
        self.write("src/mlx_atomistic/core.py")
        guides = published_guides(self.root)
        cases = [
            (
                "dft-production-core.md",
                "dft-core-observables.md#density-of-states",
                "/mlx-atomistic/dft/dft-core-observables/#density-of-states",
            ),
            (
                "dft-production-core.md",
                "dft-foundations.md",
                "/mlx-atomistic/foundations/dft-foundations/",
            ),
            ("dft-production-core.md", "benchmarks/README.md", "/mlx-atomistic/benchmarks/"),
            ("benchmarks/README.md", "md-suite.md", "/mlx-atomistic/benchmarks/md-suite/"),
            (
                "dft-production-core.md",
                "../src/mlx_atomistic/core.py#L3",
                "https://github.com/appautomaton/mlx-atomistic/blob/main/src/mlx_atomistic/core.py#L3",
            ),
            ("dft-production-core.md", "https://example.com/", "https://example.com/"),
        ]
        for source, target, expected in cases:
            with self.subTest(source=source, target=target):
                link = site_link(
                    target, source=self.root / "docs" / source, project=self.root, guides=guides
                )
                self.assertEqual(link, expected)

    def test_a_broken_link_or_a_missing_title_stops_the_build(self):
        broken = self.write("docs/dft-a.md", "# A\n\n[gone](./gone.md)\n")
        untitled = self.write("docs/dft-b.md", "Text without a title.\n")
        guides = published_guides(self.root)
        with self.assertRaisesRegex(ValueError, "broken relative documentation link"):
            render(broken, project=self.root, guides=guides)
        with self.assertRaisesRegex(ValueError, "must start with one H1"):
            render(untitled, project=self.root, guides=guides)


    def test_a_guide_is_described_by_its_own_opening(self):
        cases = {
            "Relax `ions` with [ASE](./ase.md). Then stop.\n\nMore.": "Relax ions with ASE. Then stop.",
            "Date: 2026-07-15\n\n## Scope\n\nTimes one step.": "Times one step.",
            "Engine: `reference`. Times one step.": "Times one step.",
            "`source` Times one step.": "Times one step.",
            "| a |\n|---|\n\n- item": "",
        }
        for body, expected in cases.items():
            with self.subTest(body=body):
                self.assertEqual(_summary(body), expected)
        self.assertLessEqual(len(_summary("word " * 100)), 201)


class WritePagesTests(FolderTestCase):
    def test_unchanged_pages_keep_their_time_and_stale_pages_go(self):
        unrelated = self.write("custom/keep.md", "keep me\n")
        pages = {
            self.root / "overview.md": "# Overview\n",
            self.root / "mm" / "page.md": "# Page\n",
            self.root / "benchmarks" / "index.md": "# Benchmarks\n",
        }
        owned = ("overview.md", "mm", "benchmarks")
        self.assertEqual(write_pages(self.root, owned, pages), (3, 0))

        times = {path: path.stat().st_mtime_ns for path in (*pages, unrelated)}
        stale = self.write("mm/stale/orphan.md", "stale\n")
        notes = self.write("mm/notes.txt", "keep notes\n")
        self.assertEqual(write_pages(self.root, owned, pages), (0, 1))
        self.assertFalse(stale.parent.exists())
        self.assertEqual(notes.read_text(encoding="utf-8"), "keep notes\n")
        self.assertEqual({path: path.stat().st_mtime_ns for path in times}, times)

    def test_a_generator_can_own_a_whole_folder(self):
        api = self.root / "api"
        pages = {api / "index.md": "# API\n", api / "core.md": "# Core\n"}
        self.assertEqual(write_pages(api, (".",), pages), (2, 0))
        self.write("api/old/removed.md", "old\n")
        self.assertEqual(write_pages(api, (".",), pages), (0, 1))
        self.assertEqual(sorted(path.name for path in api.iterdir()), ["core.md", "index.md"])

    def test_symlinks_are_refused_before_anything_changes(self):
        outside = self.write("outside.md", "keep outside\n")
        for link in ("site/mm/orphan.md", "site/mm/page.md", "site/mm"):
            with self.subTest(link=link):
                path = self.root / link
                path.parent.mkdir(parents=True, exist_ok=True)
                path.symlink_to(outside if path.suffix else self.root)
                page = self.root / "site" / "mm" / "page.md"
                with self.assertRaisesRegex(RuntimeError, "symlink"):
                    write_pages(self.root / "site", ("mm",), {page: "# Page\n"})
                path.unlink()
                if path.suffix:
                    path.parent.rmdir()
        self.assertEqual(outside.read_text(encoding="utf-8"), "keep outside\n")

    def test_a_page_outside_the_owned_folders_is_refused(self):
        with self.assertRaisesRegex(ValueError, "outside the generated folders"):
            write_pages(self.root, ("mm",), {self.root / "dft" / "page.md": ""})


class BuildCheckTests(FolderTestCase):
    def test_markdown_and_wrongly_nested_links_are_reported(self):
        self.write("dft/forces/index.html", "<h1>Forces</h1>")
        self.write(
            "dft/core/index.html",
            '<a href="./forces.md">broken file link</a>'
            '<a href="./forces/">wrong nesting</a>'
            '<a href="/mlx-atomistic/dft/forces/#next">valid published link</a>'
            '<a href="https://github.com/org/repo/blob/main/README.md">source</a>'
            '<a href="/">organization home</a>',
        )
        self.assertEqual(len(check_links(self.root)), 2)

    def test_every_generated_page_must_be_published(self):
        for name in ("overview.md", "benchmarks/index.md", "api/dft-periodic_scf.md"):
            self.write(f"content/{name}")
        for route in ("overview", "benchmarks"):
            self.write(f"dist/{route}/index.html")
        self.assertEqual(
            check_routes(self.root / "content", self.root / "dist"),
            ["page was not published: api/dft-periodic_scf/"],
        )

    def test_the_search_index_must_cover_every_searchable_page(self):
        self.assertEqual(check_search(self.root), ["the search index is missing"])
        for route in ("a", "b"):
            self.write(f"{route}/index.html", "<main data-pagefind-body></main>")
            self.write(f"pagefind/fragment/{route}.pf_fragment")
        self.write("moved/index.html", "<p>This page moved.</p>")
        entry = {"languages": {"en": {"hash": "en_1", "page_count": 2}}}
        self.write("pagefind/pagefind-entry.json", json.dumps(entry))
        self.write("pagefind/pagefind.en_1.pf_meta")
        self.assertEqual(check_search(self.root), [])
        (self.root / "pagefind/fragment/b.pf_fragment").unlink()
        self.assertEqual(len(check_search(self.root)), 1)
