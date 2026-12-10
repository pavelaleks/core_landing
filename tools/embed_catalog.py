"""Meaning vectors of published datasets for search by meaning -> data-src/embeddings/bge-m3.{json,bin}
(tools/build_site.py publishes them as api/v0/embeddings/).

Model: BAAI/bge-m3 (MIT licence, open weights), the same model the query Worker
(workers/query-embed) runs in Cloudflare Workers AI, so query and dataset vectors are comparable.

Only new or changed datasets are encoded: each vector keeps a hash of the text it was made from.
  python3 -I tools/embed_catalog.py --check   exit 0: up to date, exit 10: something to encode
  python3 -I tools/embed_catalog.py           encode what is missing (needs sentence-transformers)

Digest topics: each edition of data-src/digests.json with a "query" gets a vector of that text
-> data-src/embeddings/topics-bge-m3.json (tools/digests.py picks the nearest datasets at build time).
  python3 -I tools/embed_catalog.py --worker  encode topics through the query Worker instead of the
                                              local model (same vectors; for a laptop without torch)

Storage: vectors are L2-normalised, then each is scaled to int8 (value = round(x / scale)),
1024 bytes per dataset; bge-m3.json holds ids, text hashes and per-vector scales in the same order.
"""
import hashlib
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SNAPSHOT = os.path.join(ROOT, "data-src", "public-catalog.json")
OUT_DIR = os.path.join(ROOT, "data-src", "embeddings")
META = os.path.join(OUT_DIR, "bge-m3.json")
BIN = os.path.join(OUT_DIR, "bge-m3.bin")
TOPICS_SRC = os.path.join(ROOT, "data-src", "digests.json")
TOPICS = os.path.join(OUT_DIR, "topics-bge-m3.json")
MODEL = "BAAI/bge-m3"
QUERY_CHARS = 300  # the Worker cuts queries here; topics stay within it so both paths agree
DIM = 1024
MAX_SEQ = 256
DESC_CHARS = 1200


def _join(value):
    if isinstance(value, dict):
        seen, parts = set(), []
        for lang in ("en", "ru", "uz"):
            text = (value.get(lang) or "").strip()
            if text and text not in seen:
                seen.add(text)
                parts.append(text)
        return " ".join(parts)
    return str(value or "").strip()


def doc_text(row):
    return (_join(row.get("title")) + ". " + _join(row.get("description"))[:DESC_CHARS]).strip()


def text_hash(text):
    return hashlib.sha256((MODEL + "\n" + text).encode("utf-8")).hexdigest()[:16]


def published(path=SNAPSHOT):
    with open(path, encoding="utf-8") as fh:
        rows = json.load(fh)["datasets"]
    return [r for r in rows if r.get("publication_status") == "published"]


def load():
    if not (os.path.exists(META) and os.path.exists(BIN)):
        return {}
    with open(META, encoding="utf-8") as fh:
        meta = json.load(fh)
    with open(BIN, "rb") as fh:
        raw = fh.read()
    out = {}
    for i, (key, digest, scale) in enumerate(zip(meta["ids"], meta["hashes"], meta["scales"])):
        out[key] = (digest, scale, raw[i * DIM:(i + 1) * DIM])
    return out


def save(entries, order):
    os.makedirs(OUT_DIR, exist_ok=True)
    ids = [key for key in order if key in entries]
    meta = {
        "model": MODEL, "dim": DIM, "dtype": "int8", "normalized": True,
        "about": "Dataset meaning vectors for CORE search. vector = int8 * scale (L2-normalised). Query vectors: workers/query-embed.",
        "ids": ids,
        "hashes": [entries[k][0] for k in ids],
        "scales": [entries[k][1] for k in ids],
    }
    with open(META, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    with open(BIN, "wb") as fh:
        for k in ids:
            fh.write(entries[k][2])


def quantize(vector):
    peak = max(abs(float(x)) for x in vector) or 1.0
    scale = peak / 127.0
    values = bytes((int(round(float(x) / scale)) & 0xFF) for x in vector)
    return round(scale, 9), values


def plan():
    rows = published()
    existing = load()
    texts = {r["id"]: doc_text(r) for r in rows}
    todo = [key for key, text in texts.items() if existing.get(key, (None,))[0] != text_hash(text)]
    removed = [key for key in existing if key not in texts]
    return rows, existing, texts, todo, removed


def topic_texts():
    with open(TOPICS_SRC, encoding="utf-8") as fh:
        editions = json.load(fh)["editions"]
    return {e["id"]: e["query"].strip()[:QUERY_CHARS] for e in editions if e.get("query")}


def load_topics():
    if not os.path.exists(TOPICS):
        return {}
    with open(TOPICS, encoding="utf-8") as fh:
        return json.load(fh)["topics"]


def topic_plan():
    texts, stored = topic_texts(), load_topics()
    todo = [key for key, text in texts.items() if stored.get(key, {}).get("hash") != text_hash(text)]
    return texts, stored, todo, [key for key in stored if key not in texts]


def worker_vector(text):
    import re
    import urllib.parse
    import urllib.request
    with open(os.path.join(ROOT, "assets", "config.js"), encoding="utf-8") as fh:
        url = re.search(r'searchEmbedUrl:\s*"([^"]+)"', fh.read()).group(1)
    req = urllib.request.Request(url + "?q=" + urllib.parse.quote(text), headers={"User-Agent": "core-embed-catalog"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        vector = json.load(resp)["vector"]
    norm = sum(x * x for x in vector) ** 0.5 or 1.0
    return [x / norm for x in vector]


def save_topics(texts, stored, vectors):
    topics = {key: stored[key] for key in texts if key in stored}
    for key, vector in vectors.items():
        topics[key] = {"hash": text_hash(texts[key]), "vector": [round(float(x), 6) for x in vector]}
    with open(TOPICS, "w", encoding="utf-8") as fh:
        json.dump({"model": MODEL, "about": "Vectors of digest topic queries (data-src/digests.json), L2-normalised.",
                   "topics": {k: topics[k] for k in sorted(topics)}}, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")


def main(argv):
    rows, existing, texts, todo, removed = plan()
    topics, stored_topics, topics_todo, topics_removed = topic_plan()
    order = sorted(texts)
    if "--check" in argv:
        print("embeddings: %d datasets, %d to encode, %d to drop; %d digest topics, %d to encode, %d to drop" % (
            len(texts), len(todo), len(removed), len(topics), len(topics_todo), len(topics_removed)))
        return 10 if todo or removed or topics_todo or topics_removed else 0
    entries = {k: v for k, v in existing.items() if k in texts}
    model = None
    if todo or (topics_todo and "--worker" not in argv):
        from sentence_transformers import SentenceTransformer  # heavy: imported only when needed
        model = SentenceTransformer(MODEL, device="cpu")
        model.max_seq_length = MAX_SEQ
    if todo:
        vectors = model.encode([texts[k] for k in todo], batch_size=16, normalize_embeddings=True, show_progress_bar=False)
        for key, vector in zip(todo, vectors):
            scale, values = quantize(vector)
            entries[key] = (text_hash(texts[key]), scale, values)
    if todo or removed or not os.path.exists(META):
        save(entries, order)
    if topics_todo or topics_removed:
        if model is None:
            fresh = {key: worker_vector(topics[key]) for key in topics_todo}
        else:
            fresh = dict(zip(topics_todo, model.encode([topics[k] for k in topics_todo], normalize_embeddings=True, show_progress_bar=False)))
        save_topics(topics, stored_topics, fresh)
    print("embeddings: encoded %d, dropped %d, total %d; digest topics encoded %d" % (len(todo), len(removed), len(entries), len(topics_todo)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
