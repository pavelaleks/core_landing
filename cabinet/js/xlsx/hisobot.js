// Формы 1–18 в министерском шаблоне «Hisobot ilova» из forms_export() — в браузере.
// Порт export/export_forms.py один к одному: тот же SPEC, те же строки и тот же лист пояснений.
// Проверка: dev/xlsx_check.mjs собирает файл этим модулем, export/verify_roundtrip.py читает его
// разбором архива и сверяет числа с forms_export.

import { readZip, writeZip, text } from './zip.js';

// Колонки-«паспорт» строки (номер колонки Excel): n — №, region — вилоят, otm — вуз, unit — кафедра.
export const SPEC = {
  '1':  ['row',   { 1: 'n', 2: 'region', 3: 'otm' }],
  '2':  ['row',   { 3: 'n', 4: 'region', 5: 'otm' }],
  '3':  ['group', { 1: 'region', 2: 'otm' }],
  '3a': ['row',   { 2: 'n', 3: 'region', 4: 'otm' }],
  '4':  ['list',  { 1: 'n', 2: 'region', 3: 'otm' }],
  '5':  ['group', { 1: 'region', 2: 'otm' }],
  '6':  ['group', { 1: 'otm', 2: 'unit' }],
  '7':  ['group', { 1: 'otm', 2: 'unit' }],
  '8':  ['list',  { 1: 'n', 2: 'otm', 3: 'unit' }],
  '9':  ['list',  { 1: 'n', 2: 'otm', 3: 'unit' }],
  '10': ['list',  { 1: 'otm', 2: 'unit' }],
  '11': ['row',   { 1: 'n', 2: 'otm', 3: 'unit' }],
  '12': ['list',  { 1: 'n', 2: 'otm', 3: 'unit' }],
  '13': ['group', { 1: 'n', 2: 'otm', 3: 'unit' }],
  'vaqtida': ['list', { 1: 'n', 2: 'unit' }],
  '14': ['row',   { 1: 'n', 2: 'otm', 3: 'unit' }],
  '15': ['list',  { 1: 'n', 2: 'otm', 3: 'unit' }],
  '16': ['list',  { 1: 'unit' }],
  '17': ['list',  { 1: 'n', 2: 'unit' }],
  '18': ['row',   { 1: 'n', 2: 'region', 3: 'unit' }],
};
const NONE_TEXT = 'мавжуд эмас';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const unesc = s => s.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function formId(name) {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (n.startsWith('вақтида')) return 'vaqtida';
  const m = n.match(/^(\d{1,2})\s*([aа])?[\s-]*шакл/);
  return m ? m[1] + (m[2] ? 'a' : '') : null;
}

function subject(data, ending) {
  const u = data.unit;
  if (u.kind === 'department') return `${u.name} ${ending}`;
  if (!/(университети|институти|факультети)$/.test(u.name)) return `${u.name} ${ending}`;
  return ending.startsWith('кафедраси') ? u.name + ending.slice('кафедраси'.length) : u.name;
}

function colName(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function colNum(s) {
  let n = 0;
  for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

// ---------------------------------------------------------------- стили

// Добавляет к styles.xml шрифты, заливку, рамку и xf-комбинации; возвращает индексы стилей.
function addStyles(xml) {
  const count = (tag) => Number(xml.match(new RegExp(`<${tag} count="(\\d+)"`))[1]);
  const fonts0 = count('fonts'), fills0 = count('fills'), borders0 = count('borders'), xfs0 = count('cellXfs');
  const tnr = (extra) => `<font>${extra}<sz val="10"/><name val="Times New Roman"/></font>`;
  const newFonts = [
    tnr(''),                                   // обычный
    tnr('<b/>'),                               // итог
    tnr('<i/><color rgb="FF404040"/>'),        // строки кафедр под итогом вуза
    '<font><b/><sz val="12"/><name val="Calibri"/></font>',  // заголовок пояснений
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',  // подзаголовок пояснений
  ];
  xml = xml.replace(/<fonts count="\d+">([\s\S]*?)<\/fonts>/,
    (_, inner) => `<fonts count="${fonts0 + newFonts.length}">${inner}${newFonts.join('')}</fonts>`);
  xml = xml.replace(/<fills count="\d+">([\s\S]*?)<\/fills>/,
    (_, inner) => `<fills count="${fills0 + 1}">${inner}<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill></fills>`);
  const side = s => `<${s} style="thin"><color rgb="FF808080"/></${s}>`;
  xml = xml.replace(/<borders count="\d+">([\s\S]*?)<\/borders>/,
    (_, inner) => `<borders count="${borders0 + 1}">${inner}<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border></borders>`);
  const yellow = fills0, thin = borders0;
  const xfs = [];
  const idx = {};
  for (const font of [0, 1, 2]) for (const h of ['left', 'center']) for (const fill of [0, 1]) {
    idx[`${font}${h}${fill}`] = xfs0 + xfs.length;
    xfs.push(`<xf numFmtId="0" fontId="${fonts0 + font}" fillId="${fill ? yellow : 0}" borderId="${thin}" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"${fill ? ' applyFill="1"' : ''}><alignment horizontal="${h}" vertical="top" wrapText="1"/></xf>`);
  }
  idx.title = xfs0 + xfs.length; xfs.push(`<xf numFmtId="0" fontId="${fonts0 + 3}" fillId="0" borderId="0" xfId="0" applyFont="1"/>`);
  idx.head = xfs0 + xfs.length; xfs.push(`<xf numFmtId="0" fontId="${fonts0 + 4}" fillId="0" borderId="0" xfId="0" applyFont="1"/>`);
  idx.wrap = xfs0 + xfs.length; xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>');
  xml = xml.replace(/<cellXfs count="\d+">([\s\S]*?)<\/cellXfs>/,
    (_, inner) => `<cellXfs count="${xfs0 + xfs.length}">${inner}${xfs.join('')}</cellXfs>`);
  return { xml, idx };
}

function cellXml(ref, style, value) {
  if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${style}"/>`;
  if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

// ---------------------------------------------------------------- лист формы

function fillSheet(xml, f, data, opts, styles, missingCols) {
  const [kind, ident] = SPEC[f];
  const isDep = data.unit.kind === 'department';
  const otm = data.org.university || data.org.name;
  const region = data.org.region || '';

  // заголовок формы и годы в шапке
  xml = xml.replace(/\{subject:([^}]*)\}/g, (_, end) => esc(subject(data, unesc(end)))).replace(/\{year\}/g, String(data.year));

  // ширина — как ws.max_column; последняя строка — последняя строка с ячейками
  const dim = xml.match(/<dimension ref="[A-Z]+\d+:([A-Z]+)\d+"\/>/);
  const width = dim ? colNum(dim[1]) : 1;
  let lastRow = 0;
  for (const m of xml.matchAll(/<row r="(\d+)"[^>]*>(?!<\/row>)/g)) lastRow = Math.max(lastRow, Number(m[1]));
  // пустые строки-хвосты шаблона (<row r="8"></row>) убираем, чтобы не было двух строк с одним номером
  xml = xml.replace(/<row r="(\d+)"[^>]*><\/row>/g, (s, r) => (Number(r) > lastRow ? '' : s));
  xml = xml.replace(/<row r="(\d+)"[^>]*\/>/g, (s, r) => (Number(r) > lastRow ? '' : s));

  const rows = (data.forms && data.forms[f]) || [];
  let out;
  if (kind === 'row' || kind === 'group') {
    const total = rows.filter(x => x.kind === 'total').map(x => [x, 'total']);
    const detail = opts.detail && !isDep ? rows.filter(x => x.kind === 'unit').map(x => [x, 'detail']) : [];
    out = total.concat(detail);
  } else {
    out = rows.map(x => [x, 'item']);
  }
  if (!out.length) out = [[{ unit_name: data.unit.name, cells: {} }, 'none']];

  const identCols = Object.keys(ident).map(Number);
  const firstFree = (() => { for (let c = 1; c <= width; c++) if (!identCols.includes(c)) return c; return 1; })();
  let r = lastRow + 1;
  let n = 0;
  const rowsXml = [];
  for (const [x, role] of out) {
    n += 1;
    const unitName = x.unit_name || '';
    const uname = (isDep || ['detail', 'item', 'none'].includes(role)) ? unitName : '';
    const idv = { n, region, otm, unit: uname };
    if (role === 'detail' && !Object.values(ident).includes('unit')) idv.otm = unitName;
    if (f === '18' && role === 'total' && !isDep) idv.unit = otm;
    const cells = x.cells || {};
    let miss = new Set();
    if (kind === 'row') miss = missingCols.get(`${f}|${role !== 'total' || isDep ? unitName : '*'}`) || new Set();
    if ((f === '3' || f === '3a') && role === 'total') miss = missingCols.get('3|*') || new Set();
    const font = role === 'total' && (x.key == null || x.key === 'total') ? 1 : role === 'detail' ? 2 : 0;
    const cs = [];
    for (let col = 1; col <= width; col++) {
      let v = null;
      if (ident[col]) v = idv[ident[col]] || null;
      else if (cells[String(col)] !== undefined && cells[String(col)] !== null) v = cells[String(col)];
      if (role === 'none' && col === firstFree) v = NONE_TEXT;
      const h = typeof v === 'string' ? 'left' : 'center';
      const yellow = miss.has(col) && v === null ? 1 : 0;
      cs.push(cellXml(colName(col) + r, styles.idx[`${font}${h}${yellow}`], v));
    }
    rowsXml.push(`<row r="${r}">${cs.join('')}</row>`);
    r += 1;
  }
  xml = xml.replace('</sheetData>', rowsXml.join('') + '</sheetData>');
  xml = xml.replace(/<sheetData\/>/, `<sheetData>${rowsXml.join('')}</sheetData>`);
  xml = xml.replace(/<dimension ref="([A-Z]+\d+):[A-Z]+\d+"\/>/, `<dimension ref="$1:${colName(width)}${r - 1}"/>`);
  return { xml, rows: out[0][1] === 'none' ? 0 : n };
}

// ---------------------------------------------------------------- лист пояснений

function notesSheet(data, opts, styles) {
  const u = data.unit;
  const isDep = u.kind === 'department';
  const lines = [
    ['Выгрузка из кабинета CORE'],
    ['Подразделение', u.name], ['Год', data.year],
    ['Сформировано', String(data.generated_at || '').slice(0, 16).replace('T', ' ')],
    ['Строки по кафедрам', opts.detail && !isDep ? 'да' : !isDep ? 'нет (только итог вуза)' : '—'],
    [],
    ['Как посчитано'],
    ['', 'Итог вуза считается заново по всем кафедрам: статья соавторов с двух кафедр, совместитель '
       + 'и общий проект входят в итог один раз, поэтому итог может быть меньше суммы строк кафедр.'],
    ['', 'Форма 2 — только основной штат; возраст = отчётный год − год рождения.'],
    ['', 'Формы 6, 7, «Самарадорлик» = (защитились + сдали в совет) / обучающиеся на III курсе × 100. '
       + 'Трактовка CORE: в файлах кафедр её считают по-разному — уточнить у министерства.'],
    ['', '«Вақтида»: защита не позже 3 лет после приказа о приёме.'],
    ['', 'Форма 15: сумма проекта в сумах (в кабинете хранится в млн сум).'],
    [],
    ['Не введено вручную (ячейки жёлтые)'],
  ];
  const miss = data.missing || [];
  if (!miss.length) lines.push(['', 'всё введено']);
  for (const m of miss) lines.push([`форма ${m.form}, кол. ${m.col}`, m.label, m.unit_name]);
  const rows = lines.map((line, i) => {
    const r = i + 1;
    const style = r === 1 ? styles.idx.title : (r === 7 || r === 14) ? styles.idx.head : r >= 8 ? styles.idx.wrap : 0;
    const cs = line.map((v, j) => {
      const ref = colName(j + 1) + r;
      const s = j === 0 ? style : (r >= 8 ? styles.idx.wrap : 0);
      if (v === '' || v === null || v === undefined) return '';
      return typeof v === 'number' ? `<c r="${ref}" s="${s}"><v>${v}</v></c>`
        : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    }).join('');
    return `<row r="${r}">${cs}</row>`;
  });
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<dimension ref="A1:C${lines.length}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + '<cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="2" width="90" customWidth="1"/>'
    + '<col min="3" max="3" width="40" customWidth="1"/></cols>'
    + `<sheetData>${rows.join('')}</sheetData></worksheet>`;
}

// ---------------------------------------------------------------- книга

/**
 * template — ArrayBuffer шаблона, data — ответ forms_export(), opts {detail, notes=true}.
 * Возвращает { bytes: Uint8Array, stats: {форма: строк} }.
 */
export async function buildHisobot(template, data, opts = {}) {
  opts = { detail: false, notes: true, ...opts };
  const files = await readZip(template);
  const get = name => text(files.get(name));
  const missingCols = new Map();
  for (const m of data.missing || []) {
    for (const key of [`${m.form}|${m.unit_name}`, `${m.form}|*`]) {
      if (!missingCols.has(key)) missingCols.set(key, new Set());
      missingCols.get(key).add(Number(m.col));
    }
  }
  const styles = addStyles(get('xl/styles.xml'));
  files.set('xl/styles.xml', new TextEncoder().encode(styles.xml));

  let wb = get('xl/workbook.xml');
  let rels = get('xl/_rels/workbook.xml.rels');
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/Id="([^"]+)"/)[1];
    const t = m[0].match(/Target="([^"]+)"/)[1];
    target[id] = t.startsWith('/') ? t.slice(1) : 'xl/' + t;
  }
  const stats = {};
  let maxSheetId = 0;
  for (const m of wb.matchAll(/<sheet\b[^>]*\/>/g)) {
    const name = m[0].match(/name="([^"]+)"/)[1].replace(/&amp;/g, '&');
    const rid = m[0].match(/r:id="([^"]+)"/)[1];
    maxSheetId = Math.max(maxSheetId, Number(m[0].match(/sheetId="(\d+)"/)[1]));
    const f = formId(name);
    if (!SPEC[f]) continue;
    const path = target[rid];
    const res = fillSheet(get(path), f, data, opts, styles, missingCols);
    files.set(path, new TextEncoder().encode(res.xml));
    stats[f] = res.rows;
  }

  if (opts.notes) {
    const path = 'xl/worksheets/sheet_core_notes.xml';
    files.set(path, new TextEncoder().encode(notesSheet(data, opts, styles)));
    const rid = 'rIdCoreNotes';
    rels = rels.replace('</Relationships>',
      `<Relationship Id="${rid}" Type="${NS_R}/worksheet" Target="/${path}"/></Relationships>`);
    wb = wb.replace('</sheets>',
      `<sheet xmlns:r="${NS_R}" name="CORE — пояснения" sheetId="${maxSheetId + 1}" state="visible" r:id="${rid}"/></sheets>`);
    let ct = get('[Content_Types].xml');
    ct = ct.replace('</Types>', `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
    files.set('[Content_Types].xml', new TextEncoder().encode(ct));
    files.set('xl/workbook.xml', new TextEncoder().encode(wb));
    files.set('xl/_rels/workbook.xml.rels', new TextEncoder().encode(rels));
  }
  // [Content_Types].xml — первым, как у Excel
  const order = ['[Content_Types].xml', ...[...files.keys()].filter(k => k !== '[Content_Types].xml')];
  const bytes = await writeZip(order.map(name => ({ name, data: files.get(name) })));
  return { bytes, stats };
}

export function fileName(data, detail) {
  const u = data.unit;
  const safe = s => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `Hisobot_ilova_${data.year}_${safe(u.name)}${detail ? '_по_кафедрам' : ''}.xlsx`;
}
