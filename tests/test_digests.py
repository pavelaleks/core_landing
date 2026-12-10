"""Digests: the log of new datasets, living editions and the monthly edition by field."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import digest_log  # noqa: E402
import digests  # noqa: E402


class DigestLogTests(unittest.TestCase):
    def test_first_run_only_records_what_is_known(self):
        log, fresh = digest_log.update(["a", "b"], {}, "2026-12-10")
        self.assertEqual(fresh, [])
        self.assertEqual(log, {"checked": "2026-12-10", "known": ["a", "b"], "added": []})

    def test_new_ids_get_the_day_and_republished_ones_do_not(self):
        log = {"known": ["a", "b"], "added": []}
        log, fresh = digest_log.update(["a", "c"], log, "2026-12-11")  # b unpublished, c new
        self.assertEqual(fresh, ["c"])
        log, fresh = digest_log.update(["a", "b", "c"], log, "2026-12-12")  # b is back: not new
        self.assertEqual(fresh, [])
        self.assertEqual(log["added"], [{"id": "c", "date": "2026-12-11"}])

    def test_old_harvest_log_without_known_keeps_its_entries(self):
        log, fresh = digest_log.update(["a", "x"], {"added": [{"id": "x", "date": "2026-11-30"}]}, "2026-12-10")
        self.assertEqual(fresh, [])
        self.assertEqual(log["added"], [{"id": "x", "date": "2026-11-30"}])


def published_ids(n):
    return sorted(digests._vectors())[:n]


class DigestEditionTests(unittest.TestCase):
    def setUp(self):
        for cached in (digests._log_file, digests._all):
            cached.cache_clear()

    tearDown = setUp

    def test_monthly_edition_groups_new_datasets_by_field_with_similar_ones(self):
        ids = published_ids(5)
        log = tuple((key, "2026-12-%02d" % (i + 1)) for i, key in enumerate(ids))
        with patch.object(digests, "_log", lambda: log):
            edition = next(e for e in digests.monthly() if e["id"] == "new-2026-12")
        self.assertEqual(sorted(edition["datasets"]), ids)
        self.assertEqual(edition["date"], "2026-12-05")
        for section in edition["sections"]:
            fields = {digests.RECORDS[k].get("category") or "" for k in section["datasets"]}
            self.assertEqual(fields, {section["field"]})
            self.assertFalse(set(section["similar"]) & set(ids), "similar ones are older datasets")
            self.assertLessEqual(len(section["similar"]), digests.SIMILAR_MAX)
        self.assertTrue(any(section["similar"] for section in edition["sections"]))

    def test_living_edition_keeps_pinned_first_and_adds_nearest(self):
        source = next(e for e in digests.SOURCE["editions"] if e.get("query"))
        edition = digests.living(source)
        pinned = [k for k in source["datasets"] if digests._publishable(k)]
        self.assertEqual(edition["datasets"][:len(pinned)], pinned)
        self.assertGreater(len(edition["datasets"]), len(pinned))
        self.assertLessEqual(len(edition["datasets"]), max(digests.LIVING_MAX, len(pinned)))
        self.assertEqual(len(set(edition["datasets"])), len(edition["datasets"]))

    def test_new_dataset_in_a_living_edition_is_marked_and_moves_its_date(self):
        source = next(e for e in digests.SOURCE["editions"] if e.get("query"))
        added = digests.living(source)["datasets"][-1]
        log = ((added, "2026-12-20"),)
        with patch.object(digests, "_log", lambda: log):
            self.assertEqual(digests.living(source)["date"], "2026-12-20")
            page = digests.render("ru")
        self.assertIn('<span class="digest-new">новое</span>', page)
        self.assertIn("Новое в каталоге: декабрь 2026", page)
        self.assertIn("Похожие, уже в каталоге", page)

    def test_freshness_counts_30_days_before_the_check_and_links_the_month(self):
        ids = published_ids(3)
        log = {"checked": "2026-12-10", "added": [{"id": ids[0], "date": "2026-11-05"}, {"id": ids[1], "date": "2026-11-20"}, {"id": ids[2], "date": "2026-12-09"}]}
        with patch.object(digests, "_log_file", lambda: log):
            fresh = digests.freshness()
            line = digests.status_line("ru")
        self.assertEqual(fresh, {"checked": "2026-12-10", "new": 2, "anchor": "new-2026-12"})
        self.assertIn("Каталог проверен 10.12.2026", line)
        self.assertIn('href="#new-2026-12"', line)

    def test_no_check_yet_shows_no_status(self):
        with patch.object(digests, "_log_file", lambda: {}):
            self.assertEqual(digests.status_line("en"), "")

    def test_preview_shows_at_most_three_editions(self):
        self.assertLessEqual(digests.render("en", preview=True).count("digest-preview\""), digests.PREVIEW_MAX)


if __name__ == "__main__":
    unittest.main()
