/* Task 015: journal check before submitting a paper. Facts from OpenAlex Sources, no verdict.
   Pure helpers here; the page wiring lives in assets/journal-check-page.js. */

export const OPENALEX_SOURCES = "https://api.openalex.org/sources";
const FIELDS = "id,display_name,host_organization_name,country_code,issn_l,issn,is_in_doaj,is_oa,type,works_count,counts_by_year,apc_usd,homepage_url";

/* "12345678", "1234-567x", "ISSN 1234-5678" → "1234-567X"; anything else → null. */
export function parseIssn(value) {
  const match = String(value || "").toUpperCase().replace(/ISSN[:\s]*/, "").trim().match(/^(\d{4})-?(\d{3}[\dX])$/);
  return match ? match[1] + "-" + match[2] : null;
}

/* ISSN check digit (ISO 3297): a typo is caught before asking OpenAlex. */
export function issnChecksumOk(issn) {
  const digits = issn.replace("-", "");
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(digits[i]) * (8 - i);
  const check = (11 - (sum % 11)) % 11;
  return digits[7] === (check === 10 ? "X" : String(check));
}

export function sourcesUrl(query) {
  const issn = parseIssn(query);
  const params = new URLSearchParams({ select: FIELDS, "per-page": issn ? "5" : "8" });
  if (issn) params.set("filter", "issn:" + issn);
  else params.set("search", String(query || "").trim());
  return OPENALEX_SOURCES + "?" + params.toString();
}

/* Works per year for the last complete years, oldest first. */
export function yearlyWorks(source, currentYear) {
  const byYear = new Map((source.counts_by_year || []).map(row => [row.year, row.works_count || 0]));
  const years = [];
  for (let year = currentYear - 5; year <= currentYear - 1; year++) years.push({ year, works: byYear.get(year) || 0 });
  return years;
}

/* Warnings are facts with reasons. Never a "good/bad" verdict. */
export function warningsFor(source, currentYear) {
  const warnings = [];
  const years = yearlyWorks(source, currentYear);
  for (let i = 1; i < years.length; i++) {
    const before = years[i - 1].works, after = years[i].works;
    if (before >= 20 && after >= before * 3) warnings.push({ code: "growth", from: years[i - 1].year, to: years[i].year, before, after });
  }
  /* Only fully open-access journals: subscription and hybrid journals (Nature) are rarely in DOAJ and that says nothing.
     Volume alone is not a warning either: large legitimate journals print thousands of papers a year. */
  if (source.is_oa && !source.is_in_doaj) {
    const apc = typeof source.apc_usd === "number" && source.apc_usd > 0 ? source.apc_usd : null;
    warnings.push(apc ? { code: "apc_not_doaj", apc } : { code: "oa_not_doaj" });
  }
  return warnings;
}

export function summarize(source, currentYear) {
  return {
    id: source.id, name: source.display_name || "", publisher: source.host_organization_name || "",
    country: source.country_code || "", issnL: source.issn_l || "", issn: source.issn || [],
    inDoaj: source.is_in_doaj === true, isOa: source.is_oa === true, type: source.type || "",
    works: source.works_count || 0, apc: typeof source.apc_usd === "number" ? source.apc_usd : null,
    homepage: source.homepage_url || "", years: yearlyWorks(source, currentYear), warnings: warningsFor(source, currentYear),
  };
}
