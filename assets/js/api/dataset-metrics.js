import { getSupabaseClient } from "./supabase-client.js";

const TTL = 60000;
const VISITOR_KEY = "core-dataset-visitor-v1";
const EVENTS_KEY = "core-dataset-events-v1";
const TYPES = new Set(["view", "download", "sample_download", "source_open"]);
const FIELDS = ["views", "downloads", "sample_downloads", "source_opens"];
const cache = new Map(), pendingReads = new Map(), pendingWrites = new Map(), versions = new Map();
const invalidated = new Set(), readVersions = new WeakMap();
let visitor, successfulDay, successfulEvents = new Set();

function storage() {
  try { return window.localStorage || globalThis.localStorage; } catch { return null; }
}

function visitorId() {
  if (visitor) return visitor;
  const valid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || "");
  try { visitor = storage()?.getItem(VISITOR_KEY); } catch { /* Storage can be disabled. */ }
  if (!valid(visitor)) {
    if (globalThis.crypto?.randomUUID) visitor = globalThis.crypto.randomUUID();
    else {
      const bytes = globalThis.crypto?.getRandomValues(new Uint8Array(16));
      if (!bytes) throw new Error("A random visitor identifier is unavailable");
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
      visitor = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
    }
    try { storage()?.setItem(VISITOR_KEY, visitor); } catch { /* Keep one identifier in memory. */ }
  }
  return visitor;
}

function dayEvents(day) {
  if (day !== successfulDay) {
    successfulDay = day;
    successfulEvents = new Set();
    try {
      const saved = JSON.parse(storage()?.getItem(EVENTS_KEY) || "null");
      if (saved?.day === day && Array.isArray(saved.events)) successfulEvents = new Set(saved.events.filter(value => typeof value === "string"));
    } catch { /* A damaged or disabled local store must not prevent a request. */ }
  }
  return successfulEvents;
}

function rememberEvent(day, key) {
  // A response crossing midnight must not replace the next day's local cache.
  if (new Date().toISOString().slice(0, 10) !== day) return;
  dayEvents(day).add(key);
  try { storage()?.setItem(EVENTS_KEY, JSON.stringify({ day, events: [...successfulEvents] })); } catch { /* Server deduplication remains authoritative. */ }
}

function normalized(row, id) {
  if (!row || row.dataset_id !== id) return null;
  const result = { dataset_id: id };
  for (const field of FIELDS) {
    const value = Number(row[field]);
    if (row[field] == null || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid dataset statistics");
    result[field] = value;
  }
  return result;
}

function saveCounts(id, stats) {
  const previous = cache.get(id)?.stats;
  if (stats && previous) stats = Object.fromEntries([["dataset_id", id], ...FIELDS.map(field => [field, Math.max(stats[field], previous[field])])]);
  cache.set(id, { stats, expires: Date.now() + TTL });
  invalidated.delete(id);
  versions.set(id, (versions.get(id) || 0) + 1);
  return stats;
}

function startRead(ids) {
  const before = new Map(ids.map(id => [id, versions.get(id) || 0]));
  const request = (async () => {
    const client = await getSupabaseClient();
    const { data, error } = await client.rpc("dataset_metric_counts", { p_datasets: ids });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Invalid dataset statistics response");
    const rows = new Map(data.map(row => [row.dataset_id, row]));
    for (const id of ids) {
      const stats = normalized(rows.get(id), id);
      // An earlier read must not overwrite totals returned by a later event.
      if ((versions.get(id) || 0) === before.get(id)) saveCounts(id, stats);
    }
  })();
  readVersions.set(request, before);
  for (const id of ids) pendingReads.set(id, request);
  request.finally(() => {
    for (const id of ids) if (pendingReads.get(id) === request) pendingReads.delete(id);
  }).catch(() => {});
}

export function invalidateDatasetStats(datasetIds) {
  for (const id of datasetIds) {
    if (typeof id !== "string" || !id || id.length > 200) continue;
    const reading = pendingReads.get(id);
    const startedAfterLastInvalidation = reading && readVersions.get(reading)?.get(id) === versions.get(id);
    if (!invalidated.has(id) || startedAfterLastInvalidation) versions.set(id, (versions.get(id) || 0) + 1);
    invalidated.add(id);
    if (cache.has(id)) cache.get(id).expires = 0;
  }
}

export async function fetchDatasetStats(datasetIds, { force = false } = {}) {
  const ids = [...new Set(datasetIds.filter(id => typeof id === "string" && id.length > 0 && id.length <= 200))];
  if (force) invalidateDatasetStats(ids);
  do {
    const missing = ids.filter(id => !pendingReads.has(id) && (!cache.has(id) || cache.get(id).expires <= Date.now()));
    for (let offset = 0; offset < missing.length; offset += 200) startRead(missing.slice(offset, offset + 200));
    const waiting = [...new Set(ids.map(id => pendingReads.get(id)).filter(Boolean))];
    await Promise.all(waiting.map(request => {
      // An invalidation during an older request requires one fresh follow-up,
      // including when that obsolete request failed. Fresh request errors propagate.
      const obsolete = ids.some(id => pendingReads.get(id) === request && invalidated.has(id) && readVersions.get(request)?.get(id) !== versions.get(id));
      return obsolete ? request.catch(() => {}) : request;
    }));
  } while (ids.some(id => invalidated.has(id)));
  return Object.fromEntries(ids.map(id => [id, cache.get(id)?.stats || null]));
}

async function writeEvent(id, eventType, visitorValue) {
  const client = await getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const config = window.CORE_CONFIG.supabase;
  const headers = { apikey: config.publishableKey, "Content-Type": "application/json" };
  if (data?.session?.access_token) headers.Authorization = "Bearer " + data.session.access_token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    // Keep the small event request alive when a same-tab file/source link navigates.
    const response = await fetch(config.url.replace(/\/$/, "") + "/rest/v1/rpc/record_dataset_event", {
      method: "POST", headers, keepalive: true, signal: controller.signal,
      body: JSON.stringify({ p_dataset: id, p_event_type: eventType, p_visitor: visitorValue }),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result?.message || "Could not record dataset event"), { code: result?.code, status: response.status });
    if (result == null) return null;
    const stats = normalized(result, id);
    if (!stats) throw new Error("Invalid dataset statistics response");
    return saveCounts(id, stats);
  } finally { clearTimeout(timer); }
}

export async function recordDatasetEvent(id, eventType) {
  if (typeof id !== "string" || !id || id.length > 200 || !TYPES.has(eventType)) return null;
  const day = new Date().toISOString().slice(0, 10), eventKey = JSON.stringify([id, eventType]);
  if (dayEvents(day).has(eventKey)) return (await fetchDatasetStats([id]))[id];
  const key = day + eventKey;
  if (!pendingWrites.has(key)) {
    const request = writeEvent(id, eventType, visitorId()).then(stats => {
      if (stats) rememberEvent(day, eventKey);
      return stats;
    });
    pendingWrites.set(key, request);
    request.finally(() => { if (pendingWrites.get(key) === request) pendingWrites.delete(key); }).catch(() => {});
  }
  return pendingWrites.get(key);
}
