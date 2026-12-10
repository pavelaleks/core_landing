"""New open datasets by Central Asian university researchers, from DataCite.

DataCite registers the DOIs of Zenodo, Mendeley Data, figshare, Harvard Dataverse, GBIF, PANGAEA,
Dryad and most other data repositories, so one query per university covers all of them. A dataset
is taken when at least one of its creators is affiliated with a university of the CORE registry
(matched by ROR). Data *about* the region by outside authors is deliberately not collected.

  python3 -I tools/harvest_datacite.py                 # dry run: report only, writes nothing to the database
  python3 -I tools/harvest_datacite.py --since 2026-11-01
  SUPABASE_SERVICE_ROLE_KEY=... python3 -I tools/harvest_datacite.py --write

The report goes to data-src/datacite-harvest.json (what was found, what was skipped and why).
With --write and the service key in the environment, new records are inserted as published open
datasets; existing records are never changed. The key is read from the environment only.
"""
import argparse
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = "https://api.datacite.org/dois"
UA = "CORE catalog harvester (coredata.uz)"

# A record is taken only when it is clearly data, not an article, thesis or slides deposited as "dataset".
# 1) Repositories that hold nothing but data pass as they are.
DATA_PUBLISHERS = re.compile(r"gbif|pangaea|actris|dryad|gfz data|earthchem|ncbi|ebi|ega|icpsr|ukdataservice|figshare.*data", re.I)
# 2) Otherwise the TITLE must say it is data.
TITLE_DATA = re.compile(
    r"(data ?set|dataset|database|data base|\bdata\b|\bdataverse\b|corpus|corpora|replication|reproducibility package|"
    r"raw |measurements?|time series|survey (data|results|responses)|questionnaire (data|responses)|microdata|panel data|"
    r"census|occurrences?|inventory|catalog(ue)? of|records of|observations|monitoring|sequenc|genom|transcriptom|"
    r"spectra|images? (set|collection)|annotated|lexicon|dictionary of|code and|source code|"
    r"данные|данных|датасет|база данных|корпус|измерени|наблюдени|мониторинг|"
    r"ma.?lumotlar|ma.?lumot|korpus|to.?plam)", re.I)
# 3) Titles that read like an article, a review, lecture notes or a methodology are refused anyway.
ARTICLE_TITLE = re.compile(
    r"(systematic review|literature review|\breview\b|a study of|the role of|features of|problems of|approaches to|"
    r"methodolog|techniques|improv(ement|ing)|development of|prospects|peculiarities|significance of|lecture|textbook|"
    r"thesis|dissertation|conference|proceedings|abstract book|presentation|poster|slides|syllabus|curriculum|"
    r"роль|особенност|проблем|совершенствован|развити[ея]|значени[ея]|подход|методик|перспектив|"
    r"tahlil|roli|xususiyat|muammo|takomillashtirish|rivojlantirish|ahamiyati)", re.I)
REFUSED_PUBLISHERS = re.compile(r"ооо цифра|tsifra|ojs|journal|conference", re.I)
# 4) Supplements of an article and titles that name nothing: not a dataset of its own.
JUNK_TITLE = re.compile(
    r"^(additional file|supplementary|supplemental|supporting information|appendix|figure|table)\b|"
    r"for article \(review|\bbibliometric\b|^(data|dataset|fd data|raw data)$", re.I)


def series_key(title, publisher):
    """Records that differ only in year, number or wavelength are one series: keep its newest record."""
    t = title.lower()
    if re.search(r"actris|earlinet", t + " " + (publisher or "").lower()):
        t = "actris " + (t.split(" over ", 1)[1] if " over " in t else t)
    t = re.sub(r"\d+(\.\d+)?\s*(nm|m|km)?\b", " ", t)
    return re.sub(r"[^a-zа-яёʻʼ]+", " ", t).strip()


def looks_like_data(title, publisher):
    if REFUSED_PUBLISHERS.search(publisher or ""):
        return False, "publisher of articles"
    if JUNK_TITLE.search(title.strip()):
        return False, "supplement or empty title"
    if DATA_PUBLISHERS.search(publisher or ""):
        return True, ""
    if ARTICLE_TITLE.search(title) and not re.search(r"(data ?set|dataset|database|replication|corpus|данные|ma.?lumotlar)", title, re.I):
        return False, "title reads like an article"
    if title.isupper() and len(title) > 20:
        return False, "title reads like an article"
    if not TITLE_DATA.search(title):
        return False, "title does not say it is data"
    return True, ""


# DataCite "Fields of Science" -> the catalog's topic names (same as OpenAlex fields used by the site).
FOS = [
    ("agricult", "Agricultural and Biological Sciences"), ("biolog", "Agricultural and Biological Sciences"),
    ("animal and dairy", "Agricultural and Biological Sciences"), ("veterinary", "Veterinary"),
    ("earth and related environmental", "Environmental Science"), ("environmental", "Environmental Science"),
    ("computer and information", "Computer Science"), ("mathematic", "Mathematics"),
    ("physical sciences", "Physics and Astronomy"), ("chemical sciences", "Chemistry"),
    ("medical", "Medicine"), ("health sciences", "Medicine"), ("clinical", "Medicine"),
    ("economics and business", "Economics, Econometrics and Finance"), ("psycholog", "Psychology"),
    ("educational", "Social Sciences"), ("sociolog", "Social Sciences"), ("political", "Social Sciences"),
    ("law", "Social Sciences"), ("social", "Social Sciences"), ("languages and literature", "Arts and Humanities"),
    ("history", "Arts and Humanities"), ("humanities", "Arts and Humanities"), ("arts", "Arts and Humanities"),
    ("materials engineering", "Materials Science"), ("environmental engineering", "Environmental Science"),
    ("engineering", "Engineering"), ("nano", "Materials Science"),
]
PUBLISHER_TOPIC = {"gbif": "Agricultural and Biological Sciences", "pangaea": "Earth and Planetary Sciences"}

LICENSES = [("cc0", "public-domain"), ("publicdomain", "public-domain"), ("cc-by-4", "cc-by"), ("cc-by-sa", "cc-by-sa"),
            ("cc-by-nc", "cc-by-nc"), ("cc-by", "cc-by"), ("mit", "mit"), ("gpl", "gpl"), ("apache", "apache")]


def fetch(url):
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/vnd.api+json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            time.sleep(2 + attempt * 4)
    raise RuntimeError("DataCite did not answer: " + url)


def harvest(universities, since=None):
    found = {}
    for u in universities:
        if not u.get("ror"):
            continue
        params = {"affiliation-id": "https://ror.org/" + u["ror"], "resource-type-id": "dataset",
                  "affiliation": "true", "page[size]": 1000}
        if since:
            params["query"] = "registered:[%s TO *]" % since
        url = API + "?" + urllib.parse.urlencode(params)
        while url:
            page = fetch(url)
            for item in page.get("data", []):
                a = item["attributes"]
                rec = found.setdefault(a["doi"].lower(), {"attrs": a, "unis": []})
                if u["id"] not in rec["unis"]:
                    rec["unis"].append(u["id"])
            url = (page.get("links") or {}).get("next")
            time.sleep(0.2)
    return found


def clean(text, limit):
    text = html.unescape(re.sub(r"<[^>]+>", " ", text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[:limit - 1].rsplit(" ", 1)[0] + "…"


def topic(a):
    for s in a.get("subjects") or []:
        name = (s.get("subject") or "").lower()
        if name.startswith("fos:") or s.get("subjectScheme") == "Fields of Science and Technology (FOS)":
            for key, value in FOS:
                if key in name:
                    return value
    publisher = (a.get("publisher") or "").lower() if isinstance(a.get("publisher"), str) else ""
    for key, value in PUBLISHER_TOPIC.items():
        if key in publisher:
            return value
    return ""


def license_of(a):
    for r in a.get("rightsList") or []:
        ident = (r.get("rightsIdentifier") or r.get("rightsUri") or r.get("rights") or "").lower().replace(" ", "-")
        for key, value in LICENSES:
            if key in ident:
                return value
    return ""


def concept(a):
    """The DOI all versions of a record share (Zenodo, figshare), or the record's own DOI."""
    for ri in a.get("relatedIdentifiers") or []:
        if ri.get("relationType") == "IsVersionOf" and (ri.get("relatedIdentifierType") or "").upper() == "DOI":
            return ri["relatedIdentifier"].lower()
    return a["doi"].lower()


def select(found, existing_dois, uni_country):
    taken, skipped, by_concept = [], [], {}
    for doi, rec in found.items():
        a = rec["attrs"]
        title = clean(((a.get("titles") or [{}])[0]).get("title"), 300)
        desc = clean(next((d.get("description") for d in a.get("descriptions") or [] if d.get("descriptionType") == "Abstract"), None)
                     or ((a.get("descriptions") or [{}])[0]).get("description"), 1200)
        reason = None
        if doi in existing_dois or concept(a) in existing_dois or "title:" + series_key(title or "", "") in existing_dois:
            reason = "already in catalog"
        elif not title:
            reason = "no title"
        else:
            publisher = a.get("publisher") if isinstance(a.get("publisher"), str) else (a.get("publisher") or {}).get("name", "")
            ok, why = looks_like_data(title, publisher)
            if not ok:
                reason = why
        if reason:
            skipped.append({"doi": doi, "title": title, "reason": reason})
            continue
        key = concept(a)
        prev = by_concept.get(key)
        if prev and (prev["attrs"].get("registered") or "") >= (a.get("registered") or ""):
            skipped.append({"doi": doi, "title": title, "reason": "older version of " + prev["doi"]})
            continue
        if prev:
            skipped.append({"doi": prev["doi"], "title": prev["title"], "reason": "older version of " + doi})
        by_concept[key] = {"doi": doi, "attrs": a, "title": title, "desc": desc, "unis": rec["unis"]}
    by_series = {}
    for rec in sorted(by_concept.values(), key=lambda r: r["attrs"].get("registered") or "", reverse=True):
        publisher = rec["attrs"].get("publisher")
        publisher = publisher if isinstance(publisher, str) else (publisher or {}).get("name", "")
        skey = series_key(rec["title"], publisher)
        if skey in by_series:
            skipped.append({"doi": rec["doi"], "title": rec["title"], "reason": "same series as " + by_series[skey]["doi"]})
            continue
        by_series[skey] = rec
    by_concept = {r["doi"]: r for r in by_series.values()}
    for key, rec in by_concept.items():
        a = rec["attrs"]
        org = sorted(rec["unis"])[0]
        countries = sorted({uni_country[u] for u in rec["unis"] if uni_country.get(u)})
        url = "https://doi.org/" + rec["doi"]
        publisher = a.get("publisher") if isinstance(a.get("publisher"), str) else (a.get("publisher") or {}).get("name", "")
        taken.append({
            "id": "dc-" + re.sub(r"[^a-z0-9]+", "-", rec["doi"]).strip("-"),
            "organization_id": org, "kind": "open", "title": {"en": rec["title"]},
            "description": {"en": rec["desc"]} if rec["desc"] else {},
            "category": topic(a), "countries": countries, "license": license_of(a),
            "links": [{"type": "source", "title": publisher or "Source", "url": url}],
            "publication_status": "published", "access_type": "open", "source_url": url,
            "publication_year": a.get("publicationYear"), "mentions_central_asia": False,
            "_publisher": publisher, "_universities": rec["unis"], "_registered": a.get("registered"),
        })
    taken.sort(key=lambda r: (r["_registered"] or ""), reverse=True)
    return taken, skipped


def insert(rows, key):
    cfg = open(os.path.join(ROOT, "assets", "config.js"), encoding="utf-8").read()
    url = re.search(r'url:\s*"([^"]+)"', cfg).group(1)
    payload = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]
    headers = {"apikey": key, "Content-Type": "application/json", "Prefer": "resolution=ignore-duplicates,return=minimal"}
    if key.startswith("eyJ"):  # legacy service_role JWT; new sb_secret_ keys go in apikey only
        headers["Authorization"] = "Bearer " + key
    done = 0
    for i in range(0, len(payload), 100):
        chunk = json.dumps(payload[i:i + 100]).encode("utf-8")
        req = urllib.request.Request(url + "/rest/v1/datasets?on_conflict=id", data=chunk, method="POST", headers=headers)
        with urllib.request.urlopen(req, timeout=60):
            done += len(payload[i:i + 100])
    return done


def log_for_digest(rows):
    """Remember what was added and when: tools/digests.py turns this into a monthly edition."""
    path = os.path.join(ROOT, "data-src", "digest-auto.json")
    log = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {"added": []}
    known = {item["id"] for item in log["added"]}
    today = time.strftime("%Y-%m-%d", time.gmtime())
    log["added"].extend({"id": r["id"], "date": today} for r in rows if r["id"] not in known)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=1)
        f.write("\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--since", help="only DOIs registered since this date (YYYY-MM-DD)")
    ap.add_argument("--write", action="store_true", help="insert new records (needs SUPABASE_SERVICE_ROLE_KEY)")
    ap.add_argument("--limit", type=int, default=0, help="insert at most this many (0 = all)")
    ap.add_argument("--raw", help="keep DataCite answers in this file and reuse them if it exists (for tuning the filter)")
    args = ap.parse_args()
    universities = json.load(open(os.path.join(ROOT, "api", "v0", "universities.json"), encoding="utf-8"))["universities"]
    snapshot = json.load(open(os.path.join(ROOT, "data-src", "public-catalog.json"), encoding="utf-8"))["datasets"]
    existing = {(d.get("source_url") or "").lower().split("doi.org/")[-1] for d in snapshot if "doi.org/" in (d.get("source_url") or "")}
    existing |= {d["id"] for d in snapshot}
    existing |= {"title:" + series_key(d["title"].get("en") or "", "") for d in snapshot if d["title"].get("en")}
    uni_country = {u["id"]: u["country"] for u in universities}
    if args.raw and os.path.exists(args.raw):
        found = json.load(open(args.raw, encoding="utf-8"))
    else:
        found = harvest(universities, args.since)
        if args.raw:
            json.dump(found, open(args.raw, "w", encoding="utf-8"), ensure_ascii=False)
    taken, skipped = select(found, existing, uni_country)
    report = {"datacite_records": len(found), "new": len(taken), "skipped": len(skipped),
              "skipped_reasons": {}, "new_datasets": taken, "skipped_records": skipped}
    for s in skipped:
        reason = s["reason"].split(" of 10.")[0].split(" as 10.")[0]
        report["skipped_reasons"][reason] = report["skipped_reasons"].get(reason, 0) + 1
    with open(os.environ.get("HARVEST_REPORT") or os.path.join(ROOT, "data-src", "datacite-harvest.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(json.dumps({k: report[k] for k in ("datacite_records", "new", "skipped", "skipped_reasons")}, ensure_ascii=False))
    if args.write:
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        if not key:
            sys.exit("--write needs SUPABASE_SERVICE_ROLE_KEY in the environment")
        rows = taken[:args.limit] if args.limit else taken
        print("inserted", insert(rows, key))
        log_for_digest(rows)


if __name__ == "__main__":
    main()
