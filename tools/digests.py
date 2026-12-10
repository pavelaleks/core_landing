"""Digest editions from public records, refreshed by every build without an extra database or scheduler.

Three kinds of editions:
- editorial: data-src/digests.json, a fixed list of datasets;
- living: an editorial edition with a "query"; its datasets are pinned and the build adds the
  published datasets nearest to the query by meaning (BGE-M3 vectors, tools/embed_catalog.py);
- monthly: datasets that appeared in the public snapshot that month (data-src/digest-auto.json,
  tools/digest_log.py), grouped by field, each field with similar datasets already in the catalog.
"""
import datetime
import functools
import json
import struct
from pathlib import Path

import embed_catalog
import rankings
from public_data import ROOT, RECORDS, local, tr, esc, safe_url, dataset_path, format_dataset_date

SOURCE = json.loads(Path(ROOT, "data-src", "digests.json").read_text(encoding="utf-8"))
AUTO_PATH = Path(ROOT, "data-src", "digest-auto.json")
_UZ_SRC = Path(ROOT, "assets", "i18n-uz.js").read_text(encoding="utf-8")
UZ = json.loads(_UZ_SRC[_UZ_SRC.index("{"):_UZ_SRC.rindex("}") + 1])
MONTHS = {
    "en": "January February March April May June July August September October November December".split(),
    "ru": "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(),
    "uz": "yanvar fevral mart aprel may iyun iyul avgust sentyabr oktyabr noyabr dekabr".split(),
}
LIVING_MAX = 8        # datasets in a living edition, pinned ones included
MIN_SIMILARITY = 0.45  # cosine; with the spread below, close to the catalog search threshold
SPREAD = 0.10          # take only datasets within this distance of the best match
SIMILAR_MAX = 3        # "already in the catalog" per field of a monthly edition
SIMILAR_MIN = 0.50
PREVIEW_MAX = 3


def _publishable(dataset_id):
    record = RECORDS.get(dataset_id)
    if record is None or record.get("publication_status", "published") != "published":
        return None  # unpublished records do not enter the next static edition
    source = dataset_path(record)
    if source.startswith(("http:", "https:")) and not safe_url(source):
        return None
    return record


@functools.lru_cache(maxsize=None)
def _vectors():
    """Published dataset vectors as float lists, ids sorted for a stable order."""
    out = {}
    for key, (_, scale, raw) in embed_catalog.load().items():
        if _publishable(key):
            out[key] = [b * scale for b in struct.unpack("%db" % len(raw), raw)]
    return out


def _dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def _unit(vector):
    norm = _dot(vector, vector) ** 0.5 or 1.0
    return [x / norm for x in vector]


def _nearest(target, exclude, minimum, spread=None, limit=LIVING_MAX):
    scored = sorted(((-_dot(target, vector), key) for key, vector in _vectors().items() if key not in exclude))
    if not scored:
        return []
    floor = max(minimum, -scored[0][0] - spread) if spread is not None else minimum
    return [key for score, key in scored if -score >= floor][:limit]


@functools.lru_cache(maxsize=None)
def _log_file():
    return json.loads(AUTO_PATH.read_text(encoding="utf-8")) if AUTO_PATH.exists() else {}


def _log():
    return tuple((item["id"], item["date"]) for item in _log_file().get("added", []))


def checked():
    """The day the daily refresh last compared the catalog (YYYY-MM-DD), or None."""
    return _log_file().get("checked")


def freshness(days=30):
    """Published datasets that appeared within `days` before the last check, and where to read about them.
    Counted from the check date, not from today, so a rebuild gives the same page."""
    day = checked()
    if not day:
        return {"checked": None, "new": 0, "anchor": None}
    start = (datetime.date.fromisoformat(day) - datetime.timedelta(days=days)).isoformat()
    recent = sorted((date, key) for key, date in _log() if start < date <= day and _publishable(key))
    return {"checked": day, "new": len(recent), "anchor": "new-" + recent[-1][0][:7] if recent else None}


def _added_dates():
    return dict(_log())


def _latest_month_ids():
    dates = _added_dates()
    if not dates:
        return set()
    month = max(dates.values())[:7]
    return {key for key, date in dates.items() if date.startswith(month)}


def living(edition):
    """Pinned datasets first, then the nearest published ones to the edition's query."""
    pinned = [key for key in edition["datasets"] if _publishable(key)]
    topic = embed_catalog.load_topics().get(edition["id"])
    if not topic or not _vectors():
        return dict(edition, datasets=pinned)
    # The query alone drifts to anything "Central Asian"; the pinned datasets show what the
    # editors meant, so the target is the query plus the centre of the pinned datasets.
    target = topic["vector"]
    members = [_vectors()[k] for k in pinned if k in _vectors()]
    if members:
        centre = _unit([sum(column) / len(members) for column in zip(*members)])
        target = _unit([a + b for a, b in zip(target, centre)])
    room = max(LIVING_MAX - len(pinned), 0)
    found = _nearest(target, set(pinned), MIN_SIMILARITY, SPREAD, room)
    dates = _added_dates()
    date = max([edition["date"]] + [dates[key] for key in found if key in dates])
    return dict(edition, datasets=pinned + found, date=date, living=True)


def _month_name(month):
    year, number = int(month[:4]), int(month[5:7])
    return {lang: MONTHS[lang][number - 1] + " " + str(year) for lang in MONTHS}


def monthly():
    """One edition per month of the log: new datasets grouped by field, newest month first."""
    months = {}
    for key, date in _log():
        if _publishable(key):
            months.setdefault(date[:7], []).append((date, key))
    editions = []
    for month, items in months.items():
        ids = {key for _, key in items}
        groups = {}
        for date, key in sorted(items, key=lambda item: (item[0], item[1]), reverse=True):
            groups.setdefault(RECORDS[key].get("category") or "", []).append(key)
        sections = []
        for field, keys in sorted(groups.items(), key=lambda g: (g[0] == "", -len(g[1]), g[0])):
            members = [_vectors()[k] for k in keys if k in _vectors()]
            similar = []
            if members:
                centre = _unit([sum(column) / len(members) for column in zip(*members)])
                similar = _nearest(centre, ids, SIMILAR_MIN, limit=SIMILAR_MAX)
            sections.append({"field": field, "datasets": keys, "similar": similar})
        name, n = _month_name(month), len(ids)
        editions.append({
            "id": "new-" + month, "date": max(date for date, _ in items), "sections": sections, "auto": True,
            "datasets": [key for section in sections for key in section["datasets"]],
            "title": {"en": "New in the catalog: " + name["en"], "ru": "Новое в каталоге: " + name["ru"], "uz": "Katalogda yangi: " + name["uz"]},
            "summary": {"en": "Datasets added to the CORE catalog this month: %d. Grouped by field, with similar datasets that were already in the catalog." % n,
                        "ru": "Наборов, добавленных в каталог CORE за месяц: %d. Сгруппированы по областям, к каждой — похожие наборы, которые уже были в каталоге." % n,
                        "uz": "Oy davomida CORE katalogiga qoʻshilgan toʻplamlar: %d ta. Sohalar boʻyicha guruhlangan, har biriga katalogda oldindan bor oʻxshash toʻplamlar." % n},
            "note": {"en": "Added automatically: the open datasets found through DataCite by the affiliation of at least one author, and datasets published by authors in CORE. Similar datasets are chosen by meaning of the title and description. Terms of use are those of each source.",
                     "ru": "Добавлено автоматически: открытые наборы, найденные через DataCite по аффилиации хотя бы одного автора, и наборы, опубликованные авторами в CORE. Похожие подобраны по смыслу названия и описания. Условия использования — как в источнике каждого набора.",
                     "uz": "Avtomatik qoʻshilgan: DataCite orqali kamida bitta muallifning affiliyatsiyasi boʻyicha topilgan ochiq toʻplamlar va mualliflar CORE da eʼlon qilgan toʻplamlar. Oʻxshashlari nom va tavsif maʼnosi boʻyicha tanlangan. Foydalanish shartlari — har bir toʻplam manbasidagidek."},
        })
    return editions


@functools.lru_cache(maxsize=None)
def _all():
    editions = monthly() + [living(e) if e.get("query") else e for e in SOURCE["editions"]]
    return tuple(sorted(editions, key=lambda e: (e["date"], e.get("auto", False)), reverse=True))


def all_editions():
    return list(_all())


def _row(dataset_id, lang, fresh):
    record = _publishable(dataset_id)
    if record is None:
        return ""
    source = dataset_path(record)
    organization = record.get("organization") or {}
    org = organization.get("name_" + lang) or organization.get("name") or ""
    badge = ' <span class="digest-new">%s</span>' % tr(lang, "new", "новое", "yangi") if fresh else ""
    return '<li><a href="%s"%s>%s</a>%s<p class="small muted">%s · %s</p></li>' % (
        esc(source), ' target="_blank" rel="noopener"' if safe_url(source) else "", esc(local(record["title"], lang)), badge, esc(org),
        esc(record["license"] or tr(lang, "License not specified", "Лицензия не указана", "Litsenziya koʻrsatilmagan")))


def _field(field, lang):
    return rankings.field_label(field, lang, UZ) if field else tr(lang, "Other fields", "Другие области", "Boshqa sohalar")


def render(lang, preview=False):
    parts = []
    editions = all_editions()
    if preview:
        editions = editions[:PREVIEW_MAX]
    fresh = _latest_month_ids()
    for edition in editions:
        heading = esc(local(edition["title"], lang))
        summary = esc(local(edition["summary"], lang))
        if preview:
            parts.append('<article class="card digest-preview"><p class="small muted">%s</p><h3>%s</h3><p>%s</p><a class="btn btn-ghost btn-sm" href="digests.html#%s">%s</a></article>' % (esc(edition["date"]), heading, summary, esc(edition["id"]), tr(lang, "Read the selection", "Открыть подборку", "Tanlovni oʻqish")))
            continue
        if edition.get("auto"):
            meta = tr(lang, "Source snapshot", "Срез источников", "Manbalar holati") + ": " + esc(edition["date"])
            body = ""
            for section in edition["sections"]:
                rows = "".join(_row(key, lang, False) for key in section["datasets"])
                body += '<h3 class="digest-field">%s <span class="muted">%d</span></h3><ul class="digest-records">%s</ul>' % (esc(_field(section["field"], lang)), len(section["datasets"]), rows)
                if section["similar"]:
                    body += '<p class="small muted digest-similar-label">%s</p><ul class="digest-records digest-similar">%s</ul>' % (
                        tr(lang, "Similar, already in the catalog", "Похожие, уже в каталоге", "Oʻxshashlari, katalogda bor"), "".join(_row(key, lang, False) for key in section["similar"]))
        elif edition.get("living"):
            meta = tr(lang, "Updated with the catalog", "Обновляется вместе с каталогом", "Katalog bilan birga yangilanadi")
            body = '<ul class="digest-records">%s</ul><p class="small muted">%s</p>' % (
                "".join(_row(key, lang, key in fresh) for key in edition["datasets"]),
                tr(lang, "The first datasets were chosen by the editors; the rest are added automatically by how close their title and description are to the topic.",
                   "Первые наборы выбраны редакцией, остальные добавляются автоматически по близости названия и описания к теме.",
                   "Birinchi toʻplamlarni muharrirlar tanlagan, qolganlari nom va tavsifning mavzuga yaqinligi boʻyicha avtomatik qoʻshiladi."))
        else:
            meta = tr(lang, "Source snapshot", "Срез источников", "Manbalar holati") + ": " + esc(SOURCE["source_checked"])
            body = '<ul class="digest-records">%s</ul>' % "".join(_row(key, lang, False) for key in edition["datasets"])
        parts.append('<article class="card digest-edition" id="%s"><p class="small muted">%s · %s</p><h2>%s</h2><p class="lead">%s</p>%s<p class="note">%s</p></article>' % (
            esc(edition["id"]), esc(edition["date"]), meta, heading, summary, body, esc(local(edition["note"], lang))))
    if preview:
        return '<div class="digest-previews">' + "".join(parts) + '</div>'
    return status_line(lang) + "".join(parts)


def status_line(lang):
    """'Catalog checked 10.12.2026 · new in 30 days: 5', above the editions."""
    fresh = freshness()
    if not fresh["checked"]:
        return ""
    text = tr(lang, "Catalog checked", "Каталог проверен", "Katalog tekshirilgan") + " " + esc(format_dataset_date(fresh["checked"], lang))
    if fresh["new"]:
        text += ' · <a href="#%s">%s: %d</a>' % (esc(fresh["anchor"]), tr(lang, "new in 30 days", "новых за 30 дней", "30 kunda yangi"), fresh["new"])
    else:
        text += " · " + tr(lang, "no new datasets in 30 days", "за 30 дней новых наборов нет", "30 kunda yangi toʻplamlar yoʻq")
    return '<p class="digest-status small muted">%s</p>' % text
