"""Similar datasets, computed at build time -> api/v0/similar.json

Each published dataset gets up to four neighbours by the words of its title and description
(TF-IDF cosine), with a small bonus for the same topic and the same country. No external
service or key: the list is rebuilt from the public snapshot every time the site is built.
"""
import math
import re
from collections import Counter

LIMIT = 4
MIN_SCORE = 0.12

STOP = set("""
a an and are as at be by data dataset datasets for from has have in into is it its of on or
that the their this to was were with using used use based study analysis results result
research paper replication code supplementary material materials file files table tables
two three new among between during within across via over under about our we which these
those also can may than more most other such each all any not but per vs version
и в во на по с со для из от до о об а не что как это при или же к у за его их
""".split())

WORD = re.compile(r"[^\W\d_]{3,}", re.UNICODE)


def _tokens(text):
    out = []
    for w in WORD.findall((text or "").lower()):
        if w in STOP:
            continue
        if len(w) > 4 and w.endswith("ies"):
            w = w[:-3] + "y"
        elif len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.append(w)
    return out


def _text(row):
    parts = []
    for key in ("title", "description"):
        value = row.get(key) or {}
        parts.extend(str(value.get(lang) or "") for lang in ("en", "ru", "uz"))
    title = row.get("title") or {}
    # the title says most about a dataset: count its words twice
    parts.extend(str(title.get(lang) or "") for lang in ("en", "ru", "uz"))
    return " ".join(parts)


def compute(rows):
    rows = [r for r in rows if r.get("publication_status") == "published"]
    docs = {r["id"]: Counter(_tokens(_text(r))) for r in rows}
    df = Counter(w for counts in docs.values() for w in counts)
    n = len(docs) or 1
    idf = {w: math.log((1 + n) / (1 + c)) + 1 for w, c in df.items()}
    vectors = {}
    for key, counts in docs.items():
        v = {w: (1 + math.log(c)) * idf[w] for w, c in counts.items() if df[w] < n * 0.5}
        norm = math.sqrt(sum(x * x for x in v.values())) or 1.0
        vectors[key] = {w: x / norm for w, x in v.items()}
    meta = {r["id"]: r for r in rows}
    similar = {}
    ids = sorted(vectors)
    for a in ids:
        va, ra = vectors[a], meta[a]
        scored = []
        for b in ids:
            if a == b:
                continue
            vb = vectors[b]
            small, big = (va, vb) if len(va) < len(vb) else (vb, va)
            score = sum(x * big.get(w, 0.0) for w, x in small.items())
            if not score:
                continue
            rb = meta[b]
            if ra.get("category") and ra.get("category") == rb.get("category"):
                score += 0.05
            if set(ra.get("countries") or []) & set(rb.get("countries") or []):
                score += 0.02
            if score >= MIN_SCORE:
                scored.append((-score, b))
        scored.sort()
        if scored:
            similar[a] = [b for _, b in scored[:LIMIT]]
    used = {b for lst in similar.values() for b in lst}
    items = {}
    for key in sorted(used):
        r = meta[key]
        title = {lang: v for lang, v in (r.get("title") or {}).items() if v}
        items[key] = {"t": title, "c": r.get("countries") or [], "f": r.get("category") or ""}
    return {"version": 1, "about": "Similar published datasets by title and description (TF-IDF), rebuilt with the site.",
            "similar": similar, "items": items}
