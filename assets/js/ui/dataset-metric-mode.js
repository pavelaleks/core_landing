import { safeLink } from "../url.js";

const root = new URL("../../../", import.meta.url);
const coreModes = { "CORE-DS-0001": "download", "CORE-DS-0002": "sample", "CORE-DS-0003": "sample", regions: "download" };

// Select the same metric in a list and on its detail page from the material
// actually offered. A product type alone does not imply a file download.
export function datasetMetricMode({ id, kind, licenseId, links = [], sourceUrl, hasFiles, prepared = false } = {}) {
  if (licenseId === "metadata-only") return "none";
  if (licenseId === "by-agreement") return "files";
  if (coreModes[id]) return coreModes[id];
  if (prepared || kind === "prep") return "download";
  if (hasFiles === true) return "files";
  const materials = Array.isArray(links) ? links : [];
  const data = materials.find(link => link?.type === "data" && safeLink(link.url));
  const url = data && new URL(safeLink(data.url));
  if (url && url.origin === root.origin && /\.(?:csv|tsv|jsonl?|xlsx?|parquet|zip|gz)$/i.test(url.pathname)) return "download";
  if (data || safeLink(sourceUrl) || materials.some(link => link?.type === "source" && safeLink(link.url))) return "source";
  return "none";
}
