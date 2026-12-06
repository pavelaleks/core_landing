"""Native module versions must work under language and GitHub Pages prefixes."""
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import unittest
import uuid
from html.parser import HTMLParser
from unittest.mock import patch


PROJECT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("core_site_build", PROJECT / "tools" / "build_site.py")
BUILD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILD)


class ModuleVersionTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.gettempdir()) / ("core-module-versions-" + uuid.uuid4().hex)
        self.root.mkdir()
        self.original_root = BUILD.ROOT
        BUILD.ROOT = str(self.root)
        (self.root / "assets" / "js" / "pages").mkdir(parents=True)
        (self.root / "app").mkdir()
        (self.root / "assets" / "catalog-page.js").write_text(
            'import "./js/pages/catalog.js";', encoding="utf-8"
        )
        (self.root / "assets" / "js" / "pages" / "catalog.js").write_text(
            "export const version = 1;", encoding="utf-8"
        )
        (self.root / "app" / "app.js").write_text(
            'import "../assets/js/pages/catalog.js";', encoding="utf-8"
        )
        (self.root / "assets" / "account-session.js").write_text(
            'import "./js/pages/catalog.js";', encoding="utf-8"
        )

    def tearDown(self):
        BUILD.ROOT = self.original_root
        self.assertEqual(self.root.resolve().parent, Path(tempfile.gettempdir()).resolve())
        self.assertTrue(self.root.name.startswith("core-module-versions-"))
        shutil.rmtree(self.root)

    def mapping(self, html):
        match = re.search(r'<script type="importmap" data-core-modules>(.*?)</script>', html)
        return json.loads(match.group(1))["imports"]

    def test_language_paths_and_repeated_builds(self):
        html = '<main>Каталог</main>\n<script type="module" src="../assets/catalog-page.js"></script>'
        output = BUILD.version_modules(html, "ru")
        self.assertIn("../assets/js/pages/catalog.js", self.mapping(output))
        self.assertEqual(BUILD.version_modules(output, "ru"), output)
        self.assertEqual(output.count("data-core-modules"), 1)
        self.assertIn("<main>Каталог</main>", output)

    def test_dependency_edit_changes_import_url_with_an_unchanged_entry(self):
        html = '<script type="module" src="assets/catalog-page.js"></script>'
        first = BUILD.version_modules(html, "")
        (self.root / "assets" / "js" / "pages" / "catalog.js").write_text(
            "export const version = 2;", encoding="utf-8"
        )
        second = BUILD.version_modules(first, "")
        key = "./assets/js/pages/catalog.js"
        self.assertNotEqual(self.mapping(first)[key], self.mapping(second)[key])
        self.assertEqual(
            re.search(r'<script type="module" src="([^"]+)"', first).group(1),
            re.search(r'<script type="module" src="([^"]+)"', second).group(1),
        )

    def test_cabinet_entry_and_existing_vendor_import_maps(self):
        vendor = '<script type="importmap">{"imports":{"three":"https://example.test/three.js"}}</script>'
        html = vendor + '\n<script type="module" src="app.js?v=old"></script>'
        output = BUILD.version_modules(html, "app")
        self.assertIn(vendor, output)
        self.assertIn("../assets/js/pages/catalog.js", self.mapping(output))
        self.assertNotIn("app.js?v=old", output)

    def test_auth_bootstrap_and_catalog_entries_share_one_map(self):
        html = '<script type="module" src="../assets/catalog-page.js"></script>\n' + \
               '<script type="module" src="../assets/account-session.js"></script>'
        output = BUILD.version_modules(html, "ru")
        self.assertEqual(output.count("data-core-modules"), 1)
        self.assertRegex(output, r'catalog-page\.js\?v=[a-f0-9]{8}')
        self.assertRegex(output, r'account-session\.js\?v=[a-f0-9]{8}')
        self.assertEqual(BUILD.version_modules(output, "ru"), output)

    def test_auth_bootstrap_resolves_on_dataset_pages(self):
        html = '<script type="module" src="../../assets/account-session.js"></script>'
        output = BUILD.version_modules(html, "ru/datasets")
        self.assertIn("../../assets/js/pages/catalog.js", self.mapping(output))
        self.assertRegex(output, r'account-session\.js\?v=[a-f0-9]{8}')


class DocumentBuildTests(unittest.TestCase):
    def tearDown(self):
        BUILD.OUT.clear()
        BUILD._VER.clear()

    def test_every_source_clause_and_placeholder_survives_html_rendering(self):
        class Text(HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.parts = []

            def handle_data(self, value):
                self.parts.append(value)

        normalize = lambda value: " ".join(value.split())
        for source in BUILD.LEGAL_DOCUMENTS.values():
            content = (PROJECT / "data-src/documents" / source).read_text(encoding="utf-8")
            parsed = Text()
            parsed.feed(BUILD.document_markdown(content))
            rendered = normalize("".join(parsed.parts))
            for line in content.splitlines():
                line = re.sub(r"^(?:#{1,3}|>|-)\s+", "", line).strip()
                if not line or re.fullmatch(r"\|[\s:|\-]+\|", line):
                    continue
                line = re.sub(r"\[([^\]]+)\]\([^\s)]+\)", r"\1", line).replace("**", "")
                for segment in line.strip("|").split("|"):
                    self.assertIn(normalize(segment), rendered, source + ": " + segment)

    def test_document_downloads_match_sources_and_legal_links_remain_intact(self):
        BUILD.build_legal_documents()
        for slug, source in BUILD.LEGAL_DOCUMENTS.items():
            raw = (PROJECT / "data-src/documents" / source).read_bytes()
            self.assertEqual(BUILD.OUT["documents/files/" + source], raw)
            page = BUILD.OUT["documents/" + slug + ".html"].decode("utf-8")
            self.assertEqual(page.count("<h1>"), 1)
            self.assertIn('lang="ru"', page)
            self.assertIn('href="../ru/documents.html"', page)
            self.assertNotIn("{{", page)
        agreement = BUILD.OUT["documents/data-use-agreement.html"].decode("utf-8")
        self.assertIn('<th scope="col">Согласованные условия</th>', agreement)
        cc = BUILD.OUT["documents/open-cc-by-4-0.html"].decode("utf-8")
        self.assertIn('href="https://creativecommons.org/licenses/by/4.0/legalcode.ru#s6"', cc)

    def test_footer_routes_and_document_language_labels_work_in_all_site_languages(self):
        BUILD.build()
        for lang in BUILD.LANGS:
            prefix = "" if lang == "en" else lang + "/"
            hub = BUILD.OUT[prefix + "documents.html"].decode("utf-8")
            up = "" if lang == "en" else "../"
            for slug in BUILD.LEGAL_DOCUMENTS:
                self.assertIn('href="' + up + 'documents/' + slug + '.html"', hub)
            self.assertIn('href="' + up + 'privacy.html"', hub)
            self.assertIn('class="document-meta"', hub)
            for path in ["index.html", "catalog.html", "datasets/universities.html"]:
                page = BUILD.OUT[prefix + path].decode("utf-8")
                header = re.search(r'<header\b.*?</header>', page, re.S).group()
                footer = re.search(r'<footer\b.*?</footer>', page, re.S).group()
                self.assertNotIn('href="documents.html"', header)
                self.assertNotIn('href="../documents.html"', header)
                link = 'href="../documents.html"' if path.startswith("datasets/") else 'href="documents.html"'
                self.assertIn(link, footer)
                self.assertNotIn('class="foot-documents"', footer)
                self.assertEqual(re.findall(r'<a href="([^"]+)" data-ru="Конфиденциальность">', footer), [link[6:-1]])

    def test_document_markup_is_escaped_and_unsupported_link_schemes_fail(self):
        self.assertIn("&lt;script&gt;", BUILD.document_markdown("<script>alert(1)</script>"))
        with self.assertRaises(ValueError):
            BUILD.document_inline("[link](javascript:alert)")


class LandingBuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        BUILD.build()
        cls.pages = {path: data.decode("utf-8") for path, data in BUILD.OUT.items() if path.endswith((".html", ".xml"))}
        BUILD.OUT.clear()
        BUILD._VER.clear()

    def test_saved_landing_keeps_sections_and_processed_dynamic_fragments(self):
        for lang in BUILD.LANGS:
            path = "about/index.html" if lang == "en" else lang + "/about/index.html"
            page = self.pages[path]
            for section in ("how-it-works", "catalog-preview", "applications", "digests", "contact", "participate", "resources", "faq"):
                self.assertIn('id="' + section + '"', page, path + ": " + section)
            self.assertIn('id="rankings"', page, path)
            self.assertIn('id="join-core-title"', page, path)
            self.assertGreaterEqual(page.count("data-quick-contact"), 2, path)
            for marker in ("CORE_START_REPEAT", "CORE_RANKINGS_PREVIEW", "CORE_DIGEST_PREVIEW", "CORE_CATALOG_METRICS"):
                self.assertNotIn(marker, page, path + ": " + marker)

    def test_home_and_saved_landing_have_independent_localized_metadata_and_urls(self):
        sitemap = self.pages["sitemap.xml"]
        for path in ("index.html", "about/index.html"):
            for lang in BUILD.LANGS:
                built_path = path if lang == "en" else lang + "/" + path
                page = self.pages[built_path]
                url = BUILD.page_url(lang, path)
                meta = BUILD.META[path]
                self.assertIn('<title>' + BUILD.esc(meta["title"][lang]) + '</title>', page, built_path)
                self.assertIn('<meta property="og:title" content="' + BUILD.esc(meta["title"][lang]) + '">', page, built_path)
                self.assertIn('<link rel="canonical" href="' + url + '">', page, built_path)
                self.assertIn('<meta property="og:url" content="' + url + '">', page, built_path)
                self.assertIn('<loc>' + url + '</loc>', sitemap, built_path)
                for alternate in BUILD.LANGS:
                    self.assertIn('hreflang="' + alternate + '" href="' + BUILD.page_url(alternate, path) + '"', page, built_path)
        self.assertNotEqual(BUILD.META["index.html"]["title"], BUILD.META["about/index.html"]["title"])
        saved_ru = self.pages["ru/about/index.html"]
        self.assertIn('data-lang="en" href="../../about/"', saved_ru)
        self.assertIn('data-lang="ru" href="./"', saved_ru)
        self.assertIn('data-lang="uz" href="../../uz/about/"', saved_ru)

    def test_about_resolves_assets_site_links_and_local_sections_at_directory_depth(self):
        for prefix, resource_prefix in (("", "../"), ("ru/", "../../"), ("uz/", "../../")):
            page = self.pages[prefix + "about/index.html"]
            self.assertIn('href="' + resource_prefix + 'assets/styles.css?v=', page)
            self.assertIn('src="' + resource_prefix + 'assets/account-session.js?v=', page)
            self.assertIn('href="../catalog.html"', page)
            self.assertIn('href="../index.html"', page)
            self.assertIn('href="../rankings.html"', page)
            self.assertIn('href="#how-it-works"', page)
            self.assertIn('href="#digests"', page)
            self.assertIn('href="#contact"', page)

    def test_legacy_landing_aliases_redirect_without_duplicate_content_and_keep_query_and_hash(self):
        sitemap = self.pages["sitemap.xml"]
        for lang in BUILD.LANGS:
            prefix = "" if lang == "en" else lang + "/"
            path = prefix + "landing-2.html"
            alias = self.pages[path]
            self.assertIn('<meta name="robots" content="noindex">', alias)
            self.assertIn('location.replace("about/" + location.search + location.hash)', alias)
            self.assertIn('href="' + BUILD.page_url(lang, "about/index.html") + '"', alias)
            self.assertNotIn("<main", alias)
            self.assertNotIn("<loc>" + BUILD.BASE + path + "</loc>", sitemap)


class BuildLineEndingTests(unittest.TestCase):
    def test_windows_and_linux_text_assets_generate_identical_files(self):
        real_open = open

        def build_with_line_endings(newline):
            def asset_open(file, mode="r", *args, **kwargs):
                with real_open(file, mode, *args, **kwargs) as source:
                    data = source.read()
                text_asset = isinstance(file, (str, os.PathLike)) and Path(file).suffix in (".js", ".css")
                if "b" in mode:
                    if text_asset:
                        data = data.replace(b"\r\n", b"\n").replace(b"\n", newline)
                    return io.BytesIO(data)
                return io.StringIO(data)

            BUILD._VER.clear()
            with patch("builtins.open", asset_open):
                BUILD.build()
            return dict(BUILD.OUT)

        try:
            linux = build_with_line_endings(b"\n")
            windows = build_with_line_endings(b"\r\n")
            different = sorted(path for path in linux if linux[path] != windows[path])
            self.assertEqual(different, [], "Generated files depend on CSS/JavaScript line endings")
        finally:
            BUILD._VER.clear()
            BUILD.OUT.clear()


if __name__ == "__main__":
    unittest.main()
