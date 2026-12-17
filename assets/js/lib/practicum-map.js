/* Practicum map (task 017): Web Mercator maths, GBIF tile and search URLs, dataset layers.
   Pure functions, no DOM: the page script draws, the tests check the numbers. */

const TILE = 512;
const GBIF = "https://api.gbif.org";

export const VIEWS = {
  region: { z: 4, lon: [46, 88], lat: [35, 56] },
  uz: { z: 5, lon: [55.5, 74], lat: [37, 46] },
};

const world = z => TILE * 2 ** z;
export const mercX = (lon, z) => (lon + 180) / 360 * world(z);
export function mercY(lat, z) {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * world(z);
}

/* The view's rectangle in world pixels at its zoom. */
export function frame(view) {
  const x0 = mercX(view.lon[0], view.z), x1 = mercX(view.lon[1], view.z);
  const y0 = mercY(view.lat[1], view.z), y1 = mercY(view.lat[0], view.z);
  return { x0, y0, w: x1 - x0, h: y1 - y0 };
}

/* Tiles covering the view, each placed in percent of the view box. */
export function tiles(view) {
  const f = frame(view), out = [];
  for (let x = Math.floor(f.x0 / TILE); x * TILE < f.x0 + f.w; x++) {
    for (let y = Math.floor(f.y0 / TILE); y * TILE < f.y0 + f.h; y++) {
      out.push({ z: view.z, x, y,
        left: (x * TILE - f.x0) / f.w * 100, top: (y * TILE - f.y0) / f.h * 100,
        width: TILE / f.w * 100, height: TILE / f.h * 100 });
    }
  }
  return out;
}

/* A point of the view box (fractions 0..1) back to longitude and latitude. */
export function toLonLat(view, fx, fy) {
  const f = frame(view), W = world(view.z);
  const lon = (f.x0 + fx * f.w) / W * 360 - 180;
  const n = Math.PI * (1 - 2 * (f.y0 + fy * f.h) / W);
  return { lon, lat: Math.atan(Math.sinh(n)) * 180 / Math.PI };
}

/* Search radius for a click: about 12 screen pixels at the current scale, never below 3 km. */
export function clickRadiusKm(view, boxWidthPx) {
  const f = frame(view);
  const kmPerWorldPx = 40075 / world(view.z);
  const midLat = (view.lat[0] + view.lat[1]) / 2;
  return Math.max(3, Math.round(12 * f.w / Math.max(1, boxWidthPx) * kmPerWorldPx * Math.cos(midLat * Math.PI / 180)));
}

/* SVG path of country rings in view-box percent units (viewBox 0 0 100 H). */
export function ringsPath(rings, view) {
  const f = frame(view);
  return rings.map(ring => ring.map(([lon, lat], i) =>
    (i ? "L" : "M") + ((mercX(lon, view.z) - f.x0) / f.w * 100).toFixed(2) + " " + ((mercY(lat, view.z) - f.y0) / f.w * 100).toFixed(2)
  ).join("") + "Z").join("");
}

const keysQuery = keys => keys.map(k => "datasetKey=" + encodeURIComponent(k)).join("&");

/* GBIF vector tile: occurrences binned into small squares, each with a "total". */
export function tileUrl(tile, keys) {
  return GBIF + "/v2/map/occurrence/adhoc/" + tile.z + "/" + tile.x + "/" + tile.y + ".mvt?srs=EPSG:3857&" + keysQuery(keys);
}

/* Minimal Mapbox Vector Tile reader: the centre of every feature and its "total", in tile fractions 0..1. */
export function decodeTile(bytes) {
  let pos = 0;
  const varint = () => { let r = 0, s = 0, c; do { c = bytes[pos++]; r += (c & 0x7f) * 2 ** s; s += 7; } while (c >= 0x80); return r; };
  const zigzag = n => (n % 2 ? -(n + 1) / 2 : n / 2);
  function fields(end, onField) {
    while (pos < end) {
      const key = varint(), field = Math.floor(key / 8), wire = key & 7;
      if (wire === 0) onField(field, varint());
      else if (wire === 2) { const len = varint(), stop = pos + len; onField(field, null, stop); pos = stop; }
      else if (wire === 5) pos += 4;
      else if (wire === 1) pos += 8;
      else throw new Error("bad wire type " + wire);
    }
  }
  const out = [];
  fields(bytes.length, (field, _v, layerEnd) => {
    if (field !== 3) return;
    let extent = 4096; const keys = [], values = [], feats = [];
    fields(layerEnd, (f, v, end) => {
      if (f === 5) extent = v;
      else if (f === 3) keys.push(new TextDecoder().decode(bytes.subarray(pos, end)));
      else if (f === 4) { let val = 0; fields(end, (vf, vv) => { if (vv != null) val = vf === 6 ? zigzag(vv) : vv; }); values.push(val); }
      else if (f === 2) {
        const feat = { tags: [], geom: [] };
        fields(end, (ff, fv, fend) => {
          if (ff === 2 || ff === 4) { const arr = ff === 2 ? feat.tags : feat.geom; while (pos < fend) arr.push(varint()); }
        });
        feats.push(feat);
      }
    });
    for (const feat of feats) {
      let x = 0, y = 0, sx = 0, sy = 0, n = 0;
      for (let i = 0; i < feat.geom.length;) {
        const cmd = feat.geom[i] & 7, count = feat.geom[i++] >> 3;
        if (cmd === 7) continue;
        for (let k = 0; k < count; k++) { x += zigzag(feat.geom[i++]); y += zigzag(feat.geom[i++]); sx += x; sy += y; n++; }
      }
      if (!n) continue;
      let total = 1;
      for (let t = 0; t + 1 < feat.tags.length; t += 2) if (keys[feat.tags[t]] === "total") total = values[feat.tags[t + 1]];
      out.push({ x: sx / n / extent, y: sy / n / extent, total });
    }
  });
  return out;
}

/* Dot radius in CSS pixels: one find is small, a thousand is at most 5 px. */
export const dotRadius = total => Math.min(5, 1.5 + Math.log10(Math.max(1, total)) * 1.2);

/* GBIF bins finds into squares of about 6.5 tile pixels (it ignores squareSize): their size on the ground, km. */
export function cellKm(view) {
  const midLat = (view.lat[0] + view.lat[1]) / 2;
  return Math.round(6.5 * 40075 / world(view.z) * Math.cos(midLat * Math.PI / 180));
}

export function nearUrl(keys, lat, lon, km, limit = 5) {
  return GBIF + "/v1/occurrence/search?limit=" + limit + "&hasCoordinate=true&geoDistance=" + lat.toFixed(4) + "," + lon.toFixed(4) + "," + km + "km&" + keysQuery(keys);
}

export const datasetUrl = key => GBIF + "/v1/dataset/" + encodeURIComponent(key);

/* Map layers: real finds by country, and checklists apart (their points are district centres). */
export const LAYERS = [
  { id: "UZ", color: "#0e7c6b", test: d => d.type !== "CHECKLIST" && d.countries.includes("UZ") },
  { id: "KZ", color: "#2b6cb0", test: d => d.type !== "CHECKLIST" && d.countries.includes("KZ") },
  { id: "TJ", color: "#b4325a", test: d => d.type !== "CHECKLIST" && d.countries.includes("TJ") },
  { id: "checklists", color: "#a8530a", test: d => d.type === "CHECKLIST" },
];

export function layerKeys(datasets) {
  const out = {};
  for (const layer of LAYERS) out[layer.id] = datasets.filter(d => d.georeferenced > 0 && layer.test(d)).map(d => d.key);
  return out;
}

/* Datasets grouped by university, largest first, for the list under the map. */
export function byUniversity(datasets, counts = {}) {
  const groups = new Map();
  for (const d of datasets) {
    const n = counts[d.key] ?? d.georeferenced;
    if (!groups.has(d.university)) groups.set(d.university, { university: d.university, countries: d.countries, records: 0, datasets: [] });
    const g = groups.get(d.university);
    g.records += n;
    g.datasets.push({ ...d, records: n });
  }
  for (const g of groups.values()) g.datasets.sort((a, b) => b.records - a.records);
  return [...groups.values()].sort((a, b) => b.records - a.records);
}
