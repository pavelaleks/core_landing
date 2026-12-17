"""Authors, DOI, abstract and a ready citation for open datasets that CORE links to, from DataCite.

Open research datasets in the catalog (kind "open") are records of other repositories (Zenodo, GBIF,
Mendeley Data, figshare...). Their CORE cards had only a title and a link. DataCite holds the
repository's own metadata for every DOI, so one request per DOI gives the authors (with ORCID),
the abstract, the publisher and the year. Nothing is written to the database: the result is
data-src/source-meta.json, and the build publishes it as api/v0/sources/<id>.json, which the card reads.

  python3 -I tools/source_meta.py            # all open datasets with a DOI
  python3 -I tools/source_meta.py --only 5   # a quick try on five
  .../python tools/source_meta.py --loaders  # only (re)check "how to load" for the saved records;
                                             # needs pandas + openpyxl: each table is really read once

A loader is added only where loading was tried and worked: GBIF datasets with occurrences (by
dataset key) and Zenodo records whose table (csv/tsv/xlsx, up to 50 MB) pandas reads as it is.
Only CC-BY and public-domain datasets get one. The Zenodo record id is pinned to the version checked.

Run it again when the catalog snapshot (data-src/public-catalog.json) gains new open datasets.
"""
import argparse
import datetime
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
SNAPSHOT = os.path.join(ROOT, "data-src", "public-catalog.json")
OUT = os.path.join(ROOT, "data-src", "source-meta.json")
API = "https://api.datacite.org/dois/"
UA = "CORE catalog (coredata.uz)"
DOI_URL = re.compile(r"^https?://(?:dx\.)?doi\.org/(10\.\d{4,9}/\S+)$", re.I)
ORCID = re.compile(r"(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$")


def doi_of(row):
    match = DOI_URL.match((row.get("source_url") or "").strip())
    return urllib.parse.unquote(match[1]).lower() if match else None


def fetch(doi):
    url = API + urllib.parse.quote(doi, safe="/")
    for attempt in range(4):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/vnd.api+json"})
            with urllib.request.urlopen(request, timeout=40) as response:
                return json.load(response)["data"]["attributes"]
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            time.sleep(2 + attempt * 3)
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(2 + attempt * 3)
    raise RuntimeError("DataCite did not answer for " + doi)


def clean(text, limit=None):
    text = html.unescape(re.sub(r"<[^>]+>", " ", text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    if limit and len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return text


def person(creator):
    name = clean(creator.get("name"))
    if not name and (creator.get("familyName") or creator.get("givenName")):
        name = ", ".join(part for part in (clean(creator.get("familyName")), clean(creator.get("givenName"))) if part)
    orcid = next((ORCID.search(item.get("nameIdentifier") or "")[1] for item in creator.get("nameIdentifiers") or []
                  if (item.get("nameIdentifierScheme") or "").upper() == "ORCID" and ORCID.search(item.get("nameIdentifier") or "")), None)
    affiliation = next((clean(item if isinstance(item, str) else item.get("name")) for item in creator.get("affiliation") or []), None)
    out = {"name": name}
    if orcid:
        out["orcid"] = orcid
    if affiliation:
        out["affiliation"] = affiliation
    return out


def citation(meta):
    """APA-style reference: Authors (Year). Title (Version x) [Data set]. Publisher. https://doi.org/..."""
    names = [c["name"] for c in meta["creators"] if c["name"]]
    if len(names) > 20:
        authors = ", ".join(names[:19]) + ", … " + names[-1]
    elif len(names) > 1:
        authors = ", ".join(names[:-1]) + " & " + names[-1]
    else:
        authors = names[0] if names else meta["publisher"]
    title = meta["title"] + (" (Version " + meta["version"] + ")" if meta.get("version") else "")
    kind = {"Dataset": "Data set", "Software": "Computer software"}.get(meta.get("type"), meta.get("type") or "Data set")
    parts = [authors.rstrip(".") + ".", "(" + str(meta["year"] or "n.d.") + ").", title.rstrip(".") + " [" + kind + "]."]
    if meta.get("publisher") and meta["publisher"] != authors:
        parts.append(meta["publisher"].rstrip(".") + ".")
    parts.append("https://doi.org/" + meta["doi"])
    return " ".join(parts)


def describe(attrs, doi):
    descriptions = attrs.get("descriptions") or []
    abstract = next((d.get("description") for d in descriptions if d.get("descriptionType") == "Abstract" and d.get("description")), None)
    abstract = abstract or next((d.get("description") for d in descriptions if d.get("description")), None)
    title = clean(((attrs.get("titles") or [{}])[0]).get("title"))
    meta = {
        "doi": (attrs.get("doi") or doi).lower(),
        "title": title,
        "creators": [c for c in (person(c) for c in attrs.get("creators") or []) if c["name"]],
        "publisher": clean(attrs["publisher"] if isinstance(attrs.get("publisher"), str) else (attrs.get("publisher") or {}).get("name")),
        "year": attrs.get("publicationYear"),
        "type": (attrs.get("types") or {}).get("resourceTypeGeneral"),
    }
    if attrs.get("version"):
        meta["version"] = clean(str(attrs["version"]))
    if abstract and clean(abstract).lower() != title.lower():
        meta["abstract"] = clean(abstract, 1500)
    meta["citation"] = citation(meta)
    return meta


OPEN_LICENSES = {"cc-by", "public-domain"}
TABLE = re.compile(r"\.(csv|tsv|xlsx|xls)$", re.I)
MAX_TABLE = 50 * 1024 * 1024


def get_json(url):
    for attempt in range(4):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code in (404, 410):
                return None
            time.sleep(2 + attempt * 3)
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(2 + attempt * 3)
    raise RuntimeError("no answer from " + url)


def header_row(frame):
    """Index of the first row that looks like the header: title lines and empty rows above a table are skipped."""
    counts = frame.notna().sum(axis=1).tolist()
    if not counts:
        return 0
    need = max(2, 0.6 * max(counts))
    return next((i for i, n in enumerate(counts) if n >= need), 0)


def usable(frame):
    named = [c for c in frame.columns if not str(c).startswith("Unnamed")]
    return frame.shape[0] > 0 and len(named) >= max(1, frame.shape[1] / 2)


def read_table(url, fmt):
    """Read the table the way the card's code will. Returns the read options and the shape, or None.
    Separator: the one that gives the most columns; header: the first row that looks like one."""
    import io
    import pandas as pd
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=180) as response:
        raw = response.read()
    if fmt in ("xlsx", "xls"):
        skip = header_row(pd.read_excel(io.BytesIO(raw), header=None, nrows=40))
        frame = pd.read_excel(io.BytesIO(raw), **({"skiprows": skip} if skip else {}))
        return dict({"skiprows": skip} if skip else {}, rows=int(frame.shape[0]), columns=int(frame.shape[1])) if usable(frame) else None
    best = None
    for sep in (["\t"] if fmt == "tsv" else [",", ";", "\t"]):
        for encoding in (None, "cp1251"):
            opts = dict({} if sep == "," else {"sep": sep}, **({"encoding": encoding} if encoding else {}))
            try:
                frame = pd.read_csv(io.BytesIO(raw), **opts)
            except Exception:
                continue
            if best is None or frame.shape[1] > best[1].shape[1]:
                best = (opts, frame)
            break  # this separator parsed; a second encoding cannot add columns
    if not best:
        return None
    opts, frame = best
    try:
        skip = header_row(pd.read_csv(io.BytesIO(raw), header=None, nrows=40, **opts))
    except Exception:
        skip = 0
    if skip:
        opts = dict(opts, skiprows=skip)
        frame = pd.read_csv(io.BytesIO(raw), **opts)
    return dict(opts, rows=int(frame.shape[0]), columns=int(frame.shape[1])) if usable(frame) else None


def loader(row, doi):
    if row.get("license") not in OPEN_LICENSES:
        return None
    if doi.startswith("10.15468/"):
        found = get_json("https://api.gbif.org/v1/dataset/doi/" + urllib.parse.quote(doi, safe="/"))
        key = ((found or {}).get("results") or [{}])[0].get("key")
        if not key:
            return None
        count = (get_json("https://api.gbif.org/v1/occurrence/search?limit=0&datasetKey=" + key) or {}).get("count") or 0
        return {"kind": "gbif", "key": key, "records": count} if count else None
    match = re.match(r"10\.5281/zenodo\.(\d+)$", doi)
    if not match:
        return None
    record = get_json("https://zenodo.org/api/records/" + match[1])
    if not record:
        return None
    files = record.get("files") or []
    tables = [f for f in files if TABLE.search(f.get("key") or "") and 0 < (f.get("size") or 0) <= MAX_TABLE]
    if not tables:
        return None
    rank = {"csv": 0, "tsv": 0, "xlsx": 1, "xls": 1}
    table = sorted(tables, key=lambda f: (rank[TABLE.search(f["key"])[1].lower()], -f["size"]))[0]
    fmt = TABLE.search(table["key"])[1].lower()
    url = "https://zenodo.org/records/" + str(record["id"]) + "/files/" + urllib.parse.quote(table["key"]) + "?download=1"
    try:
        read = read_table(url, fmt)
    except Exception as error:
        print("cannot read", doi, table["key"], error, file=sys.stderr)
        return None
    if not read:
        return None
    return {"kind": "zenodo", "record": record["id"], "file": table["key"], "size": table["size"], "format": fmt,
            "url": url, "files": len(files), **read}


def save(out):
    with open(OUT, "w", encoding="utf-8") as handle:
        json.dump(out, handle, ensure_ascii=False, indent=1)
        handle.write("\n")


def add_loaders(rows, recheck=False):
    """Records that already have a loader are kept unless --recheck; a source that does not answer is
    listed in load_failed and tried again on the next run. Progress is saved every 25 records."""
    out = json.load(open(OUT, encoding="utf-8"))
    by_id = {r["id"]: r for r in rows}
    tried = set(out.get("load_checked_ids") or [])
    if recheck == "all":
        tried = set()
    elif recheck:
        tried -= {i for i, m in out["records"].items() if (m.get("load") or {}).get("kind") == recheck}
    failed = []
    for number, (record_id, meta) in enumerate(out["records"].items(), 1):
        if record_id in tried:
            continue
        row = by_id.get(record_id)
        try:
            load = loader(row, meta["doi"]) if row else None
        except Exception as error:
            failed.append({"id": record_id, "doi": meta["doi"], "error": str(error)[:200]})
            continue
        meta.pop("load", None)
        if load:
            meta["load"] = load
        tried.add(record_id)
        if number % 25 == 0:
            out["load_checked_ids"] = sorted(tried)
            save(out)
            print(number, "/", len(out["records"]), file=sys.stderr)
    out["load_checked_ids"] = sorted(tried)
    out["load_failed"] = failed
    out["with_loader"] = sum(1 for meta in out["records"].values() if meta.get("load"))
    out["loaders_checked"] = datetime.date.today().isoformat()
    save(out)
    kinds = {}
    for meta in out["records"].values():
        if meta.get("load"):
            kinds[meta["load"]["kind"]] = kinds.get(meta["load"]["kind"], 0) + 1
    print(out["with_loader"], "loaders", kinds, len(failed), "did not answer (run again)", file=sys.stderr)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--only", type=int, help="take only the first N datasets (a quick try; nothing is written)")
    ap.add_argument("--loaders", action="store_true", help="only check how to load each saved record (needs pandas)")
    ap.add_argument("--recheck", nargs="?", const="all", help="with --loaders: check again records already checked (all, or gbif/zenodo: only those that have such a loader)")
    args = ap.parse_args()
    rows = json.load(open(SNAPSHOT, encoding="utf-8"))["datasets"]
    rows = [r for r in rows if r.get("kind") == "open" and r.get("publication_status") == "published" and doi_of(r)]
    if args.loaders:
        add_loaders(rows, args.recheck)
        return
    if args.only:
        rows = rows[:args.only]
    records, missing = {}, []
    for number, row in enumerate(rows, 1):
        doi = doi_of(row)
        attrs = fetch(doi)
        if attrs is None:
            missing.append({"id": row["id"], "doi": doi})
        else:
            records[row["id"]] = describe(attrs, doi)
        if number % 25 == 0:
            print(number, "/", len(rows), file=sys.stderr)
        time.sleep(0.15)
    if args.only:
        print(json.dumps(records, ensure_ascii=False, indent=1))
        return
    if os.path.exists(OUT):
        previous = json.load(open(OUT, encoding="utf-8"))["records"]
        for record_id, meta in records.items():
            if previous.get(record_id, {}).get("load"):
                meta["load"] = previous[record_id]["load"]
    with_abstract = sum(1 for r in records.values() if r.get("abstract"))
    with_orcid = sum(1 for r in records.values() if any(c.get("orcid") for c in r["creators"]))
    out = {
        "about": "Repository metadata (DataCite) for open datasets CORE links to: authors, DOI, abstract, citation. Built by tools/source_meta.py.",
        "checked": datetime.date.today().isoformat(),
        "count": len(records), "with_abstract": with_abstract, "with_orcid": with_orcid,
        "missing": missing,
        "records": dict(sorted(records.items())),
    }
    with open(OUT, "w", encoding="utf-8") as handle:
        json.dump(out, handle, ensure_ascii=False, indent=1)
        handle.write("\n")
    print(len(records), "records,", with_abstract, "with abstract,", with_orcid, "with ORCID,", len(missing), "not in DataCite", file=sys.stderr)


if __name__ == "__main__":
    main()
