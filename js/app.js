/* Interfaz del cuadrante de turnos. Toda la lógica de planificación está en scheduler.js */
(function () {
  'use strict';
  const S = window.Scheduler;
  const STORE_KEY = 'turnos-app-v1';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CODE_INFO = {
    M: ['Mañana', '7:00 – 15:00'], T: ['Tarde', '15:00 – 23:00'], N: ['Noche', '23:00 – 7:00'],
    P: ['Partido', '10–14 y 17:30–21:30'], L: ['Libre', ''], V: ['Vacaciones', ''], B: ['Baja', 'enfermedad'],
  };
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  /* ---------------- Estado y almacenamiento ---------------- */
  function defaultStore(withDemo) {
    const d = withDemo ? window.DemoData.demo() : { workers: [], absences: [] };
    return {
      version: 1, schema: 2, workers: d.workers, absences: d.absences,
      config: JSON.parse(JSON.stringify(S.DEFAULT_CONFIG)),
      calendar: { weeks: {} }, edits: {},
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      return s && s.version === 1 ? normalize(s) : null;
    } catch (e) { return null; }
  }
  function normalize(s) {
    const base = defaultStore(false);
    s.config = Object.assign({}, base.config, s.config || {});
    s.config.coverage = {
      weekday: Object.assign({}, base.config.coverage.weekday, (s.config.coverage || {}).weekday),
      weekend: Object.assign({}, base.config.coverage.weekend, (s.config.coverage || {}).weekend),
    };
    s.calendar = s.calendar && s.calendar.weeks ? s.calendar : { weeks: {} };
    s.edits = s.edits || {}; s.workers = s.workers || []; s.absences = s.absences || [];
    if (!s.schema || s.schema < 2) { s.config.flexRest = false; s.schema = 2; s.calendar = { weeks: {} }; s.edits = {}; } // días libres siempre seguidos
    return s;
  }
  let store = load() || defaultStore(true);
  let dirty = false;
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* sin almacenamiento */ } }
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const ctx = () => S.makeContext(store.workers, store.absences, store.config);

  function getCode(key, iso) {
    const e = store.edits[key];
    if (e && e[iso]) return e[iso];
    const w = store.calendar.weeks[S.mondayOf(iso)];
    return w && w.codes[key] ? w.codes[key][S.weekday(iso)] || undefined : undefined;
  }
  function currentMonth() { const [y, m] = $('month').value.split('-').map(Number); return { y, m, ...S.monthRange(y, m) }; }

  /* ---------------- Pestañas ---------------- */
  document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.panel').forEach(p => { p.hidden = p.id !== 'tab-' + b.dataset.tab; });
    renderAll();
  }));

  /* ---------------- Generación ---------------- */
  function generateMonth() {
    if (!store.workers.length) { alert('Añade primero a los trabajadores.'); return; }
    const { y, m, from, to } = currentMonth();
    const w0 = S.mondayOf(from), wn = S.mondayOf(to);
    const existing = Object.keys(store.calendar.weeks).sort();
    const later = existing.filter(w => w >= w0);
    if (later.length && !confirm(`Se volverá a generar ${MONTHS[m - 1]} de ${y}` +
      (later.some(w => w > wn) ? ' y los meses posteriores ya generados' : '') +
      ', y se perderán los cambios manuales de esas semanas. ¿Continuar?')) return;
    later.forEach(w => delete store.calendar.weeks[w]);
    Object.keys(store.edits).forEach(k => Object.keys(store.edits[k]).forEach(iso => { if (iso >= w0) delete store.edits[k][iso]; }));

    const last = existing.filter(w => w < w0).pop();
    let start = w0, state = null;
    if (last && S.datesBetween(last, w0).length <= 7 * 20) { state = store.calendar.weeks[last].state; start = S.addDays(last, 7); }
    const count = Math.round((S.parseISO(wn) - S.parseISO(start)) / 864e5 / 7) + 1;
    const weeks = S.generateWeeks(ctx(), start, count, state);
    weeks.forEach(w => { store.calendar.weeks[w.monday] = { codes: w.codes, state: w.state, info: w.info }; });
    dirty = false; save(); renderAll();
  }

  /* ---------------- Cuadrante ---------------- */
  function renderLegend() {
    $('legend').innerHTML = Object.entries(CODE_INFO).map(([c, [n, h]]) =>
      `<span><b class="chip c-${c}">${c}</b>${n}${h ? ' <span class="muted">' + h + '</span>' : ''}</span>`).join('');
  }

  function renderGrid() {
    const { from, to } = currentMonth(), dates = S.datesBetween(from, to), c = ctx();
    const has = dates.some(d => store.calendar.weeks[S.mondayOf(d)]);
    $('empty-msg').hidden = has;
    $('gen-status').textContent = dirty ? 'Hay cambios en trabajadores, ausencias o reglas: vuelve a generar el mes para aplicarlos.' : '';
    const warnings = has ? S.validate(c, getCode, from, to) : [];
    const bad = new Set(warnings.filter(w => w.unitKey && w.type === 'descanso').map(w => w.unitKey + '|' + w.date));
    const dayCls = d => (S.weekday(d) >= 5 ? ' we' : '') + (S.weekday(d) === 0 ? ' mon' : '');

    let h = '<thead><tr><th class="name">Trabajador</th>' + dates.map(d =>
      `<th class="${dayCls(d).trim()}"><span class="dow">${S.DAY_LETTERS[S.weekday(d)]}</span>${+d.slice(8)}</th>`).join('') + '</tr></thead><tbody>';
    c.units.forEach(u => {
      h += `<tr><td class="name">${esc(u.name)}${u.members.length > 1 ? ' <span class="tag">4 h + 4 h</span>' : ''}</td>`;
      dates.forEach(d => {
        const code = getCode(u.key, d), ed = store.edits[u.key] && store.edits[u.key][d];
        h += `<td class="cell${dayCls(d)}${ed ? ' edited' : ''}${bad.has(u.key + '|' + d) ? ' bad' : ''}" data-key="${esc(u.key)}" data-iso="${d}">` +
          (code ? `<span class="chip c-${code}">${code}</span>` : '<span class="muted">·</span>') + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody>';
    if (has) {
      h += '<tfoot>' + ['M', 'T', 'N'].map(k => `<tr><td class="name muted">Cubren ${CODE_INFO[k][0].toLowerCase()}</td>` + dates.map(d => {
        const wk = S.weekday(d) >= 5, req = (wk ? store.config.coverage.weekend : store.config.coverage.weekday)[k] || 0;
        let n = 0; c.units.forEach(u => { const x = getCode(u.key, d); if (x === k || (x === 'P' && k !== 'N')) n++; });
        return `<td class="${dayCls(d).trim()}" style="${n < req ? 'color:var(--danger);font-weight:700' : 'color:var(--muted)'}">${n}</td>`;
      }).join('') + '</tr>').join('') + '</tfoot>';
    }
    $('grid').innerHTML = h;
    renderWarnings(warnings, has, from, to);
    renderSummary(c, has, from, to);
  }

  function renderWarnings(warnings, has, from, to) {
    const out = [];
    const notes = [];
    if (has) {
      const mondays = [...new Set(S.datesBetween(from, to).map(S.mondayOf))];
      mondays.forEach(mon => {
        const info = store.calendar.weeks[mon] && store.calendar.weeks[mon].info;
        if (!info) return;
        const flex = info.flex || [], phase = (info.adjustments || []).slice(0, (info.adjustments || []).length - flex.length);
        if (flex.length) notes.push(`Semana del ${fmt(mon)}: ${[...new Set(flex)].join(', ')} libra días no consecutivos para mantener la cobertura.`);
        if (phase.length) notes.push(`Semana del ${fmt(mon)}: libranza desplazada de ${[...new Set(phase)].join(', ')} (se salta el orden L-M, M-X…; los días siguen seguidos).`);
      });
      warnings.forEach(w => out.push({ sev: w.severity, msg: `${fmt(w.date)} (${S.DAY_NAMES[S.weekday(w.date)].toLowerCase()}): ${w.msg}` }));
      if (warnings.some(w => w.type === 'cobertura') && !store.config.flexRest) out.push({ sev: 'info',
        msg: 'No hay forma de cubrir esos días con los días libres siempre seguidos y esta plantilla (cero margen de personal). Puedes activar «Permitir dos días libres no seguidos» en Reglas y ajustes, bajar el personal mínimo o añadir gente.' });
    }
    $('warnings').innerHTML = !has ? '<span class="muted">—</span>' : (out.length
      ? out.map(w => `<div class="w ${w.sev}">${esc(w.msg)}</div>`).join('')
      : '<div class="ok">✓ Se cumplen todas las reglas de cobertura, descansos y libranzas.</div>') +
      (notes.length ? `<details style="margin-top:8px"><summary class="muted">${notes.length} ajuste(s) de libranza para poder cubrir los turnos</summary>${notes.map(n => `<div class="w info">${esc(n)}</div>`).join('')}</details>` : '');
  }
  const fmt = iso => `${+iso.slice(8)}/${+iso.slice(5, 7)}`;

  function renderSummary(c, has, from, to) {
    if (!has) { $('summary').innerHTML = ''; return; }
    const rows = S.summarize(c, getCode, from, to);
    $('summary').innerHTML = '<thead><tr><th>Trabajador</th><th>M</th><th>T</th><th>N</th><th>P</th><th>Libres</th><th>Vac.</th><th>Baja</th><th>Horas</th><th>Fines de semana libres</th></tr></thead><tbody>' +
      rows.map(r => `<tr><td>${esc(r.name)}</td>${['M', 'T', 'N', 'P', 'L', 'V', 'B'].map(k => `<td class="num">${r[k] || ''}</td>`).join('')}<td class="num">${r.hours}</td><td class="num">${r.weekendsOff}</td></tr>`).join('') + '</tbody>';
  }

  // Edición manual de casillas
  $('grid').addEventListener('click', e => {
    const td = e.target.closest('td.cell'); if (!td) return;
    const { key, iso } = td.dataset, u = ctx().byKey[key]; if (!u) return;
    $('cd-title').textContent = `${u.name} · ${S.DAY_NAMES[S.weekday(iso)].toLowerCase()} ${fmt(iso)}`;
    $('cd-options').innerHTML = Object.entries(CODE_INFO).map(([c, [n]]) =>
      `<button value="${c}"><b class="chip c-${c}">${c}</b>${n}</button>`).join('') +
      '<button value="auto">↺ Volver al automático</button>';
    const dlg = $('cell-dialog'); dlg.returnValue = '';
    dlg.onclose = () => {
      const v = dlg.returnValue; if (!v || v === 'cancel') return;
      store.edits[key] = store.edits[key] || {};
      const gen = (store.calendar.weeks[S.mondayOf(iso)] || { codes: {} }).codes[key];
      if (v === 'auto' || (gen && gen[S.weekday(iso)] === v)) delete store.edits[key][iso]; else store.edits[key][iso] = v;
      save(); renderGrid();
    };
    dlg.showModal();
  });

  $('btn-generate').addEventListener('click', generateMonth);
  $('month').addEventListener('change', renderGrid);
  $('btn-print').addEventListener('click', () => window.print());
  $('btn-csv').addEventListener('click', () => {
    const { y, m, from, to } = currentMonth(), dates = S.datesBetween(from, to);
    const rows = [['Trabajador', ...dates.map(d => `${S.DAY_LETTERS[S.weekday(d)]} ${+d.slice(8)}`)]];
    ctx().units.forEach(u => rows.push([u.name, ...dates.map(d => getCode(u.key, d) || '')]));
    const csv = '﻿' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    download(`cuadrante-${y}-${String(m).padStart(2, '0')}.csv`, csv, 'text/csv;charset=utf-8');
  });
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------------- Trabajadores ---------------- */
  function renderWorkers() {
    const nm = id => (store.workers.find(w => String(w.id) === String(id)) || {}).name || '';
    const days = a => (a || []).map(d => S.DAY_LETTERS[d]).join('');
    $('workers').innerHTML = '<thead><tr><th>Nombre</th><th>Horas</th><th>Turno</th><th>Noches</th><th>Libranza</th><th>Vacaciones/año</th><th></th></tr></thead><tbody>' +
      (store.workers.length ? store.workers.map(w => {
        const noches = w.role === 'nochesLV' ? '<span class="tag">L-V siempre</span>' : w.role === 'nochesFinde' ? '<span class="tag">Todos los fines de semana</span>' : (w.noNights ? '<span class="tag">No hace</span>' : (w.weekendNight ? '<span class="tag">Fines de semana (bloques de 3)</span>' : ''));
        const turno = w.role === 'nochesLV' ? 'Noches' : (w.fixedShift === 'M' ? 'Siempre mañanas' : w.fixedShift === 'T' ? 'Siempre tardes' : 'Rota');
        const lib = w.restMode === 'fixed' && (w.restDays || []).length
          ? `Fijos: ${days(w.restDays)}${(w.restDaysPartido || []).length ? ` (con partido: ${days(w.restDaysPartido)})` : ''}` : 'Correlativos';
        return `<tr><td>${esc(w.name)}${w.pairWith ? ` <span class="tag">con ${esc(nm(w.pairWith))}</span>` : ''}${w.noPartido ? ' <span class="tag">sin partido</span>' : ''}</td>
          <td>${w.hours} h</td><td>${turno}</td><td>${noches}</td><td>${lib}</td><td class="num">${w.vacationAllowance}</td>
          <td><button data-edit="${esc(w.id)}">Editar</button> <button class="danger" data-del="${esc(w.id)}">Borrar</button></td></tr>`;
      }).join('') : '<tr><td colspan="7" class="muted">Sin trabajadores todavía.</td></tr>') + '</tbody>';
  }
  $('workers').addEventListener('click', e => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) openWorker(ed.dataset.edit);
    if (del && confirm('¿Borrar este trabajador y sus ausencias?')) {
      const id = del.dataset.del;
      store.workers = store.workers.filter(w => String(w.id) !== id);
      store.workers.forEach(w => { if (String(w.pairWith) === id) w.pairWith = ''; });
      store.absences = store.absences.filter(a => String(a.workerId) !== id);
      changed();
    }
  });
  $('btn-add-worker').addEventListener('click', () => openWorker(null));

  function dayChecks(containerId, selected) {
    $(containerId).innerHTML = S.DAY_LETTERS.map((l, i) =>
      `<label><input type="checkbox" value="${i}" ${selected.includes(i) ? 'checked' : ''}>${S.DAY_NAMES[i]}</label>`).join('');
  }
  const checked = id => [...$(id).querySelectorAll('input:checked')].map(i => +i.value);
  let editingId = null;

  function openWorker(id) {
    editingId = id;
    const w = id ? store.workers.find(x => String(x.id) === String(id)) : {
      name: '', hours: 8, pairWith: '', fixedShift: '', role: 'normal', weekendNight: false, noNights: false, noPartido: false,
      restMode: 'correlative', restStart: '', restDays: [], restDaysPartido: [], restAfterWeekend: true, vacationAllowance: 30,
    };
    $('wd-title').textContent = id ? 'Editar trabajador' : 'Nuevo trabajador';
    $('w-name').value = w.name; $('w-hours').value = String(w.hours);
    $('w-fixed').value = w.fixedShift || ''; $('w-role').value = w.role || 'normal';
    $('w-wknight').checked = !!w.weekendNight; $('w-nonights').checked = !!w.noNights; $('w-nopartido').checked = !!w.noPartido;
    $('w-vac').value = w.vacationAllowance; $('w-afterwk').checked = w.restAfterWeekend !== false; $('w-restmode').value = w.restMode === 'fixed' ? 'fixed' : 'correlative';
    $('w-reststart').value = w.restStart === '' || w.restStart == null ? '' : String(w.restStart);
    dayChecks('w-restdays', w.restDays || []); dayChecks('w-restdays-p', w.restDaysPartido || []);
    const cands = store.workers.filter(o => String(o.id) !== String(id) && +o.hours === 4 && (!o.pairWith || String(o.pairWith) === String(id)));
    $('w-pair').innerHTML = '<option value="">— elegir —</option>' + cands.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('');
    $('w-pair').value = w.pairWith || '';
    syncWorkerForm();
    $('worker-dialog').showModal();
  }
  function syncWorkerForm() {
    $('w-pair-row').hidden = $('w-hours').value !== '4';
    $('w-rest-corr').hidden = $('w-restmode').value !== 'correlative';
    $('w-rest-fixed').hidden = $('w-restmode').value !== 'fixed';
    const nights = $('w-role').value === 'nochesLV';
    if (nights) { $('w-fixed').value = ''; }
    $('w-fixed').disabled = nights;
  }
  ['w-hours', 'w-restmode', 'w-role'].forEach(i => $(i).addEventListener('change', syncWorkerForm));

  $('worker-form').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value !== 'ok') return;
    const name = $('w-name').value.trim(); if (!name) return;
    const prev = editingId ? store.workers.find(x => String(x.id) === String(editingId)) : null;
    const w = {
      id: prev ? prev.id : uid('w'), name, hours: +$('w-hours').value,
      pairWith: $('w-hours').value === '4' ? $('w-pair').value : '',
      fixedShift: $('w-fixed').value, role: $('w-role').value,
      weekendNight: $('w-wknight').checked, noNights: $('w-nonights').checked, noPartido: $('w-nopartido').checked,
      restMode: $('w-restmode').value, restStart: $('w-reststart').value === '' ? '' : +$('w-reststart').value,
      restDays: checked('w-restdays'), restDaysPartido: checked('w-restdays-p'),
      restAfterWeekend: $('w-afterwk').checked, vacationAllowance: +$('w-vac').value || 0,
    };
    if (w.role === 'nochesLV') store.workers.forEach(o => { if (o.role === 'nochesLV' && o.id !== w.id) o.role = 'normal'; });
    // emparejamiento simétrico
    store.workers.forEach(o => { if (String(o.pairWith) === String(w.id) && String(o.id) !== String(w.pairWith)) o.pairWith = ''; });
    if (w.pairWith) { const o = store.workers.find(x => String(x.id) === String(w.pairWith)); if (o) o.pairWith = w.id; }
    if (prev) Object.assign(prev, w); else store.workers.push(w);
    changed();
  });

  /* ---------------- Ausencias y vacaciones ---------------- */
  function renderAbsences() {
    const opts = store.workers.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join('');
    if ($('abs-worker').innerHTML !== opts) $('abs-worker').innerHTML = opts;
    const nm = id => (store.workers.find(w => String(w.id) === String(id)) || { name: '(borrado)' }).name;
    const list = [...store.absences].sort((a, b) => a.from.localeCompare(b.from));
    $('absences').innerHTML = '<thead><tr><th>Trabajador</th><th>Tipo</th><th>Desde</th><th>Hasta</th><th>Días</th><th></th></tr></thead><tbody>' +
      (list.length ? list.map(a => `<tr><td>${esc(nm(a.workerId))}</td><td><span class="chip c-${a.type}">${a.type}</span> ${a.type === 'V' ? 'Vacaciones' : 'Baja'}</td>
        <td>${a.from}</td><td>${a.to}</td><td class="num">${S.datesBetween(a.from, a.to).length}</td>
        <td><button class="danger" data-delabs="${esc(a.id)}">Borrar</button></td></tr>`).join('') : '<tr><td colspan="6" class="muted">Sin vacaciones ni bajas registradas.</td></tr>') + '</tbody>';
    $('abs-hint').textContent = 'Si falta alguien, el sistema cubre el hueco con el turno partido (mañana + tarde) entre quienes pueden hacerlo.';

    const years = []; const y0 = new Date().getFullYear();
    for (let y = y0 - 1; y <= y0 + 2; y++) years.push(y);
    if (!$('vac-year').options.length) { $('vac-year').innerHTML = years.map(y => `<option>${y}</option>`).join(''); $('vac-year').value = String(y0); }
    const year = +$('vac-year').value, mode = store.config.vacationMode;
    $('vacations').innerHTML = `<thead><tr><th>Trabajador</th><th>Derecho</th><th>Disfrutados / planificados</th><th>Restantes</th><th></th></tr></thead><tbody>` +
      S.vacationSummary(store.workers, store.absences, year, mode).map(r => {
        const pct = r.allowance ? Math.max(0, Math.min(100, 100 * r.remaining / r.allowance)) : 0;
        return `<tr><td>${esc(r.name)}</td><td class="num">${r.allowance}</td><td class="num">${r.used}</td>
          <td class="num"><b style="${r.remaining < 0 ? 'color:var(--danger)' : ''}">${r.remaining}</b></td>
          <td><div class="bar ${r.remaining < 0 ? 'low' : ''}"><i style="width:${pct}%"></i></div></td></tr>`;
      }).join('') + `</tbody>`;
  }
  $('vac-year').addEventListener('change', renderAbsences);
  $('absence-form').addEventListener('submit', e => {
    e.preventDefault();
    const a = { id: uid('a'), workerId: $('abs-worker').value, type: $('abs-type').value, from: $('abs-from').value, to: $('abs-to').value };
    if (!a.workerId || !a.from || !a.to) return;
    if (a.to < a.from) { alert('La fecha final no puede ser anterior a la inicial.'); return; }
    store.absences.push(a); $('absence-form').reset(); changed();
  });
  $('absences').addEventListener('click', e => {
    const b = e.target.closest('[data-delabs]'); if (!b) return;
    store.absences = store.absences.filter(a => a.id !== b.dataset.delabs); changed();
  });

  /* ---------------- Ajustes ---------------- */
  const covIds = { 'cov-wd-M': ['weekday', 'M'], 'cov-wd-T': ['weekday', 'T'], 'cov-wd-N': ['weekday', 'N'],
    'cov-we-M': ['weekend', 'M'], 'cov-we-T': ['weekend', 'T'], 'cov-we-N': ['weekend', 'N'] };
  function renderSettings() {
    Object.entries(covIds).forEach(([id, [g, k]]) => { $(id).value = store.config.coverage[g][k]; });
    $('cfg-minrest').value = store.config.minRestHours; $('cfg-vacmode').value = store.config.vacationMode; $('cfg-flex').checked = !!store.config.flexRest; $('cfg-cycle').value = String(store.config.cycleFrom === 0 ? 0 : 1); $('cfg-phase').checked = store.config.allowPhaseShift !== false;
    const pool = ctx().pool, c = ctx();
    $('cfg-poolstart').innerHTML = '<option value="">Automático</option>' + pool.map(k => `<option value="${esc(k)}">${esc(c.byKey[k].name)}</option>`).join('');
    $('cfg-poolstart').value = store.config.poolStartKey || ''; $('cfg-poolweeks').value = String(store.config.poolWeeksDone || 0);
  }
  Object.keys(covIds).forEach(id => $(id).addEventListener('change', () => {
    const [g, k] = covIds[id]; store.config.coverage[g][k] = Math.max(0, +$(id).value || 0); changed(true);
  }));
  $('cfg-minrest').addEventListener('change', () => { store.config.minRestHours = Math.min(24, Math.max(0, +$('cfg-minrest').value || 0)); changed(true); });
  $('cfg-flex').addEventListener('change', () => { store.config.flexRest = $('cfg-flex').checked; changed(true); });
  $('cfg-cycle').addEventListener('change', () => { store.config.cycleFrom = +$('cfg-cycle').value; changed(true); });
  $('cfg-phase').addEventListener('change', () => { store.config.allowPhaseShift = $('cfg-phase').checked; changed(true); });
  $('cfg-vacmode').addEventListener('change', () => { store.config.vacationMode = $('cfg-vacmode').value; changed(true); });
  $('cfg-poolstart').addEventListener('change', () => { store.config.poolStartKey = $('cfg-poolstart').value; changed(true); });
  $('cfg-poolweeks').addEventListener('change', () => { store.config.poolWeeksDone = +$('cfg-poolweeks').value; changed(true); });

  $('btn-export').addEventListener('click', () => download('turnos-copia.json', JSON.stringify(store, null, 2), 'application/json'));
  $('btn-import').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const s = JSON.parse(r.result);
        if (s.version !== 1 || !Array.isArray(s.workers)) throw new Error('formato');
        store = normalize(s); dirty = false; save(); renderAll();
      } catch (err) { alert('El archivo no es una copia válida.'); }
    };
    r.readAsText(f); e.target.value = '';
  });
  $('btn-demo').addEventListener('click', () => { if (confirm('Se sustituirán todos los datos actuales por los de ejemplo. ¿Continuar?')) { store = defaultStore(true); dirty = false; save(); renderAll(); } });
  $('btn-clear').addEventListener('click', () => { if (confirm('Se borrarán trabajadores, ausencias y cuadrantes. ¿Seguro?')) { store = defaultStore(false); dirty = false; save(); renderAll(); } });

  /* ---------------- Común ---------------- */
  function changed(onlyConfig) {
    if (Object.keys(store.calendar.weeks).length) dirty = true;
    save(); renderAll();
  }
  function renderAll() {
    const active = (document.querySelector('#tabs button.active') || {}).dataset;
    renderLegend(); renderGrid(); renderWorkers(); renderAbsences(); renderSettings();
    void active;
  }

  (function init() {
    const t = new Date();
    $('month').value = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
    renderAll();
  })();
})();
