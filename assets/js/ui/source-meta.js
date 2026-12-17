// Authors, abstract and citation of an open dataset that lives in another repository (017).
// The data come from the repository's DataCite record via tools/source_meta.py → api/v0/sources/<id>.json.
import { esc, toast } from "./format.js";

const pick = lang => (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export function sourceMetaUrl(root, id) {
  return SAFE_ID.test(id || "") ? new URL("api/v0/sources/" + id + ".json", root).href : null;
}

export async function loadSourceMeta(root, id, fetcher = fetch) {
  const url = sourceMetaUrl(root, id);
  if (!url) return null;
  try {
    const response = await fetcher(url);
    if (!response.ok) return null;
    const meta = await response.json();
    return meta && typeof meta.doi === "string" && Array.isArray(meta.creators) ? meta : null;
  } catch {
    return null;
  }
}

export function renderAuthors(meta, lang = "ru", max = 6) {
  const creators = (meta?.creators || []).filter(c => c && c.name);
  if (!creators.length) return "";
  const tr = pick(lang);
  const shown = creators.slice(0, max).map(c => {
    const name = esc(c.name);
    const orcid = c.orcid && /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(c.orcid)
      ? ' <a class="source-orcid" href="https://orcid.org/' + c.orcid + '" target="_blank" rel="noopener" title="ORCID ' + c.orcid + '">ORCID</a>' : "";
    return '<span class="source-author"' + (c.affiliation ? ' title="' + esc(c.affiliation) + '"' : "") + '>' + name + orcid + '</span>';
  });
  const more = creators.length - max;
  const label = creators.length === 1 ? tr("Author", "Автор", "Muallif") : tr("Authors", "Авторы", "Mualliflar");
  return '<p class="source-authors"><span class="source-label">' + label + '</span> ' + shown.join(", ") +
    (more > 0 ? ' ' + tr("and {n} more", "и ещё {n}", "va yana {n}").replace("{n}", more) : "") + '</p>';
}

export function renderAbstract(meta, lang = "ru", cut = 360) {
  const text = meta?.abstract;
  if (!text) return "";
  const tr = pick(lang);
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) || []).length > text.length * 0.3;
  const langAttr = cyrillic ? "" : ' lang="en"';
  const note = lang === "en" && !cyrillic ? "" : '<span class="source-note">' + (cyrillic
    ? tr("The authors' description", "Описание авторов", "Mualliflar tavsifi")
    : tr("", "Описание авторов, на английском", "Mualliflar tavsifi, ingliz tilida")) + '</span> ';
  if (text.length <= cut + 80) return '<p class="sheet-intro source-abstract">' + note + '<span' + langAttr + '>' + esc(text) + '</span></p>';
  const head = text.slice(0, cut).replace(/\s+\S*$/, "");
  return '<div class="sheet-intro source-abstract">' + note + '<span' + langAttr + '>' + esc(head) + '…</span>' +
    '<details class="source-more"><summary>' + tr("Read in full", "Читать полностью", "Toʻliq oʻqish") + '</summary><p' + langAttr + '>' + esc(text) + '</p></details></div>';
}

export function renderCitation(meta, lang = "ru") {
  if (!meta?.citation) return "";
  const tr = pick(lang);
  return '<div class="source-cite"><p class="source-label">' + tr("How to cite", "Как сослаться", "Qanday iqtibos keltirish") + '</p>' +
    '<p class="source-cite-text" lang="en">' + esc(meta.citation) + '</p>' +
    '<p class="source-cite-foot"><button type="button" class="mvp-link" data-copy-citation>' + tr("Copy citation", "Скопировать цитату", "Iqtibosni nusxalash") + '</button>' +
    '<span class="small muted">' + tr("Authors and description: the repository's record in DataCite.", "Авторы и описание — из записи репозитория в DataCite.", "Mualliflar va tavsif — repozitoriyning DataCite’dagi yozuvidan.") + '</span></p></div>';
}

export function bindCitation(root, meta, lang = "ru") {
  const tr = pick(lang);
  for (const button of root.querySelectorAll("[data-copy-citation]")) button.onclick = async () => {
    try { await navigator.clipboard.writeText(meta.citation); toast(tr("Citation copied.", "Цитата скопирована.", "Iqtibos nusxalandi.")); }
    catch { toast(meta.citation); }
  };
}

// schema.org fields for Google Dataset Search.
export function schemaFields(meta) {
  if (!meta) return {};
  return {
    creator: (meta.creators || []).map(c => ({ "@type": "Person", name: c.name, ...(c.orcid ? { sameAs: "https://orcid.org/" + c.orcid } : {}) })),
    sameAs: "https://doi.org/" + meta.doi,
    citation: meta.citation,
  };
}
