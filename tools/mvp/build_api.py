"""Static API v1 for the MVP packages: app/api/v1/…

  datasets.json                       list of datasets
  datasets/<slug>/index.json          metadata, links, row and page counts
  datasets/<slug>/fields.json         every field with type and labels (en/ru/uz)
  datasets/<slug>/sample.json         sample rows (up to 50), typed values
  openapi.json                        OpenAPI 3.1 description (for code generators and AI agents)

Only samples are published; full data stay with the authors (link in index.json -> source).
Withheld packages (medical data) have no API entry. No key is needed.

usage: python3 -I tools/mvp/build_api.py app
"""
import csv
import json
import os
import re
import shutil
import sys

APP = sys.argv[1]
BASE = "https://coredata.uz/app/"
NUM = re.compile(r"^-?\d+(\.\d+)?$")
TABLE = {"uzbek-geography-terms": "terms", "insurance-literacy-syrdarya": "insurance", "covid-almaty-cohort": "covid"}


def typed(v, keep_text):
    if v == "":
        return None
    if keep_text or not NUM.match(v):
        return v
    return float(v) if "." in v else int(v)


idx = json.load(open(os.path.join(APP, "packages", "index.json"), encoding="utf-8"))
root = os.path.join(APP, "api", "v1")
shutil.rmtree(root, ignore_errors=True)
os.makedirs(os.path.join(root, "datasets"))
listing = []
for d in idx:
    if d.get("withheld"):
        continue
    slug = d["slug"]
    out = os.path.join(root, "datasets", slug)
    os.makedirs(out)
    cb = list(csv.DictReader(open(os.path.join(APP, "packages", slug, "codebook.csv"), encoding="utf-8")))
    text_fields = {c["variable"] for c in cb if c.get("type", "").startswith("string") or c["variable"].endswith("_id") or c["variable"] == "record_id"}
    fields = [{"name": c["variable"], "type": c.get("type") or "string", "code": c.get("standard_code", ""), "values": c.get("values_or_units") or c.get("values", ""),
               "label": {"en": c.get("label_en", ""), "ru": c.get("label_ru", ""), "uz": c.get("label_uz", "")}} for c in cb]
    with open(os.path.join(APP, "packages", slug, "data", d["file"]), encoding="utf-8") as f:
        rows = [{k: typed(v, k in text_fields) for k, v in r.items()} for r in csv.DictReader(f)]
    json.dump({"dataset": slug, "sample": True, "rows_total": d["rows"], "rows": rows},
              open(os.path.join(out, "sample.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump({"slug": slug, "fields": fields}, open(os.path.join(out, "fields.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    meta = {"slug": slug, "table": TABLE.get(slug, slug.replace("-", "_")), "title": {"en": d["title_en"], "ru": d["title_ru"], "uz": d["title_uz"]},
            "university": d["uni"], "authors": d["authors"], "source": "https://doi.org/" + d["doi"], "license": "CC-BY-4.0",
            "rows": d["rows"], "sample_rows": len(rows), "fields": len(fields),
            "links": {"fields": "fields.json", "sample": "sample.json", "sample_csv": f"../../../../packages/{slug}/data/{d['file']}",
                      "zip": f"../../../../packages/{d['zip']}", "croissant": f"../../../../packages/{slug}/croissant.json"}}
    json.dump(meta, open(os.path.join(out, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    listing.append({k: meta[k] for k in ("slug", "table", "title", "university", "rows", "sample_rows", "fields", "license", "source")} | {"href": f"datasets/{slug}/index.json"})
json.dump({"api": "CORE static API v1 (MVP)", "access": "Open, no key. Samples only: full data are published by the authors (see source).",
           "datasets": listing}, open(os.path.join(root, "datasets.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
slugs = [x["slug"] for x in listing]
openapi = {
    "openapi": "3.1.0",
    "info": {"title": "CORE data API (MVP)", "version": "1.0.0",
             "description": "Prepared research datasets from Central Asian universities: metadata, fields and samples (up to 50 rows). Open, no key. Full data are published by the authors; each dataset links to the source."},
    "servers": [{"url": BASE + "api/v1"}],
    "paths": {
        "/datasets.json": {"get": {"operationId": "listDatasets", "summary": "List datasets", "responses": {"200": {"description": "Datasets"}}}},
        "/datasets/{slug}/index.json": {"get": {"operationId": "getDataset", "summary": "Dataset metadata, row count, source and links",
                                                 "parameters": [{"name": "slug", "in": "path", "required": True, "schema": {"type": "string", "enum": slugs}}], "responses": {"200": {"description": "Metadata"}}}},
        "/datasets/{slug}/fields.json": {"get": {"operationId": "getFields", "summary": "Fields with types, standard codes and labels in en/ru/uz",
                                                  "parameters": [{"name": "slug", "in": "path", "required": True, "schema": {"type": "string", "enum": slugs}}], "responses": {"200": {"description": "Fields"}}}},
        "/datasets/{slug}/sample.json": {"get": {"operationId": "getSample", "summary": "Sample rows (up to 50)",
                                                  "parameters": [{"name": "slug", "in": "path", "required": True, "schema": {"type": "string", "enum": slugs}}],
                                                  "responses": {"200": {"description": "Sample rows"}}}},
    },
}
json.dump(openapi, open(os.path.join(root, "openapi.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print([(x["slug"], x["rows"], x["sample_rows"]) for x in listing])
