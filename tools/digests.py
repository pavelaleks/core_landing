"""Editorial editions from public records, without an extra database or scheduler."""
import json
import os
from pathlib import Path
from public_data import ROOT, RECORDS, local, tr, esc, safe_url, dataset_path

SOURCE = json.loads(Path(ROOT, "data-src", "digests.json").read_text(encoding="utf-8"))

# Datasets the daily DataCite harvest added to the catalog (tools/harvest_datacite.py --write).
AUTO_PATH = Path(ROOT, "data-src", "digest-auto.json")
MONTHS = {
    "en": "January February March April May June July August September October November December".split(),
    "ru": "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(),
    "uz": "yanvar fevral mart aprel may iyun iyul avgust sentyabr oktyabr noyabr dekabr".split(),
}


def auto_editions():
    """One edition per month: open datasets found by the harvest, newest first."""
    if not AUTO_PATH.exists():
        return []
    added = json.loads(AUTO_PATH.read_text(encoding="utf-8")).get("added", [])
    months = {}
    for item in added:
        months.setdefault(item["date"][:7], []).append(item)
    editions = []
    for month, items in months.items():
        year, number = int(month[:4]), int(month[5:7])
        ids = [i["id"] for i in sorted(items, key=lambda i: i["date"], reverse=True)]
        name = {lang: MONTHS[lang][number - 1] + " " + str(year) for lang in MONTHS}
        n = len(ids)
        editions.append({
            "id": "new-" + month, "date": max(i["date"] for i in items), "datasets": ids, "auto": True,
            "title": {"en": "New open datasets: " + name["en"], "ru": "Новые открытые наборы: " + name["ru"], "uz": "Yangi ochiq toʻplamlar: " + name["uz"]},
            "summary": {"en": "%d open datasets by researchers of Central Asian universities, found this month in Zenodo, Mendeley Data, GBIF and other data repositories." % n,
                        "ru": "Открытых наборов от учёных вузов Центральной Азии, найденных за месяц в Zenodo, Mendeley Data, GBIF и других хранилищах: %d." % n,
                        "uz": "Oy davomida Zenodo, Mendeley Data, GBIF va boshqa omborlarda topilgan Markaziy Osiyo universitetlari olimlarining ochiq toʻplamlari: %d ta." % n},
            "note": {"en": "Found automatically through DataCite by the affiliation of at least one author. Terms of use are those of the source.",
                     "ru": "Найдены автоматически через DataCite по аффилиации хотя бы одного автора. Условия использования — как в источнике.",
                     "uz": "DataCite orqali kamida bitta muallifning affiliyatsiyasi boʻyicha avtomatik topilgan. Foydalanish shartlari — manbadagidek."},
        })
    return editions


def all_editions():
    return sorted(auto_editions() + SOURCE["editions"], key=lambda e: e["date"], reverse=True)


def render(lang, preview=False):
    parts = []
    for edition in all_editions():
        heading = esc(local(edition["title"], lang))
        summary = esc(local(edition["summary"], lang))
        if preview:
            parts.append('<article class="card digest-preview"><p class="small muted">%s</p><h3>%s</h3><p>%s</p><a class="btn btn-ghost btn-sm" href="digests.html#%s">%s</a></article>' % (esc(edition["date"]), heading, summary, esc(edition["id"]), tr(lang, "Read the selection", "Открыть подборку", "Tanlovni oʻqish")))
            continue
        rows = []
        for dataset_id in edition["datasets"]:
            record = RECORDS.get(dataset_id)
            if record is None:
                continue  # Unpublished records do not enter the next static edition.
            source = dataset_path(record)
            if source.startswith(("http:", "https:")) and not safe_url(source):
                continue
            organization = record.get("organization") or {}
            org = organization.get("name_" + lang) or organization.get("name") or ""
            rows.append('<li><a href="%s"%s>%s</a><p class="small muted">%s · %s</p></li>' % (
                esc(source), ' target="_blank" rel="noopener"' if safe_url(source) else "", esc(local(record["title"], lang)), esc(org), esc(record["license"] or tr(lang, "License not specified", "Лицензия не указана", "Litsenziya koʻrsatilmagan"))))
        parts.append('<article class="card digest-edition" id="%s"><p class="small muted">%s · %s: %s</p><h2>%s</h2><p class="lead">%s</p><ul class="digest-records">%s</ul><p class="note">%s</p></article>' % (
            esc(edition["id"]), esc(edition["date"]), tr(lang, "Source snapshot", "Срез источников", "Manbalar holati"), esc(edition["date"] if edition.get("auto") else SOURCE["source_checked"]), heading, summary, "".join(rows), esc(local(edition["note"], lang))))
    return ('<div class="digest-previews">' + "".join(parts) + '</div>') if preview else "".join(parts)
