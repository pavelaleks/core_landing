import test from "node:test";
import assert from "node:assert/strict";
import { buildMetadata, jobProblem, processDeposit, zenodoClient, coreDatasetUrl } from "../supabase/functions/zenodo-doi/zenodo.js";

const job = (overrides = {}) => ({
  deposit: { id: "dep-1", mode: "open", zenodo_id: null, ...overrides.deposit },
  dataset: { id: "DS-1", title: { ru: "Набор", en: "Set" }, description: { en: "Line one\n\nLine <two>" }, product_type: "dataset",
    category: "geography", countries: ["UZ"], license_id: "open-cc-by-4-0", data_version: "1.0", publication_status: "published", ...overrides.dataset },
  author: { name: "Aliyeva, Nodira", orcid: "0000-0002-1825-0097", orcid_confirmed: true, affiliation: "Urgench State University", ...overrides.author },
  previous_zenodo_id: overrides.previous_zenodo_id ?? null,
  files: overrides.files ?? [{ id: "f1", filename: "data.csv", size: 4, storage_path: "owner/f1" }],
});

/* A small in-memory Zenodo with the deposit API routes CORE uses. */
function fakeZenodo() {
  const state = { next: 100, depositions: new Map(), calls: [] };
  const make = (extra = {}) => {
    const id = state.next++;
    const record = { id, submitted: false, state: "unsubmitted", metadata: { prereserve_doi: { doi: "10.5072/zenodo." + id } },
      links: { bucket: "https://sandbox.zenodo.org/api/files/bucket-" + id, html: "https://sandbox.zenodo.org/deposit/" + id }, files: [], conceptrecid: extra.conceptrecid || id - 1 };
    state.depositions.set(id, record);
    return record;
  };
  const respond = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  async function fetch(url, options) {
    const { pathname } = new URL(url);
    state.calls.push(options.method + " " + pathname);
    assert.equal(options.headers.Authorization, "Bearer secret");
    let match;
    if (options.method === "POST" && pathname === "/api/deposit/depositions") return respond(201, make());
    if ((match = /^\/api\/deposit\/depositions\/(\d+)$/.exec(pathname))) {
      const record = state.depositions.get(Number(match[1]));
      if (options.method === "GET") return respond(200, record);
      if (options.method === "PUT") { record.metadata = { ...JSON.parse(options.body).metadata, prereserve_doi: record.metadata.prereserve_doi }; return respond(200, record); }
    }
    if ((match = /^\/api\/deposit\/depositions\/(\d+)\/files$/.exec(pathname))) return respond(200, state.depositions.get(Number(match[1])).files);
    if ((match = /^\/api\/deposit\/depositions\/(\d+)\/files\/(.+)$/.exec(pathname))) {
      const record = state.depositions.get(Number(match[1]));
      record.files = record.files.filter(file => file.id !== match[2]);
      return respond(204);
    }
    if ((match = /^\/api\/files\/bucket-(\d+)\/(.+)$/.exec(pathname))) {
      const record = state.depositions.get(Number(match[1]));
      const body = await new Response(options.body).text();
      record.files.push({ id: "z-" + match[2], filename: decodeURIComponent(match[2]), filesize: body.length });
      return respond(201, {});
    }
    if ((match = /^\/api\/deposit\/depositions\/(\d+)\/actions\/publish$/.exec(pathname))) {
      const record = state.depositions.get(Number(match[1]));
      if (!record.files.length) return respond(400, { message: "Missing uploaded files." });
      Object.assign(record, { submitted: true, state: "done", doi: record.metadata.prereserve_doi.doi, conceptdoi: "10.5072/zenodo." + record.conceptrecid,
        links: { ...record.links, record_html: "https://sandbox.zenodo.org/records/" + record.id } });
      return respond(202, record);
    }
    if ((match = /^\/api\/deposit\/depositions\/(\d+)\/actions\/newversion$/.exec(pathname))) {
      const parent = state.depositions.get(Number(match[1]));
      const draft = make({ conceptrecid: parent.conceptrecid });
      draft.files = parent.files.map(file => ({ ...file }));
      return respond(201, { ...parent, links: { ...parent.links, latest_draft: "https://sandbox.zenodo.org/api/deposit/depositions/" + draft.id } });
    }
    return respond(404, { message: "Unknown route " + pathname });
  }
  return { state, fetch, client: zenodoClient({ baseUrl: "https://sandbox.zenodo.org/", token: "secret", fetch }) };
}

function fakeDb(claimed) {
  const log = { drafts: [], failed: null, completed: null };
  return {
    log,
    claim: async () => claimed,
    saveDraft: async (id, zenodoId, doi) => { log.drafts.push([zenodoId, doi]); },
    fail: async (id, message) => { log.failed = message; },
    complete: async (id, doi, concept, url) => { log.completed = { doi, concept, url }; return { id, status: "published", doi }; },
  };
}
const storage = { open: async path => new Blob(["data"]) };

test("metadata: open record links back to CORE with ORCID, license and community", () => {
  const metadata = buildMetadata(job(), { community: "coredata", today: new Date("2026-12-09T10:00:00Z") });
  assert.equal(metadata.upload_type, "dataset");
  assert.equal(metadata.title, "Set");
  assert.deepEqual(metadata.creators, [{ name: "Aliyeva, Nodira", orcid: "0000-0002-1825-0097", affiliation: "Urgench State University" }]);
  assert.equal(metadata.license, "cc-by-4.0");
  assert.equal(metadata.publication_date, "2026-12-09");
  assert.equal(metadata.version, "1.0");
  assert.deepEqual(metadata.communities, [{ identifier: "coredata" }]);
  assert.equal(metadata.related_identifiers[0].identifier, "https://coredata.uz/dataset.html?id=DS-1");
  assert.equal(metadata.related_identifiers[0].relation, "isIdenticalTo");
  assert.match(metadata.description, /<p>Line one<\/p><p>Line &lt;two&gt;<\/p>/);
  assert.equal(metadata.prereserve_doi, true);
});

test("metadata: demo record says the full data are in CORE; articles and software keep their type", () => {
  const demo = buildMetadata(job({ deposit: { mode: "demo" }, dataset: { license_id: "by-agreement" } }));
  assert.equal(demo.related_identifiers[0].relation, "isPartOf");
  assert.match(demo.description, /demo sample/);
  assert.match(demo.description, /Полные данные — по запросу/);
  assert.equal(demo.communities, undefined);
  assert.equal(buildMetadata(job({ dataset: { product_type: "article" } })).publication_type, "article");
  assert.equal(buildMetadata(job({ dataset: { product_type: "software" } })).upload_type, "software");
  assert.equal(coreDatasetUrl("A B", "https://coredata.uz/"), "https://coredata.uz/dataset.html?id=A%20B");
});

test("job problems are rechecked before anything goes to Zenodo", () => {
  assert.equal(jobProblem(job()), null);
  assert.match(jobProblem(job({ dataset: { publication_status: "unpublished" } })), /no longer published/);
  assert.match(jobProblem(job({ dataset: { license_id: "by-agreement" } })), /no longer open/);
  assert.match(jobProblem(job({ deposit: { mode: "demo" } })), /mode changed/);
  assert.match(jobProblem(job({ author: { orcid_confirmed: false } })), /ORCID/);
  assert.match(jobProblem(job({ files: [] })), /No ready files/);
});

test("first DOI: draft, reserved DOI saved early, metadata, upload, publish, complete", async () => {
  const zenodo = fakeZenodo(), db = fakeDb(job());
  const result = await processDeposit({ depositId: "dep-1", db, zenodo: zenodo.client, storage, community: "coredata" });
  assert.equal(result.status, "published");
  assert.deepEqual(db.log.drafts[0], [100, "10.5072/zenodo.100"]);
  assert.deepEqual(db.log.completed, { doi: "10.5072/zenodo.100", concept: "10.5072/zenodo.99", url: "https://sandbox.zenodo.org/records/100" });
  assert.deepEqual(zenodo.state.calls, ["POST /api/deposit/depositions", "PUT /api/deposit/depositions/100", "GET /api/deposit/depositions/100/files",
    "PUT /api/files/bucket-100/data.csv", "POST /api/deposit/depositions/100/actions/publish"]);
  assert.equal(zenodo.state.depositions.get(100).metadata.creators[0].orcid, "0000-0002-1825-0097");
});

test("retry resumes the saved draft without uploading the same file twice", async () => {
  const zenodo = fakeZenodo();
  const draft = (await zenodo.client.create());
  await zenodo.client.upload(draft.links.bucket, "data.csv", "data");
  zenodo.state.calls.length = 0;
  const db = fakeDb(job({ deposit: { zenodo_id: draft.id } }));
  const result = await processDeposit({ depositId: "dep-1", db, zenodo: zenodo.client, storage });
  assert.equal(result.status, "published");
  assert.ok(!zenodo.state.calls.some(call => call.startsWith("PUT /api/files/")), "file uploaded again");
  assert.ok(!zenodo.state.calls.includes("POST /api/deposit/depositions"), "second draft created");
});

test("a run that published but stopped before saving only records the result", async () => {
  const zenodo = fakeZenodo();
  const draft = await zenodo.client.create();
  await zenodo.client.upload(draft.links.bucket, "data.csv", "data");
  await zenodo.client.publish(draft.id);
  zenodo.state.calls.length = 0;
  const db = fakeDb(job({ deposit: { zenodo_id: draft.id } }));
  const result = await processDeposit({ depositId: "dep-1", db, zenodo: zenodo.client, storage });
  assert.equal(result.status, "published");
  assert.deepEqual(zenodo.state.calls, ["GET /api/deposit/depositions/" + draft.id]);
  assert.equal(db.log.completed.doi, "10.5072/zenodo." + draft.id);
});

test("new version continues the record, replaces changed files and keeps the concept DOI", async () => {
  const zenodo = fakeZenodo();
  const first = await zenodo.client.create();
  await zenodo.client.upload(first.links.bucket, "old.csv", "old!");
  await zenodo.client.upload(first.links.bucket, "data.csv", "data");
  await zenodo.client.publish(first.id);
  const db = fakeDb(job({ previous_zenodo_id: first.id, dataset: { data_version: "2.0" } }));
  const result = await processDeposit({ depositId: "dep-2", db, zenodo: zenodo.client, storage });
  assert.equal(result.status, "published");
  const second = zenodo.state.depositions.get(first.id + 1);
  assert.deepEqual(second.files.map(file => file.filename), ["data.csv"]);
  assert.equal(second.metadata.version, "2.0");
  assert.equal(db.log.completed.concept, "10.5072/zenodo." + first.conceptrecid);
});

test("errors are stored on the request and nothing is published", async () => {
  const zenodo = fakeZenodo(), db = fakeDb(job({ dataset: { publication_status: "draft" } }));
  const result = await processDeposit({ depositId: "dep-1", db, zenodo: zenodo.client, storage });
  assert.equal(result.status, "failed");
  assert.match(db.log.failed, /no longer published/);
  assert.equal(zenodo.state.calls.length, 0);

  const busy = await processDeposit({ depositId: "dep-1", db: fakeDb(null), zenodo: zenodo.client, storage });
  assert.equal(busy.status, "busy");

  const broken = fakeDb(job());
  const failing = zenodoClient({ baseUrl: "https://sandbox.zenodo.org", token: "secret",
    fetch: async () => new Response(JSON.stringify({ message: "Validation error", errors: [{ field: "metadata.creators", messages: ["Missing"] }] }), { status: 400 }) });
  const failed = await processDeposit({ depositId: "dep-1", db: broken, zenodo: failing, storage });
  assert.equal(failed.status, "failed");
  assert.match(broken.log.failed, /400: Validation error/);
});

test("connection check reserves a DOI, uploads, and always deletes the draft", async () => {
  const { selfTest } = await import("../supabase/functions/zenodo-doi/zenodo.js");
  const zenodo = fakeZenodo();
  const deleted = [];
  const client = { ...zenodo.client, discard: async id => { deleted.push(id); zenodo.state.depositions.delete(id); } };
  const result = await selfTest({ zenodo: client, community: "coredata" });
  assert.equal(result.ok, true, result.steps.join("; "));
  assert.deepEqual(deleted, [100]);
  assert.ok(!zenodo.state.calls.some(call => call.includes("/actions/publish")), "nothing published");
  const failing = { ...client, upload: async () => { throw new Error("quota"); } };
  const failed = await selfTest({ zenodo: failing });
  assert.equal(failed.ok, false);
  assert.equal(deleted.length, 2, "failed check still deletes its draft");
});
