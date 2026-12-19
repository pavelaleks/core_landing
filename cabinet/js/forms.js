// Форма записи реестра по описанию полей из entities.js.
// buildForm(def, row, ctx) → { node, collect(), validate() }
import { h, typeahead } from './ui.js';
import { rpc } from './api.js';
import { O, label } from './entities.js';

const profileFields = ['birth_year', 'sex', 'degree', 'academic_title', 'h_index', 'scopus_author_id', 'orcid'];
const profileLabels = { shared: 'общая карточка', foreign: 'данные ведёт другой вуз' };
const profileHints = {
  local: 'Изменения ФИО и года рождения обновят карточку во всех реестрах вуза.',
  shared: 'ФИО общей карточки меняет администратор CORE. Карточку можно привязать к отчёту.',
  foreign: 'Личные данные ведёт другой вуз. Для этой формы выберите карточку своего вуза.',
};

const peopleSearch = ctx => async q => {
  const list = await rpc('cab_people', { p_org: ctx.orgId, p_q: q, p_unit: ctx.unit }).catch(() => []);
  return list.map(p => ({
    label: p.full_name, value: p,
    sub: [p.orcid, p.birth_year, p.unit_name, p.degree && p.degree !== 'none' ? label(O.degree, p.degree) : null,
      profileLabels[p.report_profile]].filter(Boolean).join(' · '),
  }));
};

function unitSelect(ctx, value) {
  const sel = h('select', { class: 'inp', 'aria-label': 'Кафедра автора' });
  sel.append(h('option', { value: ctx.unit }, `${ctx.unitName} (наша)`));
  const byParent = new Map();
  for (const u of ctx.units.filter(u => u.kind === 'department' && u.id !== ctx.unit && !u.valid_to)) {
    const p = ctx.unitsById[u.parent_id]?.name || 'Вуз';
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(u);
  }
  for (const [p, us] of [...byParent].sort((a, b) => a[0].localeCompare(b[0], 'ru'))) {
    sel.append(h('optgroup', { label: p }, us.map(u => h('option', { value: u.id }, u.name))));
  }
  sel.append(h('option', { value: '' }, 'внешний соавтор (не из вуза)'));
  sel.value = value === undefined ? ctx.unit : (value || '');
  return sel;
}

export function buildForm(def, row, ctx) {
  const ro = !!ctx.readOnly;
  const state = { ...row };
  const inputs = {};          // k → элемент ввода
  const boxes = {};           // k → .fld
  const extra = {};           // сложные поля: k → { collect, validate }
  const msgs = {};
  const root = h('div');
  let applyPerson;
  let reportProfile = row.report_profile;
  let fset = null, frow = null;
  const newGroup = title => {
    fset = h('fieldset', { class: 'fset' }, title ? h('legend', null, title) : null);
    frow = h('div', { class: 'frow' });
    fset.append(frow); root.append(fset);
  };
  newGroup(null);

  const fld = (f, control, hint) => {
    const id = 'f-' + f.k + '-' + Math.random().toString(36).slice(2, 7);
    if (control && control.tagName && ['INPUT', 'SELECT', 'TEXTAREA'].includes(control.tagName)) control.id = id;
    const msg = h('div', { 'aria-live': 'polite' });
    msgs[f.k] = msg;
    const prev = f.prev && row[f.prev] != null ? h('div', { class: 'hint' }, `в прошлом году: ${row[f.prev]}${f.k === 'readiness' ? ' %' : ''}`) : null;
    const box = h('div', { class: `fld ${f.w ? 'w' + f.w : ''}` },
      f.t === 'bool' ? null : h('label', { for: id }, f.l, f.req ? h('span', { class: 'req', title: 'обязательно' }, '*') : null),
      control, prev, (hint || f.hint) ? h('div', { class: 'hint' }, hint || f.hint) : null, msg);
    boxes[f.k] = box;
    frow.append(box);
    return box;
  };

  const onChange = () => { refreshWhen(); };

  for (const f of def.fields) {
    if (f.group !== undefined) { newGroup(f.group); continue; }
    if (f.t === 'person') { personBlock(f); continue; }
    if (profileFields.includes(f.k) && inputs[f.k]) continue;
    let el;
    switch (f.t) {
      case 'textarea': el = h('textarea', { class: 'inp', rows: 3, value: state[f.k] ?? '' }); break;
      case 'int': case 'num':
        el = h('input', { class: 'inp num', type: 'text', inputmode: f.t === 'int' ? 'numeric' : 'decimal', value: state[f.k] ?? '' }); break;
      case 'date': el = h('input', { class: 'inp', type: 'date', value: state[f.k] ?? '' }); break;
      case 'select':
        el = h('select', { class: 'inp' }, f.req ? null : h('option', { value: '' }, '—'),
          f.opts.map(([v, l]) => h('option', { value: v }, l)));
        el.value = state[f.k] ?? (f.req ? f.opts[0][0] : '');
        break;
      case 'bool': {
        el = h('input', { type: 'checkbox', checked: !!state[f.k] });
        const lab = h('label', { class: 'chk' }, el, f.l);
        inputs[f.k] = el; el.disabled = ro;
        el.addEventListener('change', onChange);
        fld(f, lab);
        continue;
      }
      case 'specialty': specialtyField(f); continue;
      case 'person-or-text': personOrText(f); continue;
      case 'authors': authorsField(f); continue;
      case 'members': membersField(f); continue;
      case 'candidate': candidateField(f); continue;
      default: el = h('input', { class: 'inp', type: 'text', value: state[f.k] ?? '' });
    }
    inputs[f.k] = el;
    if (ro) el.disabled = true;
    el.addEventListener('change', () => { onChange(); validateField(f, true); });
    el.addEventListener('blur', () => validateField(f, true));
    fld(f, el);
  }

  // ---- человек: поиск в базе вуза или новый
  function personBlock(f) {
    const name = h('input', { class: 'inp', type: 'text', value: state.full_name ?? '', placeholder: 'Начните вводить фамилию' });
    const linked = h('div');
    inputs.full_name = name;
    const showLinked = () => {
      linked.replaceChildren();
      if (!state.person_id) return;
      linked.append(h('div', { class: 'linked' },
        h('span', null, profileHints[reportProfile] || 'Карточка человека связана с этой записью реестра.'),
        ro ? null : h('button', { type: 'button', class: 'btn ghost sm', onclick: () => {
          state.person_id = null;
          reportProfile = null;
          showLinked();
          validateField({ k: 'full_name', req: true, l: 'ФИО' }, true);
        } }, 'Отвязать')));
    };
    const box = fld({ ...f, k: 'full_name' }, h('div', { style: { position: 'relative' } }, name), state.person_id ? null : 'Если человек уже есть в базе вуза (например, совместитель), выберите его из списка');
    box.append(linked);
    showLinked();
    name.disabled = ro;
    applyPerson = person => {
      state.person_id = person.id;
      reportProfile = person.report_profile;
      name.value = person.full_name ?? '';
      for (const k of profileFields) {
        const el = inputs[k];
        if (!el || (k === 'degree' && !f.fields.includes(k))) continue;
        el.value = person[k] ?? (k === 'degree' ? 'none' : '');
      }
      showLinked();
      validateField({ k: 'full_name', req: true, l: 'ФИО' }, true);
    };
    if (!ro) typeahead({ input: name, search: peopleSearch(ctx), onPick: it => applyPerson(it.value) });
    name.addEventListener('blur', () => validateField({ k: 'full_name', req: true, l: 'ФИО' }, true));
    // поля человека — сразу после ФИО, в порядке из описания
    for (const k of f.fields) {
      const sub = def.fields.find(x => x.k === k);
      if (!sub) continue;
      let el;
      if (sub.t === 'select') {
        el = h('select', { class: 'inp' }, sub.req ? null : h('option', { value: '' }, '—'), sub.opts.map(([v, l]) => h('option', { value: v }, l)));
        el.value = state[k] ?? (sub.req ? sub.opts[0][0] : '');
      } else {
        el = h('input', { class: 'inp' + (sub.t === 'int' ? ' num' : ''), type: 'text', inputmode: sub.t === 'int' ? 'numeric' : undefined, value: state[k] ?? '' });
      }
      inputs[k] = el; el.disabled = ro;
      el.addEventListener('blur', () => validateField(sub, true));
      el.addEventListener('change', () => validateField(sub, true));
      fld(sub, el);
    }
  }

  function specialtyField(f) {
    const el = h('input', { class: 'inp', type: 'text', value: state[f.k] ?? '', placeholder: 'шифр или название, например 01.01.06' });
    const name = h('div', { class: 'hint' }, row.specialty_name ? row.specialty_name : '');
    inputs[f.k] = el; el.disabled = ro;
    const box = fld(f, h('div', { style: { position: 'relative' } }, el));
    box.insertBefore(name, msgs[f.k]);
    if (!ro) typeahead({ input: el, minLen: 1, search: async q => (await rpc('cab_specialties', { p_q: q }).catch(() => []))
      .map(s => ({ label: `${s.code} — ${s.name}`, sub: [s.name_ru, s.priority ? 'приоритетная по УП-98' : ''].filter(Boolean).join(' · '), value: s })),
      onPick: it => { el.value = it.value.code; name.textContent = it.value.name; validateField(f, true); } });
    el.addEventListener('blur', () => validateField(f, true));
  }

  function personOrText(f) {
    const el = h('input', { class: 'inp', type: 'text', value: row[f.k] ?? '', placeholder: 'ФИО — из базы вуза или вручную' });
    const tag = h('div', { class: 'hint' });
    let pid = row[f.pid] || null;
    const show = () => { tag.textContent = pid ? 'связан с карточкой сотрудника вуза' : (el.value ? 'внешний — сохраним как текст' : ''); };
    inputs[f.k] = el; el.disabled = ro;
    const box = fld(f, h('div', { style: { position: 'relative' } }, el));
    box.insertBefore(tag, msgs[f.k]);
    show();
    el.addEventListener('input', () => { pid = null; show(); });
    if (!ro) typeahead({ input: el, search: peopleSearch(ctx), onPick: it => { pid = it.value.id; el.value = it.value.full_name; show(); validateField(f, true); } });
    el.addEventListener('blur', () => validateField(f, true));
    extra[f.k] = { collect: () => ({ [f.pid]: pid || '', [f.txt]: pid ? '' : el.value.trim() }) };
  }

  function authorsField(f) {
    const list = h('div', { class: 'sublist' });
    const rows = [];
    const add = (a = {}) => {
      const name = h('input', { class: 'inp', type: 'text', value: a.name ?? '', placeholder: 'ФИО автора' });
      const unit = unitSelect(ctx, a.person_id || a.name ? (a.unit_id || '') : undefined);
      const st = h('input', { type: 'checkbox', checked: !!a.is_student, title: 'студент' });
      const r = { pid: a.person_id || null, name, unit, st };
      const rm = h('button', { type: 'button', class: 'rm', 'aria-label': 'Убрать автора', onclick: () => { rows.splice(rows.indexOf(r), 1); line.remove(); renum(); } }, '×');
      const ord = h('span', { class: 'ord' });
      const line = h('div', { class: 'subrow' }, ord, h('div', { style: { position: 'relative' } }, name), unit,
        h('label', { class: 'chk small' }, st, 'студент'), ro ? h('span') : rm);
      name.addEventListener('input', () => { r.pid = null; });
      if (!ro) typeahead({ input: name, search: peopleSearch(ctx), onPick: it => {
        r.pid = it.value.id; name.value = it.value.full_name;
        if (it.value.unit_id && [...unit.options].some(o => o.value === it.value.unit_id)) unit.value = it.value.unit_id;
      } });
      [name, unit, st].forEach(x => { x.disabled = ro; });
      rows.push(r); list.append(line); renum();
      return r;
    };
    const renum = () => [...list.children].forEach((l, i) => { l.firstChild.textContent = i + 1; });
    (state.authors || []).forEach(add);
    if (!rows.length && !ro) add();
    const btn = ro ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => add().name.focus() }, '+ автор');
    fld(f, h('div', null, list, btn), 'Порядок — как в публикации. Соавторы с других кафедр увидят работу у себя.');
    extra[f.k] = {
      collect: () => ({ authors: rows.filter(r => r.name.value.trim()).map(r => ({
        person_id: r.pid || '', name: r.pid ? '' : r.name.value.trim(), unit_id: r.unit.value, is_student: r.st.checked })) }),
      validate: () => {
        const filled = rows.filter(r => r.name.value.trim());
        if (!filled.length) return { err: 'Добавьте хотя бы одного автора' };
        if (!filled.some(r => r.unit.value === ctx.unit)) return { err: 'Среди авторов нет сотрудника вашей кафедры — тогда работу вносит его кафедра' };
        return null;
      },
    };
  }

  function membersField(f) {
    const list = h('div', { class: 'sublist' });
    const rows = [];
    const add = (m = {}) => {
      const name = h('input', { class: 'inp', type: 'text', value: m.name ?? '', placeholder: 'ФИО исполнителя' });
      const cat = h('select', { class: 'inp' }, O.memberCat.map(([v, l]) => h('option', { value: v }, l)));
      cat.value = m.category || 'staff';
      const iti = h('input', { type: 'checkbox', checked: !!m.is_iti });
      const r = { pid: m.person_id || null, name, cat, iti };
      const line = h('div', { class: 'subrow' }, h('span', { class: 'ord' }), h('div', { style: { position: 'relative' } }, name), cat,
        h('label', { class: 'chk small', title: 'участник инновационной группы (формы 5, 18)' }, iti, 'ИТИ'),
        ro ? h('span') : h('button', { type: 'button', class: 'rm', 'aria-label': 'Убрать', onclick: () => { rows.splice(rows.indexOf(r), 1); line.remove(); renum(); } }, '×'));
      name.addEventListener('input', () => { r.pid = null; });
      if (!ro) typeahead({ input: name, search: peopleSearch(ctx), onPick: it => { r.pid = it.value.id; name.value = it.value.full_name; } });
      [name, cat, iti].forEach(x => { x.disabled = ro; });
      rows.push(r); list.append(line); renum();
      return r;
    };
    const renum = () => [...list.children].forEach((l, i) => { l.firstChild.textContent = i + 1; });
    (state.members || []).forEach(add);
    const btn = ro ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => add().name.focus() }, '+ исполнитель');
    fld(f, h('div', null, list, btn));
    extra[f.k] = { collect: () => ({ members: rows.filter(r => r.name.value.trim()).map(r => ({
      person_id: r.pid || '', name: r.pid ? '' : r.name.value.trim(), category: r.cat.value, is_iti: r.iti.checked })) }) };
  }

  function candidateField(f) {
    const el = h('select', { class: 'inp' }, h('option', { value: '' }, '— не из реестра докторантов —'),
      (ctx.candidates || []).map(c => h('option', { value: c.id }, `${c.full_name} · ${c.specialty_code || 'без шифра'}`)));
    el.value = state[f.k] || '';
    inputs[f.k] = el; el.disabled = ro;
    el.addEventListener('change', () => {
      const c = (ctx.candidates || []).find(x => x.id === el.value);
      if (!c) return;
      applyPerson({ ...c, id: c.person_id });
      if (inputs.degree) inputs.degree.value = c.degree;
      if (inputs.specialty_code) inputs.specialty_code.value = c.specialty_code ?? '';
    });
    fld(f, el);
  }

  // ---- видимость по условию
  function refreshWhen() {
    const cur = collectRaw();
    for (const f of def.fields) if (f.when && boxes[f.k]) boxes[f.k].hidden = !f.when(cur);
  }

  function collectRaw() {
    const out = { ...state };
    for (const [k, el] of Object.entries(inputs)) out[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
    for (const x of Object.values(extra)) Object.assign(out, x.collect());
    return out;
  }

  function collect() {
    const out = collectRaw();
    for (const f of def.fields) if (f.when && boxes[f.k]?.hidden) out[f.k] = f.t === 'bool' ? false : '';
    for (const f of def.fields) if ((f.t === 'int' || f.t === 'num') && typeof out[f.k] === 'string') out[f.k] = out[f.k].replace(',', '.').replace(/\s/g, '');
    return def.prepare ? def.prepare(out) : out;
  }

  function validateField(f, show) {
    const box = boxes[f.k];
    if (!box || box.hidden) return null;
    const cur = collectRaw();
    const v = cur[f.k];
    let res = null;
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (f.k === 'full_name' && state.person_id && reportProfile === 'foreign') res = { err: profileHints.foreign };
    else if (extra[f.k]?.validate) res = extra[f.k].validate();
    else if (f.req && empty) res = { err: 'Обязательное поле' };
    else if (!empty && (f.t === 'int' || f.t === 'num')) {
      const n = Number(String(v).replace(',', '.').replace(/\s/g, ''));
      if (Number.isNaN(n) || (f.t === 'int' && !Number.isInteger(n))) res = { err: f.t === 'int' ? 'Целое число' : 'Число' };
      else if (f.min !== undefined && n < f.min) res = { err: `Не меньше ${f.min}` };
      else if (f.max !== undefined && n > f.max) res = { err: `Не больше ${f.max}` };
    }
    if (!res && f.check) res = f.check(typeof v === 'string' ? v : v, cur, ctx);
    if (show && msgs[f.k]) {
      msgs[f.k].replaceChildren(res ? h('div', { class: res.err ? 'err' : 'warnmsg' }, res.err || res.warn) : '');
      box.classList.toggle('bad', !!res?.err);
    }
    return res;
  }

  function validate() {
    let errors = 0, warnings = 0, first = null;
    const all = [...def.fields.filter(f => f.k && f.t !== 'person'), { k: 'full_name', req: true, l: 'ФИО' }];
    for (const f of all) {
      if (f.k === 'full_name' && !inputs.full_name) continue;
      const r = validateField(f, true);
      if (r?.err) { errors++; first = first || boxes[f.k]; }
      else if (r?.warn) warnings++;
    }
    if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return { errors, warnings };
  }

  refreshWhen();
  root.addEventListener('change', refreshWhen);
  return { node: root, collect, validate };
}
