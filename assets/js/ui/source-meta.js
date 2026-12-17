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

// "How to load it": code that was checked by tools/source_meta.py --loaders (GBIF key, or a Zenodo table read by pandas).
const q = value => JSON.stringify(String(value));
const MB = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";

export function loaderCode(meta) {
  const load = meta?.load;
  if (!load) return null;
  if (load.kind === "gbif" && /^[0-9a-f-]{36}$/.test(load.key)) {
    const limit = Math.min(Number(load.records) || 0, 100000);
    return {
      python: 'import requests, pandas as pd\n\n# GBIF: ' + meta.title + '\n# https://doi.org/' + meta.doi + '\nkey = ' + q(load.key) + '\nrows = []\nfor offset in range(0, ' + limit + ', 300):\n    page = requests.get("https://api.gbif.org/v1/occurrence/search",\n                        params={"datasetKey": key, "limit": 300, "offset": offset}).json()\n    rows += page["results"]\n    if page["endOfRecords"]:\n        break\n\ndf = pd.DataFrame(rows)\nprint(len(df), "records")\ndf["scientificName"].value_counts().head(10)',
      r: '# install.packages("rgbif")\nlibrary(rgbif)\n\n# GBIF: ' + meta.title + '\nx <- occ_search(datasetKey = ' + q(load.key) + ', limit = ' + limit + ')$data\nnrow(x)\nhead(sort(table(x$scientificName), decreasing = TRUE), 10)',
    };
  }
  if (load.kind === "zenodo" && /^https:\/\/zenodo\.org\/records\/\d+\/files\//.test(load.url || "")) {
    const header = '# ' + load.file + ' — Zenodo, record ' + load.record + '\n# https://doi.org/' + meta.doi + '\nurl = ' + q(load.url) + '\n';
    const skip = Number.isInteger(load.skiprows) && load.skiprows > 0 ? load.skiprows : 0;
    const pyOpts = (load.sep ? ', sep=' + q(load.sep) : '') + (load.encoding ? ', encoding=' + q(load.encoding) : '') + (skip ? ', skiprows=' + skip : '');
    const excel = load.format === "xlsx" || load.format === "xls";
    const python = 'import pandas as pd\n\n' + header + 'df = ' + (excel ? 'pd.read_excel(url' + (skip ? ', skiprows=' + skip : '') + ')' : 'pd.read_csv(url' + pyOpts + ')') + '\nprint(df.shape)\ndf.head()';
    const rHeader = header.replace("url = ", "url <- ");
    const rRead = excel
      ? '# install.packages("readxl")\n' + rHeader + 'tmp <- tempfile(fileext = ".' + load.format + '")\ndownload.file(url, tmp, mode = "wb")\ndf <- readxl::read_excel(tmp' + (skip ? ', skip = ' + skip : '') + ')'
      : rHeader + 'df <- read.csv(url' + (load.sep === "\t" ? ', sep = "\\t"' : load.sep ? ', sep = ' + q(load.sep) : '') + (load.encoding ? ', fileEncoding = "CP1251"' : '') + (skip ? ', skip = ' + skip : '') + ', check.names = FALSE)';
    return { python, r: rRead + '\ndim(df)\nhead(df)' };
  }
  return null;
}

export function renderLoader(meta, lang = "ru") {
  const code = loaderCode(meta);
  if (!code) return "";
  const tr = pick(lang);
  const load = meta.load;
  const what = load.kind === "gbif"
    ? tr("Occurrences of this dataset on GBIF: {n} records. The code loads them through the GBIF API.", "Находки этого набора на GBIF: {n} записей. Код загружает их через API GBIF.", "Ushbu toʻplamning GBIF’dagi topilmalari: {n} ta yozuv. Kod ularni GBIF API orqali yuklaydi.").replace("{n}", Number(load.records).toLocaleString(lang === "en" ? "en-US" : "ru-RU"))
    : tr("Table {file} ({size}, {rows} rows × {cols} columns) from Zenodo record {record}. The code is pinned to this version.", "Таблица {file} ({size}, {rows} строк × {cols} столбцов) из записи Zenodo {record}. Код закреплён за этой версией.", "{file} jadvali ({size}, {rows} qator × {cols} ustun), Zenodo {record}-yozuvidan. Kod shu versiyaga bogʻlangan.")
      .replace("{file}", esc(load.file)).replace("{size}", MB(load.size)).replace("{rows}", Number(load.rows).toLocaleString(lang === "en" ? "en-US" : "ru-RU")).replace("{cols}", load.columns).replace("{record}", load.record);
  const more = load.kind === "zenodo" && load.files > 1 ? ' ' + tr("The record has {n} files; the rest are on Zenodo.", "В записи {n} файлов, остальные — на Zenodo.", "Yozuvda {n} ta fayl bor, qolganlari Zenodo’da.").replace("{n}", load.files) : "";
  const block = (label, text, key) => '<div class="code source-code"><div class="code-head"><span class="mono small muted">' + label + '</span><button type="button" class="copy mono small" data-copy-code="' + key + '">' + tr("copy", "копировать", "nusxalash") + '</button></div><pre><code>' + esc(text) + '</code></pre></div>';
  return '<div class="source-load" id="source-load"><p>' + what + more + '</p>' +
    block("Python · Colab, Jupyter", code.python, "python") + block("R · RStudio", code.r, "r") +
    '<p class="small muted">' + tr("No install: open a {link}, paste the Python code and press ▶. Only a Google account is needed. No keys or sign-up for the data.", "Без установки: откройте {link}, вставьте код Python и нажмите ▶. Нужен только аккаунт Google, ключи и регистрация для данных не нужны.", "Oʻrnatmasdan: {link} oching, Python kodini qoʻying va ▶ ni bosing. Faqat Google hisobi kerak, maʼlumotlar uchun kalit va roʻyxatdan oʻtish shart emas.")
      .replace("{link}", '<a href="https://colab.research.google.com/#create=true" target="_blank" rel="noopener">' + tr("new Google Colab notebook", "новый блокнот Google Colab", "yangi Google Colab daftarini") + '</a>') + ' ' +
    tr("If you use the data, cite the authors (above).", "Используете данные — сошлитесь на авторов (выше).", "Maʼlumotlardan foydalansangiz, mualliflarga havola bering (yuqorida).") + '</p></div>';
}

export function bindLoader(root, meta, lang = "ru") {
  const code = loaderCode(meta);
  if (!code) return;
  const tr = pick(lang);
  for (const button of root.querySelectorAll("[data-copy-code]")) button.onclick = async () => {
    const text = code[button.dataset.copyCode];
    try { await navigator.clipboard.writeText(text); toast(tr("Code copied.", "Код скопирован.", "Kod nusxalandi.")); }
    catch { toast(text); }
  };
}
