"""Authors, DOI, abstract and a ready citation for open datasets that CORE links to, from DataCite.

Open research datasets in the catalog (kind "open") are records of other repositories (Zenodo, GBIF,
Mendeley Data, figshare...). Their CORE cards had only a title and a link. DataCite holds the
repository's own metadata for every DOI, so one request per DOI gives the authors (with ORCID),
the abstract, the publisher and the year. Nothing is written to the database: the result is
data-src/source-meta.json, and the build publishes it as api/v0/sources/<id>.json, which the card reads.

  python3 -I tools/source_meta.py            # all open datasets with a DOI
  python3 -I tools/source_meta.py --only 5   # a quick try on five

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


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--only", type=int, help="take only the first N datasets (a quick try; nothing is written)")
    args = ap.parse_args()
    rows = json.load(open(SNAPSHOT, encoding="utf-8"))["datasets"]
    rows = [r for r in rows if r.get("kind") == "open" and r.get("publication_status") == "published" and doi_of(r)]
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
