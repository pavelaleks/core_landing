"""GBIF datasets of Central Asian university scholars for the practicum map (task 017).

Reads the research-datasets list (data-src/research_datasets.json), keeps GBIF records that have data,
resolves each DOI to its GBIF dataset key and writes data-src/practicum-gbif.json.
No authors are stored: the page fetches each dataset's citation from GBIF when a visitor asks for it.

Run by hand when the research-datasets list changes:
    python3 -I tools/practicum_gbif.py
"""
import datetime
import json
import os
import sys
import urllib.parse
import urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
SRC = os.path.join(ROOT, "data-src", "research_datasets.json")
CHECK = os.path.join(ROOT, "data-src", "research_datasets_check.json")
OUT = os.path.join(ROOT, "data-src", "practicum-gbif.json")
GBIF_PREFIX = "10.15468/"
UA = {"User-Agent": "core-practicum-gbif/0.1", "Accept": "application/json"}

LICENSES = {
    "creativecommons.org/publicdomain/zero/1.0": "CC0-1.0",
    "creativecommons.org/licenses/by/4.0": "CC-BY-4.0",
    "creativecommons.org/licenses/by-nc/4.0": "CC-BY-NC-4.0",
}


def short_license(url):
    for needle, name in LICENSES.items():
        if needle in (url or ""):
            return name
    return url or ""


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as response:
        return json.load(response)


def doi_of(record):
    url = record.get("url", "")
    return url.split("doi.org/", 1)[1].lower() if "doi.org/" in url else ""


def main():
    rows = json.load(open(SRC, encoding="utf-8"))
    checked = {r["openalex"]: r["kind"] for r in json.load(open(CHECK, encoding="utf-8"))["records"]}
    out, seen = [], set()
    for record in rows:
        doi = doi_of(record)
        if not doi.startswith(GBIF_PREFIX) or checked.get(record["openalex"]) != "data" or doi in seen:
            continue
        seen.add(doi)
        found = get("https://api.gbif.org/v1/dataset/doi/" + urllib.parse.quote(doi)).get("results") or []
        if not found:
            print("not in GBIF:", doi, file=sys.stderr)
            continue
        ds = found[0]
        key = ds["key"]
        georeferenced = get("https://api.gbif.org/v1/occurrence/search?limit=0&hasCoordinate=true&datasetKey=" + key)["count"]
        out.append({
            "key": key,
            "doi": doi,
            "title": ds.get("title") or record["title"],
            "type": ds.get("type", ""),
            "university": record["university"],
            "countries": record["countries"],
            "field": record["field"],
            "year": record["year"],
            "license": short_license(ds.get("license")),
            "georeferenced": georeferenced,
        })
    out.sort(key=lambda d: (d["countries"], d["university"], -d["georeferenced"]))
    about = ("GBIF datasets by Central Asian university scholars, from the CORE research-datasets list. "
             "Authors are not stored: cite each dataset with the citation GBIF gives for it.")
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"about": about, "checked": datetime.date.today().isoformat(), "count": len(out), "datasets": out}, fh, ensure_ascii=False, indent=1)
        fh.write("\n")
    print("datasets:", len(out), "| georeferenced records:", sum(d["georeferenced"] for d in out))


if __name__ == "__main__":
    main()
