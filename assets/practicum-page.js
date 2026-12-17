/* Practicum (task 017): a live GBIF map of Central Asian university datasets.
   Points come straight from GBIF map tiles; the list of datasets is api/v0/gbif-datasets.json.
   Nothing is copied: dots, nearby records and citations are asked from GBIF in the browser. */
import { VIEWS, LAYERS, tiles, frame, mercX, mercY, ringsPath, tileUrl, decodeTile, dotRadius, cellKm, nearUrl, datasetUrl, toLonLat, clickRadiusKm, layerKeys, byUniversity } from "./js/lib/practicum-map.js";

const lang = document.documentElement.dataset.staticLang || "en";
const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const nf = value => Number(value || 0).toLocaleString(lang === "en" ? "en-US" : "ru-RU");
const COUNTRY = { UZ: tr("Uzbekistan", "Узбекистан", "Oʻzbekiston"), KZ: tr("Kazakhstan", "Казахстан", "Qozogʻiston"), TJ: tr("Tajikistan", "Таджикистан", "Tojikiston") };
const LAYER_LABEL = {
  UZ: tr("Universities of Uzbekistan", "Вузы Узбекистана", "Oʻzbekiston universitetlari"),
  KZ: tr("Universities of Kazakhstan", "Вузы Казахстана", "Qozogʻiston universitetlari"),
  TJ: tr("Universities of Tajikistan", "Вузы Таджикистана", "Tojikiston universitetlari"),
  checklists: tr("Checklists · district centres", "Чек-листы · центры районов", "Nazorat roʻyxatlari · tuman markazlari"),
};
const LABELS = [["KZ", 67.5, 48.6], ["UZ", 63.2, 41.9], ["KG", 74.8, 41.6], ["TJ", 70.9, 38.7], ["TM", 58.6, 39.4]];
const LABEL_NAME = { ...COUNTRY, KG: tr("Kyrgyzstan", "Кыргызстан", "Qirgʻiziston"), TM: tr("Turkmenistan", "Туркменистан", "Turkmaniston") };

const root = document.querySelector("[data-practicum-map]");
if (root) init(root);

async function init(box) {
  const stage = box.querySelector("[data-map-stage]");
  const status = box.querySelector("[data-map-status]");
  const near = box.querySelector("[data-map-near]");
  const list = document.querySelector("[data-practicum-list]");
  const stats = document.querySelector("[data-practicum-stats]");
  let datasets, meta;
  try {
    const response = await fetch(new URL("../api/v0/gbif-datasets.json", import.meta.url));
    if (!response.ok) throw new Error("HTTP " + response.status);
    meta = await response.json();
    datasets = meta.datasets;
  } catch {
    status.textContent = tr("The dataset list did not load. Reload the page.", "Список наборов не загрузился. Обновите страницу.", "Toʻplamlar roʻyxati yuklanmadi. Sahifani yangilang.");
    return;
  }
  const keys = layerKeys(datasets);
  const allKeys = datasets.filter(d => d.georeferenced > 0).map(d => d.key);
  const state = { view: "region", on: { UZ: true, KZ: true, TJ: true, checklists: false } };
  const byKey = new Map(datasets.map(d => [d.key, d]));

  // layer switches
  const chips = box.querySelector("[data-map-layers]");
  chips.innerHTML = LAYERS.filter(l => keys[l.id].length).map(l =>
    '<button type="button" class="chip' + (state.on[l.id] ? " on" : "") + '" data-layer="' + l.id + '" aria-pressed="' + state.on[l.id] + '">' +
    '<i style="background:' + l.color + '"></i>' + esc(LAYER_LABEL[l.id]) + "</button>").join("");
  chips.addEventListener("click", event => {
    const b = event.target.closest("[data-layer]");
    if (!b) return;
    const id = b.dataset.layer;
    state.on[id] = !state.on[id];
    b.classList.toggle("on", state.on[id]);
    b.setAttribute("aria-pressed", state.on[id]);
    draw();
  });
  for (const b of box.querySelectorAll("[data-view]")) {
    b.addEventListener("click", () => {
      state.view = b.dataset.view;
      for (const other of box.querySelectorAll("[data-view]")) other.classList.toggle("on", other === b);
      near.innerHTML = "";
      draw();
    });
  }

  // GBIF vector tiles, decoded once per url
  const tileCache = new Map();
  const loadTile = url => {
    if (!tileCache.has(url)) tileCache.set(url, fetch(url).then(r => r.ok ? r.arrayBuffer() : new ArrayBuffer(0))
      .then(buf => decodeTile(new Uint8Array(buf))).catch(() => { tileCache.delete(url); return null; }));
    return tileCache.get(url);
  };
  let drawn = 0;

  function draw() {
    const view = VIEWS[state.view], f = frame(view);
    stage.style.aspectRatio = f.w + " / " + f.h;
    const geo = window.CORE_GEO || {};
    const H = (f.h / f.w * 100).toFixed(2);
    const svg = '<svg class="pm-borders" viewBox="0 0 100 ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      Object.keys(geo).map(c => '<path d="' + ringsPath(geo[c], view) + '" class="' + (c === "TM" ? "pm-off" : "") + '"/>').join("") + "</svg>";
    const labels = LABELS.map(([c, lon, lat]) => {
      const x = (mercX(lon, view.z) - f.x0) / f.w * 100, y = (mercY(lat, view.z) - f.y0) / f.h * 100;
      return x > 2 && x < 98 && y > 3 && y < 97 ? '<span class="pm-label" style="left:' + x + "%;top:" + y + '%">' + esc(LABEL_NAME[c]) + "</span>" : "";
    }).join("");
    stage.innerHTML = svg + labels + '<canvas class="pm-dots" aria-hidden="true"></canvas>';
    paint(++drawn);
  }

  async function paint(ticket) {
    const view = VIEWS[state.view], f = frame(view);
    const canvas = stage.querySelector("canvas"), w = stage.clientWidth, h = stage.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const layers = LAYERS.filter(l => state.on[l.id] && keys[l.id].length);
    let failed = false;
    const results = await Promise.all(layers.map(async l => ({ l, parts: await Promise.all(tiles(view).map(async t => ({ t, pts: await loadTile(tileUrl(t, keys[l.id])) }))) })));
    if (ticket !== drawn) return;
    const scale = w / f.w, shrink = Math.max(0.6, Math.min(1, w / 760));
    for (const { l, parts } of results) {
      ctx.fillStyle = l.color; ctx.strokeStyle = "rgba(255,255,255,.85)"; ctx.lineWidth = 0.8; ctx.globalAlpha = 0.78;
      for (const { t, pts } of parts) {
        if (!pts) { failed = true; continue; }
        for (const p of pts) {
          const x = ((t.x + p.x) * 512 - f.x0) * scale, y = ((t.y + p.y) * 512 - f.y0) * scale;
          if (x < -8 || y < -8 || x > w + 8 || y > h + 8) continue;
          ctx.beginPath(); ctx.arc(x, y, dotRadius(p.total) * shrink, 0, 6.2832); ctx.fill(); ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    if (failed) status.textContent = tr("Some map tiles did not come from GBIF. Reload the page.", "Часть карты не пришла из GBIF. Обновите страницу.", "Xaritaning bir qismi GBIF dan kelmadi. Sahifani yangilang.");
  }
  draw();
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => paint(++drawn), 150); });

  // what is near a click (GBIF sometimes needs 15-20 s; the last click wins)
  let asked = 0;
  stage.addEventListener("click", async event => {
    const rect = stage.getBoundingClientRect();
    const view = VIEWS[state.view];
    const { lon, lat } = toLonLat(view, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    const on = LAYERS.filter(l => state.on[l.id]).flatMap(l => keys[l.id]);
    if (!on.length) return;
    const km = clickRadiusKm(view, rect.width);
    near.innerHTML = '<p class="small muted">' + tr("Asking GBIF what was recorded within ", "Спрашиваем GBIF, что записано в радиусе ", "GBIF dan soʻrayapmiz: ") + km + tr(" km…", " км…", " km radiusda nima qayd etilgan…") + "</p>";
    const ticket = ++asked, abort = new AbortController(), timer = setTimeout(() => abort.abort(), 25000);
    const deg = km / 111, portal = "https://www.gbif.org/occurrence/search?" + on.map(k => "dataset_key=" + k).join("&") +
      "&decimal_latitude=" + (lat - deg).toFixed(2) + "," + (lat + deg).toFixed(2) + "&decimal_longitude=" + (lon - deg / Math.cos(lat * Math.PI / 180)).toFixed(2) + "," + (lon + deg / Math.cos(lat * Math.PI / 180)).toFixed(2);
    try {
      const response = await fetch(nearUrl(on, lat, lon, km, 6), { signal: abort.signal });
      if (ticket !== asked) return;
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!data.count) {
        near.innerHTML = '<p class="small muted">' + tr("No records within ", "В радиусе ", "") + km + tr(" km. Click closer to a dot.", " км записей нет. Нажмите ближе к точке.", " km radiusda yozuv yoʻq. Nuqtaga yaqinroq bosing.") + "</p>";
        return;
      }
      near.innerHTML = '<p class="small"><b>' + nf(data.count) + "</b> " + tr("records within ", "записей в радиусе ", "ta yozuv, radius ") + km + tr(" km. A few of them:", " км. Несколько из них:", " km. Ulardan bir nechtasi:") + "</p><ul class=\"pm-near\">" +
        data.results.map(o => {
          const ds = byKey.get(o.datasetKey);
          return "<li><b><i>" + esc(o.scientificName || o.species || "—") + "</i></b>" +
            '<span class="small muted">' + esc([o.locality, o.eventDate ? o.eventDate.slice(0, 10) : o.year].filter(Boolean).join(" · ")) + "</span>" +
            '<span class="small">' + esc(ds ? ds.university : "") + ' · <a href="https://www.gbif.org/occurrence/' + encodeURIComponent(o.key) + '" target="_blank" rel="noopener">' + tr("record on GBIF", "запись на GBIF", "GBIF dagi yozuv") + "</a></span></li>";
        }).join("") + "</ul>";
    } catch {
      if (ticket !== asked) return;
      near.innerHTML = '<p class="small muted">' + tr("GBIF is answering slowly right now. Click again in a minute, or ", "GBIF сейчас отвечает медленно. Нажмите ещё раз через минуту или ", "GBIF hozir sekin javob bermoqda. Bir daqiqadan keyin yana bosing yoki ") +
        '<a href="' + esc(portal) + '" target="_blank" rel="noopener">' + tr("open these records on GBIF", "откройте эти записи на сайте GBIF", "bu yozuvlarni GBIF saytida oching") + "</a>.</p>";
    } finally { clearTimeout(timer); }
  });

  // Numbers come from the dataset list (tools/practicum_gbif.py): a live GBIF facet over every dataset takes up to a minute.
  const groups = byUniversity(datasets);
  const points = datasets.reduce((s, d) => s + d.georeferenced, 0);
  const checklistPoints = datasets.filter(d => d.type === "CHECKLIST").reduce((s, d) => s + d.georeferenced, 0);
  stats.innerHTML = [
    [nf(datasets.length), tr("datasets on GBIF", "наборов на GBIF", "GBIF dagi toʻplamlar")],
    [nf(groups.length), tr("universities", "вузов", "universitet")],
    [nf(points - checklistPoints), tr("finds with coordinates", "находок с координатами", "koordinatali topilmalar")],
  ].map(([n, label]) => "<div><b>" + n + "</b><span>" + esc(label) + "</span></div>").join("");
  const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
  const day = new Date(meta.checked + "T00:00:00");
  const checked = lang === "uz" ? day.getFullYear() + "-yil " + day.getDate() + "-" + UZ_MONTHS[day.getMonth()]
    : day.toLocaleDateString(lang === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "long", year: "numeric" });
  const note = () => {
    const km = cellKm(VIEWS[state.view]);
    status.textContent = tr("Dots come straight from GBIF: each is a cell of about " + km + " km, the bigger the dot the more finds. Numbers as of " + checked + ".",
      "Точки — прямо из GBIF: каждая — ячейка около " + km + " км, чем крупнее точка, тем больше находок. Числа — на " + checked + (checked.endsWith(".") ? "" : "."),
      "Nuqtalar toʻgʻridan-toʻgʻri GBIF dan: har biri taxminan " + km + " km li katak, nuqta qancha katta boʻlsa, topilmalar shuncha koʻp. Sonlar " + checked + " holatiga.");
  };
  note();
  for (const b of box.querySelectorAll("[data-view]")) b.addEventListener("click", note);

  list.innerHTML = groups.map(g =>
    '<details class="pm-uni"><summary><b>' + esc(g.university) + '</b><span class="small muted">' +
      esc(g.countries.split(";").map(c => COUNTRY[c.trim()] || c).join(", ")) + " · " + nf(g.datasets.length) + " " + tr("datasets", "наб.", "toʻpl.") + " · " + nf(g.records) + " " + tr("records", "записей", "yozuv") + "</span></summary>" +
    "<ul>" + g.datasets.map(d =>
      "<li><span>" + esc(d.title) + "</span>" +
      '<span class="small muted">' + esc(d.license) + " · " + nf(d.records) + " " + tr("with coordinates", "с координатами", "koordinatali") + (d.type === "CHECKLIST" ? " · " + tr("checklist: points are district centres", "чек-лист: точки — центры районов", "nazorat roʻyxati: nuqtalar — tuman markazlari") : "") + "</span>" +
      '<span class="small"><a href="https://www.gbif.org/dataset/' + esc(d.key) + '" target="_blank" rel="noopener">GBIF</a> · <a href="https://doi.org/' + esc(d.doi) + '" target="_blank" rel="noopener">DOI</a> · ' +
      '<button type="button" class="linkish" data-cite="' + esc(d.key) + '">' + tr("How to cite", "Как процитировать", "Qanday iqtibos keltirish") + "</button></span>" +
      '<span class="pm-cite small" hidden></span></li>').join("") + "</ul></details>").join("");

  list.addEventListener("click", async event => {
    const b = event.target.closest("[data-cite]");
    if (!b) return;
    const out = b.closest("li").querySelector(".pm-cite");
    out.hidden = false;
    out.textContent = tr("Asking GBIF…", "Спрашиваем GBIF…", "GBIF dan soʻrayapmiz…");
    try {
      const response = await fetch(datasetUrl(b.dataset.cite));
      if (!response.ok) throw new Error();
      const ds = await response.json();
      out.textContent = ds.citation?.text || tr("GBIF gives no citation for this dataset; cite its DOI.", "GBIF не даёт цитату для этого набора — укажите его DOI.", "GBIF bu toʻplam uchun iqtibos bermaydi — DOI ni koʻrsating.");
    } catch {
      out.textContent = tr("GBIF did not answer. Try again in a minute.", "GBIF не ответил. Попробуйте через минуту.", "GBIF javob bermadi. Bir daqiqadan keyin urinib koʻring.");
    }
  });
}
