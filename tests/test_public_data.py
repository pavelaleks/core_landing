"""New database records must survive static generation in every language."""
import importlib.util
import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("core_public_build", ROOT / "tools" / "build_site.py")
BUILD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILD)
PUBLIC = BUILD.public_data


class PublicRecordTests(unittest.TestCase):
    def test_university_rankings_count_published_external_cards_and_known_work_counts(self):
        universities = [{"id": uid, "works_count": n} for uid, n in [("A", 1), ("B", 1), ("C", 0), ("D", None)]]
        card = {"id": "one", "organization_id": "A", "category": "Medicine", "kind": "open", "publication_status": "published"}
        records = [card, card, dict(card, id="two", category="Computer Science"), dict(card, id="three", organization_id="D"),
                   dict(card, id="demo", kind="prep"), dict(card, id="private", publication_status="draft"),
                   dict(card, id="unknown", organization_id="other")]
        result = BUILD.rankings.collect(universities, records, None)
        def positions(rows):
            return [(row["id"], row["value"], row["place"]) for row in rows]
        self.assertEqual(positions(result["works"]), [("A", 1, 1), ("B", 1, 1)])  # no works, no place
        self.assertEqual(positions(result["open"][""]), [("A", 2, 1), ("D", 1, 2)])
        self.assertEqual(positions(result["open"]["Medicine"]), [("A", 1, 1), ("D", 1, 1)])

    def test_rankings_link_to_universities_and_preview_the_first_three_in_all_languages(self):
        BUILD.build()
        def payload(path, limit, up=""):
            page = BUILD.OUT[path].decode("utf-8")
            data = json.loads(re.search(r'<script type="application/json" data-ranking-lists>(.*?)</script>', page, re.S)[1])
            table = re.search(r'<table class="rank-table".*?</table>', page, re.S)[0]
            expected_urls = [up + "organization.html?id=" + quote(row["id"], safe="") for row in data["open"][""][:limit]]
            self.assertEqual(re.findall(r'href="([^"]+)"', table), expected_urls)
            return data
        for prefix in ("", "ru/", "uz/"):
            full = payload(prefix + "rankings.html", 5)
            for path, up in (("researchers.html", ""), ("about/index.html", "../")):
                preview = payload(prefix + path, 3, up)
                self.assertEqual(preview["works"], full["works"][:3])
                self.assertEqual(preview["open"], {key: rows[:3] for key, rows in full["open"].items()})
            home = BUILD.OUT[prefix + "researchers.html"].decode("utf-8")
            about = BUILD.OUT[prefix + "about/index.html"].decode("utf-8")
            basis = BUILD.public_data.tr("en" if not prefix else prefix[:2],
                "Two rankings: by the number of open datasets and by the number of research works.",
                "Два рейтинга: по числу открытых датасетов и по числу научных работ.",
                "Ikki reyting: ochiq maʼlumotlar toʻplamlari soni va ilmiy ishlar soni boʻyicha.")
            self.assertIn(basis, home)
            self.assertNotIn(basis, about)
            self.assertIn('href="researchers.html#rankings"', BUILD.OUT[prefix + "rankings.html"].decode("utf-8"))

    def test_catalog_metrics_count_public_datasets_unique_organizations_and_known_sizes(self):
        rows = [
            {"id": "one", "organization_id": "ORG-A", "publication_status": "published", "record_count": 10},
            {"id": "two", "organization_id": "ORG-A", "publication_status": "published", "record_count": None},
            {"id": "three", "organization_id": "ORG-B", "publication_status": "published", "record_count": 0},
            {"id": "private", "organization_id": "ORG-C", "publication_status": "draft", "record_count": 999},
        ]
        with patch.object(PUBLIC, "SNAPSHOT", {"datasets": rows}):
            self.assertEqual(PUBLIC.catalog_metrics(), {"datasets": 3, "organizations": 2, "records": 10, "sized_datasets": 2})
            for lang in ["en", "ru", "uz"]:
                rendered = PUBLIC.metrics_html(lang)
                self.assertEqual(rendered.count('class="catalog-scale-item"'), 3)
                self.assertNotIn("data-count", rendered)
                self.assertNotIn("999", rendered)
        with patch.object(PUBLIC, "SNAPSHOT", {"datasets": [rows[1]]}):
            self.assertIn('class="catalog-scale-value">—', PUBLIC.metrics_html("ru"))

    def test_source_and_preparation_links_keep_the_existing_organization_id(self):
        row = {"organization_id": "UNI-UZ-0180", "organization": {"name": "University <source>"}, "kind": "prep"}
        for lang in ["en", "ru", "uz"]:
            rendered = PUBLIC.provenance_html(row, lang)
            self.assertIn("organization.html?id=UNI-UZ-0180", rendered)
            self.assertIn("organization.html?id=ORG-CORE", rendered)
            self.assertIn("University &lt;source&gt;", rendered)

    def test_shared_license_is_rendered_in_each_language_without_rewriting_source_licenses(self):
        row = dict(PUBLIC.SNAPSHOT["datasets"][0])
        source_license = row["license"]
        license = {"id": "metadata-only", "version": "1.2", "document_path": "documents/metadata-only.html",
                   "name": {"en": "Metadata only", "ru": "Только метаданные", "uz": "Faqat metamaʼlumotlar"},
                   "description": {"en": "Description only", "ru": "Только описание", "uz": "Faqat tavsif"}}
        row.update(license_id=license["id"], license_info=license)
        for lang in ["en", "ru", "uz"]:
            page = PUBLIC.record_html(row, lang)
            self.assertIn(license["name"][lang], page)
            self.assertIn(license["description"][lang], page)
            self.assertIn(("../" if lang == "en" else "../../") + license["document_path"], page)
        self.assertEqual(PUBLIC.catalog_item(row)["license"], license)
        self.assertEqual(row["license"], source_license)
        shell = PUBLIC.new_dataset_page(row, "", "", "https://example.org/")
        self.assertIn('data-dataset-id="' + row["id"] + '"', shell)
        self.assertIn("assets/dataset-page.js", shell)

    def test_published_user_record_keeps_a_live_shell_and_public_catalog_snapshot(self):
        row = dict(PUBLIC.SNAPSHOT["datasets"][0])
        row.update(id="DS-static-test", kind="dataset", source_url=None,
                   title={"en": "New <dataset>", "ru": "Новый <датасет>", "uz": "Yangi toʻplam"},
                   description={"ru": "Текст <script>alert(1)</script>"}, organization={"id": "ORG-example", "name": "Example"},
                   usage_terms={"ru": "Указывайте источник"}, token_count=0, tokenizer="example@1", token_method="calculated", token_material="text", data_version="1")
        snapshot = {"version": 1, "datasets": [row], "usage": []}
        with patch.object(PUBLIC, "SNAPSHOT", snapshot), patch.dict(PUBLIC.RECORDS, {row["id"]: row}, clear=True):
            BUILD.build()
            for language, prefix in [("en", ""), ("ru", "ru/"), ("uz", "uz/")]:
                html = BUILD.OUT[prefix + "datasets/DS-static-test.html"].decode("utf-8")
                self.assertIn('data-dataset-id="DS-static-test"', html)
                self.assertIn('data-static-lang="' + language + '"', html)
                self.assertNotIn(PUBLIC.esc(row["title"][language]), html)
                self.assertNotIn("<script>alert(1)</script>", html)
                self.assertIn("DS-static-test", BUILD.OUT["sitemap.xml"].decode("utf-8"))
            self.assertIn("DS-static-test", BUILD.OUT["assets/catalog-index.js"].decode("utf-8"))
            self.assertIn("DS-static-test", BUILD.OUT["api/v0/public-catalog.json"].decode("utf-8"))

    def test_card_shows_only_available_sections_and_keeps_access_terms(self):
        row = dict(PUBLIC.SNAPSHOT["datasets"][0])
        row.update(id="card-test", kind="dataset", token_count=None, source_url="https://example.org/source",
                   links=[{"type": "data", "url": "https://example.org/files"}, {"type": "code", "url": "https://example.org/code"}])
        row["license_id"] = "metadata-only"
        page = PUBLIC.record_html(row, "ru")
        self.assertNotIn('id="sheet-data"', page)
        self.assertNotIn('id="sheet-api"', page)
        self.assertNotIn("https://example.org/files", page)
        self.assertIn("https://example.org/code", page)
        row.update(license_id="open-cc-by-4-0", token_count=0, tokenizer="test-v1")
        page = PUBLIC.record_html(row, "ru")
        self.assertIn('<dt>Количество токенов</dt><dd>0</dd>', page)
        self.assertIn('class="sheet-primary" href="https://example.org/files"', page)
        self.assertIn('href="https://example.org/source"', page)

    def test_compact_catalog_preserves_release_fields_without_using_import_dates_as_publication(self):
        row = dict(PUBLIC.SNAPSHOT["datasets"][0])
        row.update(published_at="2026-11-24T11:00:00+00:00", updated_at="2026-12-01T22:00:00+00:00", data_version="2.1")
        item = PUBLIC.catalog_item(row)
        self.assertEqual(item["publishedAt"], row["published_at"])
        self.assertEqual(item["updatedAt"], row["updated_at"])
        self.assertEqual(item["dataVersion"], "2.1")
        row.pop("published_at")
        row.update(created_at="1999-01-01T00:00:00Z", data_version=None)
        unknown = PUBLIC.catalog_item(row)
        self.assertIsNone(unknown["publishedAt"])
        self.assertIsNone(unknown["dataVersion"])
        self.assertEqual(unknown["updatedAt"], row["updated_at"])
        self.assertNotIn("created_at", unknown)

    def test_release_metadata_uses_utc_dates_and_escapes_the_current_version_in_each_language(self):
        row = dict(PUBLIC.SNAPSHOT["datasets"][0])
        row.update(published_at="2026-11-24T00:30:00+03:00", updated_at="2026-11-30T23:30:00-03:00",
                   publication_year=2020, data_version='<v2&"new">', token_count=12)
        for language in ["en", "ru", "uz"]:
            with self.subTest(language=language):
                page = PUBLIC.record_html(row, language)
                published = "2026-11-23" if language == "en" else "23.11.2026"
                updated = "2026-12-01" if language == "en" else "01.12.2026"
                self.assertIn('<time datetime="2026-11-23">' + published + '</time>', page)
                self.assertIn('<time datetime="2026-12-01">' + updated + '</time>', page)
                self.assertIn('class="dataset-release-version">&lt;v2&amp;&quot;new&quot;&gt;</span>', page)
                self.assertEqual(page.count('class="dataset-release-version"'), 1)
                self.assertNotIn('<v2&"new">', page)
                self.assertNotIn(PUBLIC.tr(language, "Source publication", "Публикация источника", "Manba nashri"), page)
                self.assertNotIn('<dt>' + PUBLIC.tr(language, "Version", "Версия", "Versiya") + '</dt>', page)

    def test_unknown_release_dates_use_only_a_known_source_year_and_do_not_invent_dates(self):
        row = {"published_at": None, "created_at": "1999-01-01T00:00:00Z", "updated_at": "2026-02-31T12:00:00Z", "publication_year": 2020}
        for language in ["en", "ru", "uz"]:
            source = PUBLIC.tr(language, "Source publication", "Публикация источника", "Manba nashri")
            for value in [None, "", "bad date", "2026-02-30"]:
                with self.subTest(language=language, date=value):
                    result = PUBLIC.release_metadata_html(dict(row, published_at=value), language)
                    self.assertIn(source + " 2020", result)
                    self.assertNotIn("1999", result)
                    self.assertNotIn("<time", result)
                    self.assertNotIn("Версия", result)
            self.assertEqual(PUBLIC.release_metadata_html({"created_at": row["created_at"]}, language), "")

    def test_release_date_format_is_strict_and_keeps_date_only_and_unzoned_timestamps_in_utc(self):
        for language in ["en", "ru", "uz"]:
            expected = "2024-02-29" if language == "en" else "29.02.2024"
            self.assertEqual(PUBLIC.format_dataset_date("2024-02-29", language), expected)
            self.assertEqual(PUBLIC.format_dataset_date("2024-02-29 23:59:59", language), expected)
            for value in [None, 2026, "2026-02-29", "2026-11-24T24:00:00Z", "2026-11-24T10:60:00Z", "2026-11-24T10:00:60Z"]:
                with self.subTest(language=language, value=value):
                    self.assertEqual(PUBLIC.format_dataset_date(value, language), "")

    def test_base_and_region_cards_include_the_same_release_metadata(self):
        dataset = BUILD.CAT[0]
        values = {"published_at": "2026-12-01T00:00:00Z", "updated_at": "2026-12-08T23:00:00Z", "data_version": "2.5"}
        base = dict(PUBLIC.RECORDS[dataset["id"]], **values)
        region = dict(PUBLIC.RECORDS["regions"], **values)
        source = (ROOT / "src" / "regions.html").read_text(encoding="utf-8")
        with patch.dict(PUBLIC.RECORDS, {dataset["id"]: base, "regions": region}):
            for language in ["en", "ru", "uz"]:
                match = re.search(r"<!--CORE_REGION_CARD-->(.*?)<!--/CORE_REGION_CARD-->", BUILD.localize(source, language), re.S)
                for page in [BUILD.base_details(dataset, language), BUILD.region_card(match, language)]:
                    with self.subTest(language=language):
                        self.assertIn(PUBLIC.release_metadata_html(base, language), page)
                        self.assertEqual(page.count('class="dataset-release"'), 1)

    def test_release_combines_publication_and_card_update_on_the_same_utc_day(self):
        row = {"published_at": "2026-12-09T01:00:00+03:00", "updated_at": "2026-12-08T23:30:00Z", "data_version": "2.0"}
        for language in ["en", "ru", "uz"]:
            result = PUBLIC.release_metadata_html(row, language)
            label = PUBLIC.tr(language, "Card published and updated", "Публикация и обновление карточки", "Karta eʼlon qilingan va yangilangan")
            self.assertIn(label, result)
            self.assertEqual(result.count("<time "), 1)
            self.assertIn('datetime="2026-12-08"', result)
            self.assertIn('class="dataset-release-version">2.0', result)

    def test_release_keeps_first_publication_and_card_update_on_different_utc_days(self):
        row = {"published_at": "2026-12-09T00:30:00+03:00", "updated_at": "2026-12-09T00:30:00-03:00"}
        for language in ["en", "ru", "uz"]:
            result = PUBLIC.release_metadata_html(row, language)
            self.assertIn(PUBLIC.tr(language, "First published in CORE", "Впервые в CORE", "COREʼda ilk nashr"), result)
            self.assertIn(PUBLIC.tr(language, "Card updated", "Карточка обновлена", "Karta yangilangan"), result)
            self.assertEqual(result.count("<time "), 2)
            self.assertIn('datetime="2026-12-08"', result)
            self.assertIn('datetime="2026-12-09"', result)

    def test_core_passport_distinguishes_data_update_from_card_update_without_duplicate_version(self):
        for dataset in BUILD.CAT:
            record = dict(PUBLIC.RECORDS[dataset["id"]], published_at="2026-12-01T10:00:00Z", updated_at="2026-12-09T10:00:00Z", data_version=dataset["version"])
            data = dict(dataset, updated="2026-11-07T01:30:00+03:00")
            with patch.dict(PUBLIC.RECORDS, {dataset["id"]: record}):
                for language in ["en", "ru", "uz"]:
                    with self.subTest(dataset=dataset["slug"], language=language):
                        page = BUILD.base_details(data, language)
                        passport = re.search(r'<div class="sheet-body" id="sheet-passport">(.*?)</div></details>', page, re.S)[1]
                        label = PUBLIC.tr(language, "Data updated", "Данные обновлены", "Maʼlumotlar yangilangan")
                        value = "2026-11-06" if language == "en" else "06.11.2026"
                        self.assertIn('<dt>' + label + '</dt><dd>' + value + '</dd>', passport)
                        self.assertNotIn('<dt>' + PUBLIC.tr(language, "Version", "Версия", "Versiya") + '</dt>', passport)
                        self.assertNotIn('"sheet-facts"><span>v' + dataset["version"], page)
                        self.assertNotIn('<span>v' + dataset["version"] + '</span>', page)
                        self.assertEqual(page.count('class="dataset-release-version"'), 1)
                        self.assertIn(PUBLIC.tr(language, "Card updated", "Карточка обновлена", "Karta yangilangan"), page)

    def test_base_cards_distinguish_full_registry_and_public_samples(self):
        for ds in BUILD.CAT:
            with self.subTest(dataset=ds["slug"]):
                page = BUILD.base_details(ds, "ru")
                section_ids = [page.index('id="sheet-' + name + '"') for name in ("data", "passport", "access", "api")]
                self.assertEqual(section_ids, sorted(section_ids))
                self.assertEqual(page.count('class="sheet-section" open'), 1)
                self.assertIn("Весь справочник" if ds["slug"] == "universities" else "Открытый образец", page)
                self.assertIn('href="../api/v0/datasets/' + ds["slug"] + '/sample.json"', page)


if __name__ == "__main__":
    unittest.main()
