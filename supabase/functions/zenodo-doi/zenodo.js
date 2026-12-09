/* Zenodo publishing for CORE DOIs. Plain ESM without Deno or Node APIs, so the
   same code runs in the Edge Function and in node:test with a mocked fetch.
   Zenodo REST API: https://developers.zenodo.org/ (deposit API). */

export const CORE_SITE = "https://coredata.uz";

export class ZenodoError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export function zenodoClient({ baseUrl, token, fetch: fetchImpl = globalThis.fetch }) {
  const api = String(baseUrl || "https://zenodo.org").replace(/\/+$/, "") + "/api";
  async function call(method, url, { json, body, headers = {}, expect = [200, 201, 202, 204] } = {}) {
    const response = await fetchImpl(url.startsWith("http") ? url : api + url, {
      method,
      headers: { Authorization: "Bearer " + token, ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : body,
    });
    const text = response.status === 204 ? "" : await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!expect.includes(response.status)) {
      const detail = data?.message || data?.errors?.map(e => (e.field ? e.field + ": " : "") + (e.message || e.messages)).join("; ") || text.slice(0, 300);
      throw new ZenodoError("Zenodo " + method + " " + url.replace(api, "") + " → " + response.status + (detail ? ": " + detail : ""), response.status, data);
    }
    return data;
  }
  return {
    create: () => call("POST", "/deposit/depositions", { json: {} }),
    get: id => call("GET", "/deposit/depositions/" + id),
    update: (id, metadata) => call("PUT", "/deposit/depositions/" + id, { json: { metadata } }),
    listFiles: id => call("GET", "/deposit/depositions/" + id + "/files"),
    deleteFile: (id, fileId) => call("DELETE", "/deposit/depositions/" + id + "/files/" + fileId),
    upload: (bucketUrl, filename, body) => call("PUT", bucketUrl + "/" + encodeURIComponent(filename), {
      body, headers: { "Content-Type": "application/octet-stream" },
    }),
    publish: id => call("POST", "/deposit/depositions/" + id + "/actions/publish"),
    discard: id => call("DELETE", "/deposit/depositions/" + id, { expect: [201, 204] }),
    newVersion: id => call("POST", "/deposit/depositions/" + id + "/actions/newversion"),
    getUrl: url => call("GET", url),
  };
}

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const firstText = value => (value && typeof value === "object" ? value.en || value.ru || value.uz : value) || "";
const paragraphs = text => String(text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map(p => "<p>" + escapeHtml(p).replace(/\n/g, "<br>") + "</p>").join("");

export function coreDatasetUrl(datasetId, site = CORE_SITE) {
  return site.replace(/\/+$/, "") + "/dataset.html?id=" + encodeURIComponent(datasetId);
}

/* Zenodo metadata from the CORE job returned by public.doi_claim_deposit(). */
export function buildMetadata(job, { site = CORE_SITE, community = "", today = new Date() } = {}) {
  const { dataset, author, deposit } = job;
  const demo = deposit.mode === "demo";
  const url = coreDatasetUrl(dataset.id, site);
  const type = dataset.product_type === "article" ? { upload_type: "publication", publication_type: "article" }
    : dataset.product_type === "software" ? { upload_type: "software" } : { upload_type: "dataset" };
  const creator = { name: String(author.name || "").trim() };
  if (author.orcid) creator.orcid = author.orcid;
  if (author.affiliation) creator.affiliation = author.affiliation;
  const note = demo
    ? "<p><strong>This record contains a demo sample of the dataset.</strong> The full data are available on request through CORE: <a href=\"" + escapeHtml(url) + "\">" + escapeHtml(url) + "</a></p>" +
      "<p>Это демонстрационная часть набора. Полные данные — по запросу автору в CORE.</p>"
    : "<p>Also published in CORE: <a href=\"" + escapeHtml(url) + "\">" + escapeHtml(url) + "</a></p>";
  const keywords = [dataset.category, ...(dataset.countries || [])].map(v => String(v || "").trim()).filter(Boolean);
  const metadata = {
    ...type,
    title: firstText(dataset.title) || dataset.id,
    creators: [creator],
    description: (paragraphs(firstText(dataset.description)) || "<p>" + escapeHtml(firstText(dataset.title)) + "</p>") + note,
    access_right: "open",
    license: "cc-by-4.0",
    publication_date: today.toISOString().slice(0, 10),
    related_identifiers: [{ identifier: url, relation: demo ? "isPartOf" : "isIdenticalTo", resource_type: type.upload_type === "publication" ? "publication-article" : type.upload_type }],
    prereserve_doi: true,
  };
  if (keywords.length) metadata.keywords = [...new Set(keywords)].slice(0, 20);
  if (dataset.data_version) metadata.version = String(dataset.data_version);
  if (community) metadata.communities = [{ identifier: community }];
  return metadata;
}

/* Why a claimed job must not go to Zenodo, or null. Rechecked here because
   the product may have changed between the request and the run. */
export function jobProblem(job) {
  const { dataset, author, deposit, files } = job;
  if (!dataset || dataset.publication_status !== "published") return "The product is no longer published in CORE.";
  if (deposit.mode === "open" && dataset.license_id !== "open-cc-by-4-0") return "The product is no longer open (CC BY 4.0). Request the DOI again.";
  if (deposit.mode === "demo" && dataset.license_id !== "by-agreement") return "The publication mode changed after moderation. Request the DOI again.";
  if (!author?.orcid || !author.orcid_confirmed) return "The author's ORCID is not confirmed.";
  if (!String(author.name || "").trim()) return "The author's name is empty.";
  if (!files?.length) return deposit.mode === "demo" ? "No approved demo files are left." : "No ready files are left.";
  return null;
}

const draftDoi = deposition => deposition?.metadata?.prereserve_doi?.doi || null;
const htmlUrl = deposition => deposition?.links?.record_html || deposition?.links?.html || deposition?.links?.latest_html || null;

/* One run: claim → draft (new, new version or resume) → metadata → files → publish → complete.
   db: { claim, saveDraft, fail, complete }, storage: { open(path) → body }. */
export async function processDeposit({ depositId, db, zenodo, storage, site = CORE_SITE, community = "", log = () => {} }) {
  const job = await db.claim(depositId);
  if (!job) return { status: "busy" };
  const deposit = job.deposit;
  try {
    const problem = jobProblem(job);
    if (problem) throw new Error(problem);
    let draft;
    if (deposit.zenodo_id) {
      draft = await zenodo.get(deposit.zenodo_id);
      if (draft.submitted && draft.state === "done") {
        // Published by an earlier run that stopped before saving the result.
        const done = await db.complete(depositId, draft.doi, draft.conceptdoi || null, htmlUrl(draft));
        return { status: "published", deposit: done };
      }
    } else if (job.previous_zenodo_id) {
      const parent = await zenodo.newVersion(job.previous_zenodo_id);
      draft = await zenodo.getUrl(parent.links.latest_draft);
    } else {
      draft = await zenodo.create();
    }
    await db.saveDraft(depositId, draft.id, draftDoi(draft), htmlUrl(draft));
    const updated = await zenodo.update(draft.id, buildMetadata(job, { site, community }));
    const doi = draftDoi(updated) || draftDoi(draft);
    await db.saveDraft(depositId, draft.id, doi, htmlUrl(updated) || htmlUrl(draft));
    log("draft", draft.id, doi);

    // Files: keep the ones already there with the same name and size, remove the rest.
    const wanted = new Map(job.files.map(file => [file.filename, file]));
    const existing = await zenodo.listFiles(draft.id) || [];
    const present = new Set();
    for (const file of existing) {
      const target = wanted.get(file.filename);
      if (target && Number(file.filesize) === Number(target.size)) present.add(file.filename);
      else await zenodo.deleteFile(draft.id, file.id);
    }
    const bucket = updated?.links?.bucket || draft.links?.bucket;
    if (!bucket) throw new Error("Zenodo did not return a file bucket for the draft.");
    for (const file of job.files) {
      if (present.has(file.filename)) continue;
      log("upload", file.filename);
      await zenodo.upload(bucket, file.filename, await storage.open(file.storage_path));
    }

    const published = await zenodo.publish(draft.id);
    const done = await db.complete(depositId, published.doi || doi, published.conceptdoi || null, htmlUrl(published));
    return { status: "published", deposit: done };
  } catch (error) {
    await db.fail(depositId, error.message).catch(() => {});
    return { status: "failed", error: error.message };
  }
}

/* Connection check without a DOI: an unpublished draft with a reserved DOI and a tiny file,
   then the draft is deleted. Zenodo registers a reserved DOI only on publish. */
export async function selfTest({ zenodo, community = "" }) {
  const steps = [];
  let draft = null;
  try {
    draft = await zenodo.create();
    steps.push("draft " + draft.id);
    const updated = await zenodo.update(draft.id, {
      upload_type: "dataset", title: "CORE connection check (deleted automatically)", creators: [{ name: "CORE" }],
      description: "<p>Temporary draft. It is deleted right after the check.</p>", access_right: "open", license: "cc-by-4.0",
      prereserve_doi: true, ...(community ? { communities: [{ identifier: community }] } : {}),
    });
    steps.push("reserved " + (draftDoi(updated) || "no DOI"));
    await zenodo.upload(updated?.links?.bucket || draft.links.bucket, "core-check.txt", "CORE");
    const files = await zenodo.listFiles(draft.id);
    steps.push("files " + (files?.length || 0));
    return { ok: Boolean(draftDoi(updated)) && files?.length === 1, steps };
  } catch (error) {
    steps.push("error " + error.message);
    return { ok: false, steps };
  } finally {
    if (draft) await zenodo.discard(draft.id).then(() => steps.push("draft deleted"), error => steps.push("draft NOT deleted: " + error.message));
  }
}

