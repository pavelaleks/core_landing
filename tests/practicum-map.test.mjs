import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = fs.readFileSync(new URL("../assets/js/lib/practicum-map.js", import.meta.url), "utf8");
async function load() {
  const module = new vm.SourceTextModule(source, { context: vm.createContext({ Math, Map, encodeURIComponent, TextDecoder, Error }) });
  await module.link(() => { throw new Error("no imports expected"); }); await module.evaluate();
  return module.namespace;
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + " ≈ " + b);

test("017: Web Mercator matches the tile grid", async () => {
  const m = await load();
  near(m.mercX(-180, 0), 0); near(m.mercX(180, 0), 512); near(m.mercY(0, 0), 256);
  near(m.mercX(0, 4), 4096); near(m.mercY(0, 4), 4096);
});

test("017: the region view is covered by a few tiles, a click maps back to the place", async () => {
  const m = await load();
  const view = m.VIEWS.region, t = m.tiles(view);
  assert.ok(t.length >= 2 && t.length <= 9, "tiles: " + t.length);
  const minLeft = Math.min(...t.map(x => x.left)), maxRight = Math.max(...t.map(x => x.left + x.width));
  assert.ok(minLeft <= 0 && maxRight >= 100);
  const corner = m.toLonLat(view, 0, 0), centre = m.toLonLat(view, 1, 1);
  near(corner.lon, 46, 1e-9); near(corner.lat, 56, 1e-9); near(centre.lon, 88, 1e-9); near(centre.lat, 35, 1e-9);
});

test("017: GBIF urls carry every dataset key and the click radius", async () => {
  const m = await load();
  const url = m.tileUrl({ z: 4, x: 11, y: 5 }, ["a", "b"]);
  assert.match(url, /\/adhoc\/4\/11\/5\.mvt\?srs=EPSG:3857&datasetKey=a&datasetKey=b$/);
  assert.match(m.nearUrl(["k"], 41.0001, 71.66666, 12), /geoDistance=41.0001,71.6667,12km&datasetKey=k$/);
  assert.ok(m.clickRadiusKm(m.VIEWS.region, 900) > m.clickRadiusKm(m.VIEWS.uz, 900));
  assert.equal(m.clickRadiusKm(m.VIEWS.uz, 100000), 3);
  assert.equal(m.cellKm(m.VIEWS.region), 22);
  assert.equal(m.cellKm(m.VIEWS.uz), 12);
});

test("017: checklists stay apart from finds; datasets without coordinates are not drawn", async () => {
  const m = await load();
  const ds = [
    { key: "uz1", countries: "UZ", type: "OCCURRENCE", georeferenced: 10, university: "A" },
    { key: "uz0", countries: "UZ", type: "OCCURRENCE", georeferenced: 0, university: "A" },
    { key: "kz1", countries: "KZ", type: "CHECKLIST", georeferenced: 5, university: "B" },
    { key: "kgtj", countries: "KG; TJ", type: "OCCURRENCE", georeferenced: 3, university: "C" },
  ];
  const keys = m.layerKeys(ds);
  assert.deepEqual([...keys.UZ], ["uz1"]);
  assert.deepEqual([...keys.KZ], []);
  assert.deepEqual([...keys.checklists], ["kz1"]);
  assert.deepEqual([...keys.TJ], ["kgtj"]);
  const groups = m.byUniversity(ds, { uz1: 40 });
  assert.equal(groups[0].university, "A");
  assert.equal(groups[0].records, 40);
});

test("017: the published dataset list has keys, DOIs and licences but no authors", () => {
  const data = JSON.parse(fs.readFileSync(new URL("../data-src/practicum-gbif.json", import.meta.url), "utf8"));
  assert.equal(data.count, data.datasets.length);
  assert.match(data.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(data.count > 50);
  for (const d of data.datasets) {
    assert.match(d.key, /^[0-9a-f-]{36}$/);
    assert.match(d.doi, /^10\.15468\//);
    assert.ok(d.license);
    assert.equal("authors" in d || "creators" in d, false);
  }
});

// A tiny vector tile encoder, enough to build a GBIF-like tile: one layer, square features with "total".
function encode() {
  const varint = n => { const out = []; while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } out.push(n); return out; };
  const key = (f, w) => varint(f * 8 + w);
  const bytes = (f, arr) => [...key(f, 2), ...varint(arr.length), ...arr];
  const zz = n => (n < 0 ? -2 * n - 1 : 2 * n);
  const square = (x, y, s) => [...varint(1 << 3 | 1), ...varint(zz(x)), ...varint(zz(y)),
    ...varint(3 << 3 | 2), ...varint(zz(s)), 0, 0, ...varint(zz(s)), ...varint(zz(-s)), 0, 1 << 3 | 7];
  const feature = (geom, valueIndex) => bytes(2, [...bytes(2, [0, valueIndex]), ...key(3, 0), 3, ...bytes(4, geom)]);
  const value = n => bytes(4, [...key(6, 0), ...varint(zz(n))]);
  const layer = [...bytes(1, [...Buffer.from("occurrence")]), ...feature(square(100, 200, 10), 0), ...feature(square(512, 512, 2), 1),
    ...bytes(3, [...Buffer.from("total")]), ...value(286), ...value(1), ...key(5, 0), ...varint(1024)];
  return Uint8Array.from(bytes(3, layer));
}

test("017: vector tiles decode to centres with totals", async () => {
  const m = await load();
  const pts = m.decodeTile(encode());
  assert.equal(pts.length, 2);
  assert.equal(pts[0].total, 286);
  near(pts[0].x, 105 / 1024); near(pts[0].y, 205 / 1024);
  assert.equal(pts[1].total, 1);
  assert.ok(pts[1].x > 0.5 && pts[1].x < 0.51 && pts[1].y > 0.5 && pts[1].y < 0.51);
  assert.deepEqual([...m.decodeTile(new Uint8Array(0))], []);
  assert.ok(m.dotRadius(1) < m.dotRadius(1000) && m.dotRadius(1e9) === 5);
});
