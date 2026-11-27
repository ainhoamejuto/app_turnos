/*
 * Motor de generación de turnos (sin dependencias).
 * Funciona en el navegador (window.Scheduler) y en Node (require).
 *
 * Conceptos:
 *  - Trabajador: persona. Dos trabajadores de 4 h emparejados forman UNA "unidad"
 *    (comparten un único turno de 8 h y se planifican como una sola persona).
 *  - Semana: lunes-domingo. Es la unidad atómica de generación; el estado de la
 *    rotación (libranzas correlativas, fin de semana libre, bloque de noches...)
 *    pasa de una semana a la siguiente, así los meses encadenan sin saltos.
 *  - Códigos de celda: M mañana, T tarde, N noche, P partido (mañana-tarde),
 *    L libre, V vacaciones, B baja/enfermedad.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scheduler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Horarios (horas desde las 00:00 del día de inicio) ---------- */
  const TIMES = { M: [7, 15], T: [15, 23], N: [23, 31], P: [10, 21.5] };
  const WORK = ['M', 'T', 'N', 'P'];
  const DAY_LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

  /** Horas de descanso entre el fin del turno `prev` (ayer) y el inicio de `next` (hoy). */
  function restGap(prev, next) { return 24 + TIMES[next][0] - TIMES[prev][1]; }
  function allowed(prev, next, minRest) {
    if (!TIMES[prev] || !TIMES[next]) return true;
    return restGap(prev, next) >= minRest;
  }

  /* ---------- Fechas (UTC para evitar problemas de horario de verano) ---------- */
  function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function toISO(dt) { return dt.toISOString().slice(0, 10); }
  function addDays(iso, n) { const d = parseISO(iso); d.setUTCDate(d.getUTCDate() + n); return toISO(d); }
  function weekday(iso) { return (parseISO(iso).getUTCDay() + 6) % 7; } // lunes = 0
  function mondayOf(iso) { return addDays(iso, -weekday(iso)); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function monthRange(year, month) { // month 1-12
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}` };
  }
  function datesBetween(from, to) {
    const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out;
  }

  /* ---------- Configuración por defecto ---------- */
  const DEFAULT_CONFIG = {
    coverage: {
      weekday: { M: 2, T: 2, N: 1 },
      weekend: { M: 2, T: 2, N: 1 },
    },
    minRestHours: 12,          // descanso mínimo entre jornadas (Estatuto de los Trabajadores)
    vacationMode: 'naturales', // 'naturales' | 'laborables'
    cycleFrom: 1,              // ciclo de libranzas correlativas: 1 = M-X, X-J, J-V (el lunes queda para fin de semana libre / Ortega / noches) · 0 = L-M, M-X, X-J, J-V
    allowPhaseShift: true,     // si no cuadra la cobertura, permitir saltarse el orden L-M, M-X, X-J, J-V (los días siguen seguidos)
    flexRest: false,           // permitir dos días libres NO seguidos si no hay otra forma de cubrir (desactivado por defecto)
    poolStartKey: '',          // quién hace las noches de fin de semana en la 1ª semana generada
    poolWeeksDone: 0,          // semanas (0-2) que ya lleva cumplidas de su bloque de 3
  };

  /* ---------- Unidades ---------- */
  function buildUnits(workers) {
    const byId = new Map(workers.map(w => [String(w.id), w]));
    const partner = new Map();
    workers.forEach(w => {
      const a = String(w.id), b = w.pairWith ? String(w.pairWith) : null;
      if (b && b !== a && byId.has(b) && !partner.has(a) && !partner.has(b)) {
        partner.set(a, b); partner.set(b, a);
      }
    });
    const done = new Set(), units = [];
    workers.forEach(w => {
      const id = String(w.id);
      if (done.has(id)) return;
      done.add(id);
      const members = [w];
      const p = partner.get(id);
      if (p && !done.has(p)) { members.push(byId.get(p)); done.add(p); }
      const nightWeekday = w.role === 'nochesLV';
      const nightWeekendFixed = w.role === 'nochesFinde' && !w.noNights;
      const fixed = nightWeekday ? null : (w.fixedShift === 'M' || w.fixedShift === 'T' ? w.fixedShift : null);
      const noNights = !!w.noNights;
      units.push({
        key: members.map(m => m.id).join('+'),
        name: members.map(m => m.name).join(' / '),
        members, lead: w, idx: units.length,
        hours: members.reduce((s, m) => s + (Number(m.hours) || 8), 0),
        nightWeekday, nightWeekendFixed, fixed,
        weekendNight: !!w.weekendNight && !noNights && !fixed && !nightWeekday && !nightWeekendFixed,
        canNight: nightWeekday || nightWeekendFixed || (!noNights && !fixed),
        canPartido: !nightWeekday && !fixed && !w.noPartido,
        rotating: !nightWeekday && !fixed,
        restMode: w.restMode === 'fixed' && (w.restDays || []).length ? 'fixed' : 'correlative',
        restDays: (w.restDays || []).map(Number),
        restDaysPartido: (w.restDaysPartido || []).map(Number),
        restAfterWeekend: w.restAfterWeekend !== false, // ¿lunes y martes libres tras su fin de semana libre?
      });
    });
    return units;
  }

  function makeContext(workers, absences, config) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, config || {});
    cfg.coverage = {
      weekday: Object.assign({}, DEFAULT_CONFIG.coverage.weekday, (config && config.coverage && config.coverage.weekday) || {}),
      weekend: Object.assign({}, DEFAULT_CONFIG.coverage.weekend, (config && config.coverage && config.coverage.weekend) || {}),
    };
    const units = buildUnits(workers);
    return {
      cfg, units,
      byKey: Object.fromEntries(units.map(u => [u.key, u])),
      absences: (absences || []).map(a => ({ ...a, workerId: String(a.workerId) })),
      // Si hay alguien con las noches de todos los fines de semana, no se usa el reparto por bloques
      pool: units.some(u => u.nightWeekendFixed) ? [] : units.filter(u => u.weekendNight).map(u => u.key),
    };
  }

  /** Código de ausencia ('V'/'B') de una unidad ese día, o null. Solo si TODOS sus miembros faltan. */
  function absenceCode(ctx, unit, iso) {
    const types = [];
    for (const m of unit.members) {
      const a = ctx.absences.find(x => x.workerId === String(m.id) && x.from <= iso && iso <= x.to);
      if (!a) return null;
      types.push(a.type);
    }
    return types.includes('B') ? 'B' : 'V';
  }

  /* ---------- Ciclo de libranzas correlativas ---------- */
  function cycleOf(cfg) { return cfg.cycleFrom === 1 ? { base: 1, n: 3 } : { base: 0, n: 4 }; }

  /* ---------- Estado de rotación ---------- */
  function newUnitState(u, rotIndex, cyc) {
    const rs = Number.isInteger(Number(u.lead.restStart)) && u.lead.restStart !== '' && u.lead.restStart != null
      ? Number(u.lead.restStart) - cyc.base : u.idx % cyc.n;
    return { restStart: ((rs % cyc.n) + cyc.n) % cyc.n, target: rotIndex % 2 ? 'T' : 'M', carry: false,
      wkRests: 0, lastWkRest: -99, partido: 0, N: 0, M: 0, T: 0 };
  }
  function freshState(ctx) {
    const pi = ctx.pool.indexOf(ctx.cfg.poolStartKey);
    const st = { units: {}, pool: { index: pi >= 0 ? pi : 0, weekInBlock: Math.min(2, Math.max(0, Number(ctx.cfg.poolWeeksDone) || 0)) },
      prevDay: {}, weekNo: 0 };
    ensureStates(ctx, st);
    return st;
  }
  function ensureStates(ctx, st) {
    let rot = Object.keys(st.units).length;
    ctx.units.forEach(u => { if (!st.units[u.key]) st.units[u.key] = newUnitState(u, rot++, cycleOf(ctx.cfg)); });
  }
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ---------- Generación de UNA semana ---------- */
  function planWeek(ctx, dates, st, forcePartidoRest, variant, dry) {
    const U = ctx.units, cfg = ctx.cfg, minRest = Number(cfg.minRestHours) || 0;
    ensureStates(ctx, st);
    const cyc = cycleOf(cfg);
    let deficit = 0;
    const flex = {}; let forcedRester = null;
    (variant || []).forEach(o => { // ajustes de reparto probados cuando el natural deja huecos
      if (o.t === 'flex') { flex[o.key] = o.days; return; }
      if (o.t === 'rester') { forcedRester = o.key; return; }
      const us = st.units[o.key]; if (!us) return;
      if (o.t === 'swap') us.target = us.target === 'M' ? 'T' : 'M';
      else if (o.t === 'phase') us.restStart = (us.restStart + o.d) % cyc.n;
    });

    // 1) Bloque de noches de fin de semana (3 semanas seguidas la misma persona)
    let poolKey = null;
    if (ctx.pool.length) {
      if (st.pool.weekInBlock >= 3) { st.pool.index += 1; st.pool.weekInBlock = 0; }
      poolKey = ctx.pool[st.pool.index % ctx.pool.length];
      st.pool.weekInBlock += 1;
    }

    // 2) Quién libra este fin de semana (reparto equitativo; no el de noches L-V ni el de noches de finde)
    const weekendAbsent = u => absenceCode(ctx, u, dates[5]) && absenceCode(ctx, u, dates[6]);
    const cands = U.filter(u => !u.nightWeekday && u.key !== poolKey && !st.units[u.key].carry && !weekendAbsent(u))
      .sort((a, b) => st.units[a.key].wkRests - st.units[b.key].wkRests ||
        st.units[a.key].lastWkRest - st.units[b.key].lastWkRest || a.idx - b.idx);
    const rester = forcedRester && cands.some(c => c.key === forcedRester) ? forcedRester : (cands.length ? cands[0].key : null);

    // 3) Días libres de la semana
    const rest = {}, pattern = {}, used = {};
    U.forEach(u => {
      const s = st.units[u.key];
      let days;
      if (u.nightWeekday) days = [5, 6];                 // el de noches L-V libra siempre el fin de semana
      else if (u.key === rester) days = [5, 6];           // fin de semana libre (+ lunes y martes la semana siguiente)
      else if (s.carry) days = [0, 1];                    // lunes y martes tras fin de semana libre / noches de finde
      else {
        pattern[u.key] = true;
        if (u.restMode === 'fixed') {
          days = (forcePartidoRest.has(u.key) && u.restDaysPartido.length) ? u.restDaysPartido : u.restDays;
        } else if (flex[u.key]) { days = flex[u.key]; used[u.key] = s.restStart; }  // ajuste: días no consecutivos
        else { const k = s.restStart % cyc.n; days = [cyc.base + k, cyc.base + k + 1]; used[u.key] = k; } // correlativos: L-M, M-X, X-J, J-V
        if (u.key === poolKey || u.nightWeekendFixed) days = days.filter(d => d < 5);
      }
      rest[u.key] = new Set(days);
    });

    if (dry) { // estimación rápida: ¿hay gente suficiente cada día con estas libranzas?
      let est = 0;
      for (let d = 0; d < 7; d++) {
        const wk = d >= 5, cov = wk ? cfg.coverage.weekend : cfg.coverage.weekday;
        const demand = (cov.M || 0) + (cov.T || 0) + (cov.N == null ? 1 : cov.N);
        const avail = U.filter(u => !absenceCode(ctx, u, dates[d]) && (!rest[u.key].has(d) ||
          (!wk && u.nightWeekday) || (wk && (u.key === poolKey || (u.nightWeekendFixed && u.key !== rester))))).length;
        est += Math.max(0, demand - avail);
      }
      return { deficit: est };
    }

    // 4) Asignación día a día
    const assign = {}; U.forEach(u => { assign[u.key] = new Array(7).fill(null); });
    const anyAbsence = dates.map(iso => ctx.absences.some(a => a.from <= iso && iso <= a.to));
    const weekPartido = new Set();

    for (let d = 0; d < 7; d++) {
      const iso = dates[d], wk = d >= 5, cov = wk ? cfg.coverage.weekend : cfg.coverage.weekday;
      const prevOf = u => d === 0 ? (st.prevDay[u.key] || 'L') : assign[u.key][d - 1];
      let free = [];
      const isDesignatedNight = u => (!wk && u.nightWeekday) || (wk && (u.key === poolKey || (u.nightWeekendFixed && u.key !== rester)));

      U.forEach(u => {
        const a = absenceCode(ctx, u, iso);
        if (a) assign[u.key][d] = a;
        else if (rest[u.key].has(d) && !isDesignatedNight(u)) assign[u.key][d] = 'L';
        else free.push(u);
      });
      const take = (u, code) => { assign[u.key][d] = code; free = free.filter(x => x !== u); };

      // Noches
      const needN = cov.N == null ? 1 : cov.N;
      let nCount = 0;
      free.filter(isDesignatedNight).slice(0, needN).forEach(u => {
        if (allowed(prevOf(u), 'N', minRest)) { take(u, 'N'); nCount++; }
      });
      while (nCount < needN) {
        let cand = free.filter(u => u.canNight && allowed(prevOf(u), 'N', minRest));
        // si hay personas marcadas para cubrir las noches de fin de semana, la sustitución sale de ellas
        if (cand.some(u => u.weekendNight)) cand = cand.filter(u => u.weekendNight || prevOf(u) === 'N');
        const c = cand
          .sort((a, b) => (prevOf(a) === 'N' ? 0 : 1) - (prevOf(b) === 'N' ? 0 : 1) ||
            st.units[a.key].N - st.units[b.key].N || a.idx - b.idx);
        if (!c.length) break;
        take(c[0], 'N'); nCount++;
      }

      // Turnos fijos
      let cM = 0, cT = 0;
      free.filter(u => u.fixed).forEach(u => {
        if (allowed(prevOf(u), u.fixed, minRest)) { take(u, u.fixed); u.fixed === 'M' ? cM++ : cT++; }
        else take(u, 'L');
      });

      // Rotativos: parten de su turno objetivo de la semana
      const rot = free.filter(u => u.rotating);
      const cur = new Map();
      // Mantienen el turno de ayer; el cambio al turno objetivo de la semana se hace tras un día libre
      // (pasar de tarde a mañana sin descansar rompe las 12 h entre jornadas).
      rot.forEach(u => {
        const t = st.units[u.key].target, o = t === 'M' ? 'T' : 'M', p = prevOf(u);
        let want = (p === 'M' || p === 'T') ? p : (p === 'P' ? 'T' : t);
        if (!allowed(p, want, minRest)) want = want === 'M' ? 'T' : 'M';
        if (allowed(p, want, minRest)) cur.set(u.key, want);
        else take(u, 'L');
      });
      const live = rot.filter(u => cur.has(u.key));
      const count = c => live.filter(u => cur.get(u.key) === c).length;
      let countM = cM + count('M'), countT = cT + count('T');
      const reqM = cov.M, reqT = cov.T;

      // Equilibrar mañana/tarde con los rotativos
      while (countM < reqM && countT > reqT) {
        const c = live.filter(u => cur.get(u.key) === 'T' && allowed(prevOf(u), 'M', minRest))
          .sort((a, b) => (st.units[a.key].target === 'M' ? 0 : 1) - (st.units[b.key].target === 'M' ? 0 : 1) ||
            st.units[a.key].M - st.units[b.key].M || a.idx - b.idx);
        if (!c.length) break;
        cur.set(c[0].key, 'M'); countM++; countT--;
      }
      while (countT < reqT && countM > reqM) {
        const c = live.filter(u => cur.get(u.key) === 'M' && allowed(prevOf(u), 'T', minRest))
          .sort((a, b) => (st.units[a.key].target === 'T' ? 0 : 1) - (st.units[b.key].target === 'T' ? 0 : 1) ||
            st.units[a.key].T - st.units[b.key].T || a.idx - b.idx);
        if (!c.length) break;
        cur.set(c[0].key, 'T'); countT++; countM--;
      }

      // Turno partido: solo si falta gente y hay alguien de vacaciones/baja ese día
      if (anyAbsence[d]) {
        while (countM < reqM || countT < reqT) {
          const needM = countM < reqM, needT = countT < reqT;
          const c = live.filter(u => u.canPartido && cur.get(u.key) !== 'P' && allowed(prevOf(u), 'P', minRest) &&
            ((cur.get(u.key) === 'T' && needM) || (cur.get(u.key) === 'M' && needT)))
            .sort((a, b) => (weekPartido.has(a.key) ? 0 : 1) - (weekPartido.has(b.key) ? 0 : 1) ||
              st.units[a.key].partido - st.units[b.key].partido || a.idx - b.idx);
          if (!c.length) break;
          const was = cur.get(c[0].key);
          cur.set(c[0].key, 'P'); weekPartido.add(c[0].key);
          if (was === 'M') countT++; else countM++;
        }
      }
      // Anticipación: de mañana se puede pasar a tarde, pero de tarde a mañana hace falta un día libre.
      // Si mañana puede faltar gente para el turno de mañana, el sobrante de hoy se deja en mañana.
      let keepM = d === 6;
      if (d < 6) {
        const ncov = (d + 1 >= 5 ? cfg.coverage.weekend : cfg.coverage.weekday);
        const fixedM = U.filter(u => u.fixed === 'M' && !absenceCode(ctx, u, dates[d + 1]) && !rest[u.key].has(d + 1)).length;
        const cap = live.filter(u => !absenceCode(ctx, u, dates[d + 1]) && !rest[u.key].has(d + 1) &&
          (cur.get(u.key) === 'M' || cur.get(u.key) === 'P' || false)).length +
          U.filter(u => u.rotating && !cur.has(u.key) && assign[u.key][d] !== 'N' && !absenceCode(ctx, u, dates[d + 1]) && !rest[u.key].has(d + 1)).length;
        keepM = cap + fixedM < ncov.M;
      }
      while (keepM && countT > reqT) {
        const c = live.filter(u => cur.get(u.key) === 'T' && allowed(prevOf(u), 'M', minRest))
          .sort((a, b) => (st.units[a.key].target === 'M' ? 0 : 1) - (st.units[b.key].target === 'M' ? 0 : 1) ||
            st.units[a.key].M - st.units[b.key].M || a.idx - b.idx);
        if (!c.length) break;
        cur.set(c[0].key, 'M'); countM++; countT--;
      }
      live.forEach(u => { assign[u.key][d] = cur.get(u.key); });
      deficit += Math.max(0, reqM - countM) + Math.max(0, reqT - countT) + Math.max(0, needN - nCount);

      // Contadores de equidad
      U.forEach(u => {
        const c = assign[u.key][d], s = st.units[u.key];
        if (c === 'M') s.M++; else if (c === 'T') s.T++; else if (c === 'N') s.N++; else if (c === 'P') s.partido++;
      });
    }

    // 5) Cierre de semana: arrastres para la siguiente
    U.forEach(u => {
      const s = st.units[u.key];
      s.carry = (u.key === rester && u.restAfterWeekend) || (assign[u.key][6] === 'N' && !u.nightWeekday && !u.nightWeekendFixed);
      if (pattern[u.key] && u.restMode === 'correlative') s.restStart = (s.restStart % cyc.n + 1) % cyc.n;
      if (u.rotating) s.target = s.target === 'M' ? 'T' : 'M';
      st.prevDay[u.key] = assign[u.key][6];
      s.wasPattern = !!pattern[u.key];
    });
    if (rester) { st.units[rester].wkRests++; st.units[rester].lastWkRest = st.weekNo; }
    st.weekNo++;

    return { assign, state: st, partidoUsers: [...weekPartido], pattern, rester, poolKey, deficit, used };
  }

  /**
   * Genera la semana que empieza el lunes `monday`. Si alguien que hace partido
   * tiene "días libres si hay partido", se repite el cálculo con esa libranza.
   */
  const NON_ADJACENT = [[0, 2], [0, 3], [0, 4], [1, 3], [1, 4], [2, 4]];
  function buildCombos(opts, maxSize) {
    const out = [{ list: [], cost: 0 }];
    (function rec(start, list, cost) {
      if (list.length === maxSize) return;
      for (let i = start; i < opts.length; i++) {
        const o = opts[i];
        if (list.some(x => x.key === o.key && (x.t === o.t || (x.t !== 'swap' && o.t !== 'swap' && x.t !== 'rester' && o.t !== 'rester')))) continue;
        if (o.t === 'rester' && list.some(x => x.t === 'rester')) continue;
        const nl = list.concat(o), nc = cost + o.c;
        out.push({ list: nl, cost: nc });
        rec(i + 1, nl, nc);
      }
    })(0, [], 0);
    return out.sort((a, b) => a.cost - b.cost || a.list.length - b.list.length);
  }

  function generateWeek(ctx, monday, stateIn) {
    const dates = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i));
    const swapOpts = [], restOpts = [];
    ctx.units.forEach(u => {
      if (u.rotating) swapOpts.push({ t: 'swap', key: u.key, c: 1 });
      if (u.restMode === 'correlative' && !u.nightWeekday) {
        if (ctx.cfg.allowPhaseShift !== false) for (let k = 1; k < cycleOf(ctx.cfg).n; k++) restOpts.push({ t: 'phase', key: u.key, d: k, c: 1 });
        if (ctx.cfg.flexRest !== false) NON_ADJACENT.forEach(p => restOpts.push({ t: 'flex', key: u.key, days: p, c: 2 }));
      }
    });
    if (!ctx._combos) ctx._combos = { rest: buildCombos(restOpts, 3), swap: buildCombos(swapOpts, 2) };

    const attempt = variant => {
      const force = new Set();
      let res;
      for (let pass = 0; pass < 5; pass++) {
        res = planWeek(ctx, dates, clone(stateIn), force, variant);
        const add = res.partidoUsers.filter(k => !force.has(k) && ctx.byKey[k].restMode === 'fixed' &&
          ctx.byKey[k].restDaysPartido.length && res.pattern[k]);
        if (!add.length) break;
        add.forEach(k => force.add(k));
      }
      return res;
    };

    // 1) Reparto natural. 2) Si deja huecos: ajustes mínimos de libranza (solo los que dan gente suficiente
    // cada día) combinados con intercambios de turno mañana/tarde.
    let best = null, bestV = [], full = 0, dryTries = 0, feasible = 0;
    const consider = v => { const res = attempt(v); full++; if (!best || res.deficit < best.deficit) { best = res; bestV = v; } return best.deficit === 0; };
    if (!consider([])) {
      const near = [];
      let feasible = 0;
      outer: for (const rc of ctx._combos.rest) {
        if (++dryTries > 30000) break;
        const dr = planWeek(ctx, dates, clone(stateIn), new Set(), rc.list, true);
        if (dr.deficit > 0) { near.push({ rc, dry: dr.deficit }); continue; }
        if (++feasible > 400) break;
        for (const sc of ctx._combos.swap) {
          if (full > 6000) break outer;
          if (consider(rc.list.concat(sc.list))) break outer;
        }
      }
      // Si ninguna libranza da gente suficiente cada día, se prueba lo más cercano para dejar el mínimo de huecos
      if (best.deficit > 0 && near.length) {
        near.sort((x, y) => x.dry - y.dry || x.rc.cost - y.rc.cost);
        const swaps = ctx._combos.swap.filter(c => c.list.length <= 1);
        let tried = 0;
        for (const n of near) {
          if (tried++ > 60 || n.dry > best.deficit + 1) break;
          for (const sc of swaps) if (consider(n.rc.list.concat(sc.list))) break;
        }
      }
    }
    // Quien vuelve de su semana de fin de semana libre (o de noches) no tenía libranza correlativa la semana
    // anterior: ahí el salto de orden es inevitable y no se cuenta como ajuste.
    const names = t => bestV.filter(o => o.t === t && !(t === 'phase' && stateIn.units[o.key] && stateIn.units[o.key].wasPattern === false))
      .map(o => ctx.byKey[o.key].name);
    return { monday, codes: best.assign, state: best.state,
      info: { rester: best.rester, poolKey: best.poolKey, partido: best.partidoUsers, deficit: best.deficit,
        adjustments: [...names('phase'), ...names('flex')], flex: names('flex'), resterChanged: names('rester').length > 0,
        restStarts: best.used, search: { dry: dryTries, feasible, full } } };
  }

  /** Genera `count` semanas consecutivas desde `monday`, encadenando el estado. */
  function generateWeeks(ctx, monday, count, stateIn) {
    let st = stateIn || freshState(ctx);
    const weeks = [];
    for (let i = 0; i < count; i++) {
      const w = generateWeek(ctx, addDays(monday, 7 * i), st);
      weeks.push(w); st = w.state;
    }
    return weeks;
  }

  /* ---------- Validación (sirve también tras editar celdas a mano) ---------- */
  /** getCode(unitKey, iso) -> código o undefined */
  function validate(ctx, getCode, from, to) {
    const out = [], minRest = Number(ctx.cfg.minRestHours) || 0;
    const dates = datesBetween(from, to);
    const labels = { M: 'mañana', T: 'tarde', N: 'noche' };

    dates.forEach(iso => {
      const wk = weekday(iso) >= 5, cov = wk ? ctx.cfg.coverage.weekend : ctx.cfg.coverage.weekday;
      const cnt = { M: 0, T: 0, N: 0 }; let known = false;
      ctx.units.forEach(u => {
        const c = getCode(u.key, iso); if (!c) return; known = true;
        if (c === 'M' || c === 'P') cnt.M++;
        if (c === 'T' || c === 'P') cnt.T++;
        if (c === 'N') cnt.N++;
      });
      if (!known) return;
      ['M', 'T', 'N'].forEach(k => {
        const req = cov[k] == null ? (k === 'N' ? 1 : 0) : cov[k];
        if (cnt[k] < req) out.push({ date: iso, type: 'cobertura', severity: 'error',
          msg: `Falta personal en ${labels[k]}: ${cnt[k]} de ${req}` });
      });
    });

    ctx.units.forEach(u => {
      dates.forEach(iso => {
        const c = getCode(u.key, iso), p = getCode(u.key, addDays(iso, -1));
        if (TIMES[c] && TIMES[p] && !allowed(p, c, minRest)) out.push({ date: iso, type: 'descanso', severity: 'error',
          unitKey: u.key, msg: `${u.name}: solo ${restGap(p, c)} h de descanso entre ${p} y ${c} (mínimo ${minRest} h)` });
      });
      // Libranzas semanales
      const mondays = [...new Set(dates.map(mondayOf))];
      mondays.forEach(mon => {
        const wkDates = datesBetween(mon, addDays(mon, 6));
        const codes = wkDates.map(d => getCode(u.key, d));
        if (codes.some(c => !c)) return;
        if (codes.some(c => c === 'V' || c === 'B')) return;
        const libres = codes.filter(c => c === 'L').length;
        if (libres < 2) out.push({ date: wkDates.find(d => d >= from) || mon, type: 'libranza', severity: 'warn', unitKey: u.key,
          msg: `${u.name}: solo ${libres} día(s) libre(s) en la semana del ${mon}` });
      });
    });
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Resumen del periodo por unidad. */
  function summarize(ctx, getCode, from, to) {
    const dates = datesBetween(from, to);
    return ctx.units.map(u => {
      const r = { key: u.key, name: u.name, M: 0, T: 0, N: 0, P: 0, L: 0, V: 0, B: 0, weekendsWorked: 0, weekendsOff: 0 };
      dates.forEach(iso => { const c = getCode(u.key, iso); if (c && r[c] !== undefined) r[c]++; });
      dates.filter(d => weekday(d) === 5).forEach(sat => {
        const a = getCode(u.key, sat), b = getCode(u.key, addDays(sat, 1));
        if (!a) return;
        if (TIMES[a] || TIMES[b]) r.weekendsWorked++; else if (a === 'L' && b === 'L') r.weekendsOff++;
      });
      r.workDays = r.M + r.T + r.N + r.P;
      r.hours = r.workDays * 8;
      return r;
    });
  }

  /* ---------- Vacaciones ---------- */
  /** Días de vacaciones consumidos por un trabajador en un año. */
  function vacationUsed(workerId, absences, year, mode) {
    let used = 0;
    absences.filter(a => String(a.workerId) === String(workerId) && a.type === 'V').forEach(a => {
      const from = a.from < `${year}-01-01` ? `${year}-01-01` : a.from;
      const to = a.to > `${year}-12-31` ? `${year}-12-31` : a.to;
      if (from > to) return;
      datesBetween(from, to).forEach(d => { if (mode !== 'laborables' || weekday(d) < 5) used++; });
    });
    return used;
  }
  function vacationSummary(workers, absences, year, mode) {
    return workers.map(w => {
      const allowance = Number(w.vacationAllowance) || 0, used = vacationUsed(w.id, absences, year, mode);
      return { id: w.id, name: w.name, allowance, used, remaining: allowance - used };
    });
  }

  return {
    TIMES, WORK, DAY_LETTERS, DAY_NAMES, DEFAULT_CONFIG,
    restGap, allowed, parseISO, toISO, addDays, weekday, mondayOf, monthRange, datesBetween,
    cycleOf, buildUnits, makeContext, absenceCode, freshState,
    generateWeek, generateWeeks, validate, summarize, vacationUsed, vacationSummary,
  };
});
