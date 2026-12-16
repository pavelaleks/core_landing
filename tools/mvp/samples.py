"""Publish only samples of the MVP packages: full package folder -> data-src/samples + app/packages.

The site promises samples ("namunalar"), not full data. Full rows stay with the original authors
on Zenodo (CC BY 4.0); every package links there. Medical data is not sampled at all: only the
description and the link to the source are published.

usage: python3 -I tools/mvp/samples.py FULL_PACKAGES_DIR app/packages data-src/samples
"""
import csv
import hashlib
import json
import os
import shutil
import sys
import zipfile

SAMPLE_ROWS = 50
SAMPLE_FILE = "sample.csv"
# Medical cohort: ethics review of a re-publication was not checked, so no rows at all.
WITHHELD = {"covid-almaty-cohort"}


def sample_rows(path, limit=SAMPLE_ROWS):
    with open(path, encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        return [row for _, row in zip(range(limit + 1), reader)]  # header + rows


def write_csv(path, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        csv.writer(f, lineterminator="\n").writerows(rows)


def datasheet_note(full_rows, doi):
    return ("\n## Sample only\n"
            "This package contains the first %d of %s rows. The full data are published by the authors: "
            "https://doi.org/%s (CC BY 4.0).\n" % (SAMPLE_ROWS, format(full_rows, ","), doi))


def main(src, out, samples):
    index = json.load(open(os.path.join(src, "index.json"), encoding="utf-8"))
    os.makedirs(samples, exist_ok=True)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    published = []
    for d in index:
        slug = d["slug"]
        if slug in WITHHELD:
            published.append(d | {"file": None, "zip": None, "zip_kb": None, "preview": [], "sample_rows": 0, "withheld": True})
            continue
        rows = sample_rows(os.path.join(src, slug, "data", d["file"]))
        write_csv(os.path.join(samples, slug + ".csv"), rows)
        pkg = os.path.join(out, slug)
        shutil.copytree(os.path.join(src, slug), pkg, ignore=shutil.ignore_patterns("data"))
        os.makedirs(os.path.join(pkg, "data"))
        data_path = os.path.join(pkg, "data", SAMPLE_FILE)
        write_csv(data_path, rows)
        sheet = os.path.join(pkg, "DATASHEET.md")
        text = open(sheet, encoding="utf-8").read().replace("data/" + d["file"], "data/" + SAMPLE_FILE)
        open(sheet, "w", encoding="utf-8").write(text + datasheet_note(d["rows"], d["doi"]))
        croissant_path = os.path.join(pkg, "croissant.json")
        croissant = json.load(open(croissant_path, encoding="utf-8"))
        for item in croissant.get("distribution", []):
            item.update(name=SAMPLE_FILE, contentUrl="data/" + SAMPLE_FILE, sha256=hashlib.sha256(open(data_path, "rb").read()).hexdigest())
        croissant["description"] = "Sample (%d rows). %s" % (SAMPLE_ROWS, croissant["description"])
        json.dump(croissant, open(croissant_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        zip_path = os.path.join(out, slug + ".zip")
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
            for root, _, files in sorted(os.walk(pkg)):
                for name in sorted(files):
                    full = os.path.join(root, name)
                    z.write(full, os.path.join(slug, os.path.relpath(full, pkg)))
        published.append(d | {"file": SAMPLE_FILE, "zip_kb": round(os.path.getsize(zip_path) / 1024), "preview": rows[:9],
                              "sample_rows": len(rows) - 1, "withheld": False})
    json.dump(published, open(os.path.join(out, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print([(d["slug"], d["rows"], d["sample_rows"]) for d in published])


if __name__ == "__main__":
    main(*sys.argv[1:4])
