"""Remember which published datasets are new: data-src/digest-auto.json for tools/digests.py.

Run after tools/export_public_data.mjs (the daily catalog-refresh workflow does). A dataset counts
as new the first day it appears in the public snapshot, whatever its source: the DataCite harvest,
the cabinet or a manual import. No dates are invented: the first run only records what is already
there as "known", so the log starts from that day.

  python3 -I tools/digest_log.py            update the log
  python3 -I tools/digest_log.py --date D   record new datasets under date D (YYYY-MM-DD), for tests
"""
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAPSHOT = os.path.join(ROOT, "data-src", "public-catalog.json")
LOG = os.path.join(ROOT, "data-src", "digest-auto.json")


def update(snapshot_ids, log, today):
    """Return the new log and the ids added today. A dataset that was unpublished and
    published again is not new: once seen, an id stays in "known"."""
    added = list(log.get("added", []))
    if "known" not in log:  # first run: everything already published is the starting point
        known = set(snapshot_ids) | {item["id"] for item in added}
        return {"known": sorted(known), "added": added}, []
    known = set(log["known"]) | {item["id"] for item in added}
    fresh = sorted(set(snapshot_ids) - known)
    added.extend({"id": key, "date": today} for key in fresh)
    return {"known": sorted(known | set(fresh)), "added": added}, fresh


def main(argv):
    today = argv[argv.index("--date") + 1] if "--date" in argv else time.strftime("%Y-%m-%d", time.gmtime())
    with open(SNAPSHOT, encoding="utf-8") as fh:
        rows = json.load(fh)["datasets"]
    ids = [r["id"] for r in rows if r.get("publication_status") == "published"]
    if not ids:
        print("digest log: empty snapshot, nothing recorded")
        return 0
    log = {}
    if os.path.exists(LOG):
        with open(LOG, encoding="utf-8") as fh:
            log = json.load(fh)
    new_log, fresh = update(ids, log, today)
    if new_log != log:
        with open(LOG, "w", encoding="utf-8") as fh:
            json.dump(new_log, fh, ensure_ascii=False, indent=0)
            fh.write("\n")
    print("digest log: %d new today, %d known" % (len(fresh), len(new_log["known"])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
