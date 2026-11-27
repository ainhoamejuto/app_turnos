/* Pruebas del motor de turnos. Ejecutar con:  node tests/run-tests.js */
'use strict';
const assert = require('assert');
const T = require('../js/scheduler.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e.message || e).split('\n').join('\n      ')); }
}

/* Genera `n` meses seguidos desde (año, mes) */
function months(input, y, m, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(T.generateMonth(input, y, m));
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
const byName = (r, name) => r.units.find((u) => u.name === name);
const isWork = (c) => 'MTNS'.includes(c);

/* Cuadrícula continua de varios meses (solo los días del mes, sin solapes) */
function continuous(results) {
  const days = [], grid = {};
  results[0].units.forEach((u) => (grid[u.id] = []));
  for (const r of results) {
    r.days.forEach((d, i) => {
      if (!d.inMonth) return;
      days.push(d);
      r.units.forEach((u) => grid[u.id].push(r.grid[u.id][i]));
    });
  }
  return { days, grid, units: results[0].units };
}

console.log('\nMotor de turnos');
const input = T.demoData();
const YEAR = months(input, 2026, 11, 12);
const all = continuous(YEAR);

test('determinista: mismo resultado al regenerar el mismo mes', () => {
  const a = T.generateMonth(input, 2027, 3), b = T.generateMonth(input, 2027, 3);
  assert.deepStrictEqual(a.grid, b.grid);
});

test('independiente del orden: un mes suelto coincide con el mismo mes dentro de la serie', () => {
  const solo = T.generateMonth(input, 2027, 5);
  const inSerie = YEAR.find((r) => r.year === 2027 && r.month === 5);
  assert.deepStrictEqual(solo.grid, inSerie.grid);
});

test('sin avisos con la plantilla de ejemplo durante 12 meses', () => {
  const w = YEAR.flatMap((r) => r.warnings.map((x) => `${x.date} ${x.unitName} ${x.msg}`));
  assert.deepStrictEqual(w, []);
});

test('el turno máximo es de 8 h: solo existen códigos M, T, N, S, L (nadie acumula dos turnos)', () => {
  for (const u of all.units) for (const c of all.grid[u.id]) assert.ok('MTNSL'.includes(c), `código inesperado ${c}`);
});

test('cada semana completa cada persona libra exactamente 2 días', () => {
  for (const r of YEAR) {
    for (const u of r.units) {
      for (let w = 0; w + 7 <= r.days.length; w += 7) {
        const c = r.grid[u.id].slice(w, w + 7);
        assert.strictEqual(c.filter((x) => x === 'L').length, 2, `${u.name} semana ${r.days[w].date}: ${c.join('')}`);
      }
    }
  }
});

test('la persona de noches L-V trabaja noche de lunes a viernes y libra sábado y domingo', () => {
  const ana = byName(YEAR[0], 'Ana');
  for (const r of YEAR) r.days.forEach((d, i) => {
    const c = r.grid[ana.id][i];
    if (d.wd <= 5) assert.strictEqual(c, 'N', d.date); else assert.strictEqual(c, 'L', d.date);
  });
});

test('hay exactamente una persona de noche cada día (cobertura de noches)', () => {
  all.days.forEach((d, i) => {
    const n = all.units.filter((u) => all.grid[u.id][i] === 'N').length;
    assert.strictEqual(n, 1, `${d.date}: ${n} personas de noche`);
  });
});

test('noches de fin de semana: la misma persona sábado y domingo, en bloques de 3 semanas seguidas', () => {
  const holders = [];
  for (let i = 0; i < all.days.length; i++) {
    if (all.days[i].wd !== 6) continue;
    const sat = all.units.find((u) => all.grid[u.id][i] === 'N' && u.name !== 'Ana');
    const sun = all.units.find((u) => all.grid[u.id][i + 1] === 'N' && u.name !== 'Ana');
    assert.ok(sat && sun, 'falta noche de fin de semana ' + all.days[i].date);
    assert.strictEqual(sat.id, sun.id, 'sábado y domingo distinta persona ' + all.days[i].date);
    holders.push(sat.name);
  }
  // recorre los bloques: todos de 3 semanas salvo el primero/último (cortados por el periodo)
  let run = 1; const lens = [];
  for (let i = 1; i < holders.length; i++) { if (holders[i] === holders[i - 1]) run++; else { lens.push(run); run = 1; } }
  lens.push(run);
  assert.ok(lens.slice(1, -1).every((l) => l === 3), 'bloques: ' + lens.join(','));
  assert.ok(new Set(holders).size >= 4, 'debe rotar entre quienes pueden hacer noches');
});

test('quien no hace noches nunca tiene noche; quien tiene turno fijo no lo cambia', () => {
  for (const name of ['Dani', 'Elena / Fran']) assert.ok(!all.grid[byName(YEAR[0], name).id].includes('N'), name);
  assert.ok(all.grid[byName(YEAR[0], 'Bruno').id].every((c) => c === 'M' || c === 'L'));
  assert.ok(all.grid[byName(YEAR[0], 'Jorge').id].every((c) => c === 'T' || c === 'L'));
});

test('fin de semana libre: una sola persona (además del de noches) libra sábado Y domingo, y se reparte con equidad', () => {
  const counts = {};
  for (let i = 0; i < all.days.length; i++) {
    if (all.days[i].wd !== 6) continue;
    const free = all.units.filter((u) => u.name !== 'Ana' && all.grid[u.id][i] === 'L' && all.grid[u.id][i + 1] === 'L');
    assert.strictEqual(free.length, 1, `${all.days[i].date}: libran ${free.map((u) => u.name)}`);
    counts[free[0].name] = (counts[free[0].name] || 0) + 1;
  }
  const v = Object.values(counts);
  assert.ok(Math.max(...v) - Math.min(...v) <= 1, JSON.stringify(counts));
  // quien tiene noches de fin de semana no puede librarlo
  for (let i = 0; i < all.days.length; i++) {
    if (all.days[i].wd !== 6) continue;
    const night = all.units.find((u) => all.grid[u.id][i] === 'N' && u.name !== 'Ana');
    assert.notStrictEqual(all.grid[night.id][i + 2], 'N');
  }
});

test('quien libra el fin de semana libra también el lunes y el martes siguientes (4 días seguidos)', () => {
  for (let i = 0; i + 3 < all.days.length; i++) {
    if (all.days[i].wd !== 6) continue;
    const u = all.units.find((x) => x.name !== 'Ana' && all.grid[x.id][i] === 'L' && all.grid[x.id][i + 1] === 'L');
    assert.deepStrictEqual(all.grid[u.id].slice(i, i + 4).join(''), 'LLLL', `${u.name} ${all.days[i].date}`);
  }
});

test('días libres correlativos: L-M → M-X → X-J → J-V → L-M en semanas normales consecutivas', () => {
  const u = byName(YEAR[0], 'Gema');
  // primer día libre de cada semana (lunes=1)
  const firsts = [];
  const g = all.grid[u.id];
  for (let w = 0; w + 7 <= g.length; w += 7) {
    const wk = g.slice(w, w + 7), off = wk.map((c, i) => (c === 'L' ? i + 1 : 0)).filter(Boolean);
    firsts.push(off.join('-'));
  }
  let normalPairs = 0;
  const next = { '1-2': '2-3', '2-3': '3-4', '3-4': '4-5', '4-5': '1-2' };
  for (let i = 1; i < firsts.length; i++) if (next[firsts[i - 1]]) {
    assert.strictEqual(firsts[i], next[firsts[i - 1]], `semana ${i}: ${firsts[i - 1]} → ${firsts[i]}`);
    normalPairs++;
  }
  assert.ok(normalPairs > 10);
});

test('condición particular: Carla libra lunes y viernes (salvo semanas de fin de semana libre / noches)', () => {
  const carla = byName(YEAR[0], 'Carla');
  let normales = 0;
  for (const r of YEAR) {
    for (let w = 0; w + 7 <= r.days.length; w += 7) {
      const wk = r.grid[carla.id].slice(w, w + 7).join('');
      if (wk === 'LMMMLMM' || wk === 'LTTTLTT' || wk === 'LMMMLTT' || wk === 'LTTTLMM') normales++;
    }
  }
  assert.ok(normales > 10, 'semanas normales de Carla: ' + normales);
});

test('la pareja de 4 h cuenta como una persona (un solo turno al día) y sus horas son 4 por persona', () => {
  const pair = YEAR[0].units.find((u) => u.isPair);
  assert.strictEqual(pair.members.length, 2);
  assert.strictEqual(YEAR[0].stats[pair.id].horas, (YEAR[0].stats[pair.id].M + YEAR[0].stats[pair.id].T) * 4);
});

test('reparto equitativo de mañanas/tardes entre rotativos (diferencia < 10 % en un año)', () => {
  for (const name of ['Carla', 'Dani', 'Elena / Fran', 'Gema', 'Hugo', 'Irene']) {
    const g = all.grid[byName(YEAR[0], name).id];
    const m = g.filter((c) => c === 'M').length, t = g.filter((c) => c === 'T').length;
    assert.ok(Math.abs(m - t) / (m + t) < 0.1, `${name}: M=${m} T=${t}`);
  }
});

test('descanso mínimo de 12 h entre jornadas sin ausencias', () => {
  for (const u of all.units) {
    const g = all.grid[u.id];
    for (let i = 1; i < g.length; i++) if (isWork(g[i - 1]) && isWork(g[i])) {
      assert.ok(T.restHours(g[i - 1], g[i]) >= 12, `${u.name} ${all.days[i].date} ${g[i - 1]}→${g[i]}`);
    }
  }
});

test('no se pasa de 10 días seguidos trabajados', () => {
  for (const u of all.units) {
    let run = 0;
    for (const c of all.grid[u.id]) { run = isWork(c) ? run + 1 : 0; assert.ok(run <= 10, `${u.name} racha ${run}`); }
  }
});

console.log('\nAusencias, turno partido y vacaciones');

const withAbs = T.demoData();
withAbs.absences = [
  { workerId: 'w8', type: 'V', from: '2026-11-09', to: '2026-11-22' },   // Hugo, 14 días de vacaciones
  { workerId: 'w7', type: 'B', from: '2026-11-25', to: '2026-11-27' },   // Gema de baja 3 días
];

test('con ausencias aparece un único turno partido al día y solo en días con ausencia', () => {
  const r = T.generateMonth(withAbs, 2026, 11);
  r.days.forEach((d, i) => {
    if (!d.inMonth) return;
    const s = r.units.filter((u) => r.grid[u.id][i] === 'S').length;
    const hugoAus = d.date >= '2026-11-09' && d.date <= '2026-11-22';
    const gemaAus = d.date >= '2026-11-25' && d.date <= '2026-11-27';
    const hugoOffDay = false;
    if (hugoAus || gemaAus) assert.ok(s <= 1, d.date);
    else assert.strictEqual(s, 0, d.date + ' partido sin ausencias');
  });
  const total = r.days.reduce((n, d, i) => n + (d.inMonth && r.units.some((u) => r.grid[u.id][i] === 'S') ? 1 : 0), 0);
  assert.ok(total >= 14, 'partidos: ' + total);
});

test('el turno partido solo lo hace gente rotativa que puede (nunca turno fijo, ni noches, ni "no partido")', () => {
  const rs = months(withAbs, 2026, 11, 3);
  for (const r of rs) for (const u of r.units) for (const c of r.grid[u.id]) if (c === 'S') {
    assert.ok(u.canSplit && !u.weekdayNights && !u.fixedShift, u.name);
  }
});

test('el turno partido se reparte entre varias personas, no siempre la misma', () => {
  const rs = months(withAbs, 2026, 11, 1);
  const who = new Set();
  for (const r of rs) for (const u of r.units) if (r.grid[u.id].includes('S')) who.add(u.name);
  assert.ok(who.size >= 2, [...who].join(','));
});

test('la ausencia se marca en la cuadrícula (V / B) y los avisos de semana no la tratan como error', () => {
  const r = T.generateMonth(withAbs, 2026, 11);
  const hugo = byName(r, 'Hugo');
  const i = r.days.findIndex((d) => d.date === '2026-11-10');
  assert.strictEqual(r.grid[hugo.id][i], 'V');
  const gema = byName(r, 'Gema'), j = r.days.findIndex((d) => d.date === '2026-11-26');
  assert.strictEqual(r.grid[gema.id][j], 'B');
  assert.ok(!r.warnings.some((w) => /días libres/.test(w.msg)));
});

test('cada noche sigue cubierta si falta la persona de noches (la cubre un sustituto)', () => {
  const inp = T.demoData();
  inp.absences = [{ workerId: 'w1', type: 'B', from: '2026-11-10', to: '2026-11-13' }];
  const r = T.generateMonth(inp, 2026, 11);
  r.days.forEach((d, i) => {
    if (!d.inMonth) return;
    assert.ok(r.units.some((u) => r.grid[u.id][i] === 'N'), 'sin noche ' + d.date);
  });
  const ana = byName(r, 'Ana');
  assert.strictEqual(r.grid[ana.id][r.days.findIndex((d) => d.date === '2026-11-11')], 'B');
});

test('si una persona de la pareja falta, la pareja sigue pero queda anotado y cuenta como ausencia parcial', () => {
  const inp = T.demoData();
  inp.absences = [{ workerId: 'w5', type: 'B', from: '2026-11-03', to: '2026-11-20' }];
  const r = T.generateMonth(inp, 2026, 11);
  const pair = r.units.find((u) => u.isPair);
  const i = r.days.findIndex((d) => d.date === '2026-11-04');
  assert.ok(isWork(r.grid[pair.id][i]) || r.grid[pair.id][i] === 'L');
  if (isWork(r.grid[pair.id][i])) assert.ok(/Solo Fran/.test(r.notes[pair.id]['2026-11-04']), r.notes[pair.id]['2026-11-04']);
});

test('vacaciones: lleva la cuenta de días disfrutados, planificados y restantes', () => {
  const inp = T.demoData();
  inp.absences = [
    { workerId: 'w8', type: 'V', from: '2026-11-09', to: '2026-11-22' },   // 14
    { workerId: 'w8', type: 'V', from: '2026-12-21', to: '2026-12-27' },   // 7 (futuros respecto a 30/11)
    { workerId: 'w8', type: 'B', from: '2026-11-25', to: '2026-11-26' },    // baja: NO gasta vacaciones
  ];
  const [h] = T.vacationBalances(inp, 2026, '2026-11-30').filter((x) => x.workerId === 'w8');
  assert.strictEqual(h.total, 30);
  assert.strictEqual(h.used, 14);
  assert.strictEqual(h.planned, 7);
  assert.strictEqual(h.remaining, 9);
  assert.strictEqual(h.remainingAsOf, 16);
});

test('vacaciones: con modo "laborables" no gastan los días libres que caen dentro', () => {
  const inp = T.demoData();
  inp.config.vacationCountMode = 'laborables';
  inp.absences = [{ workerId: 'w8', type: 'V', from: '2026-11-09', to: '2026-11-22' }];
  const [h] = T.vacationBalances(inp, 2026, '2026-11-30').filter((x) => x.workerId === 'w8');
  assert.ok(h.used < 14 && h.used >= 9, 'usados: ' + h.used);
});

test('vacaciones propias por trabajador (p. ej. 22 días)', () => {
  const inp = T.demoData();
  inp.workers[7].vacationDays = 22;
  const [h] = T.vacationBalances(inp, 2026, '2026-11-30').filter((x) => x.workerId === 'w8');
  assert.strictEqual(h.total, 22);
});

console.log('\nCasos límite');

test('un mes anterior a la fecha de inicio da un error claro', () => {
  assert.throws(() => T.generateMonth(input, 2026, 9), /anterior a la fecha de inicio/);
});

test('con una plantilla mínima no se rompe (2 personas)', () => {
  const inp = { config: {}, workers: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], absences: [] };
  const r = T.generateMonth(inp, 2026, 11);
  assert.strictEqual(r.units.length, 2);
  assert.ok(r.warnings.length > 0);
});

test('trabajador con fecha de baja/alta: sin contrato aparece como "-"', () => {
  const inp = T.demoData();
  inp.workers[8].startDate = '2026-11-16';
  const r = T.generateMonth(inp, 2026, 11);
  const irene = byName(r, 'Irene');
  assert.strictEqual(r.grid[irene.id][r.days.findIndex((d) => d.date === '2026-11-10')], '-');
  assert.ok(isWork(r.grid[irene.id][r.days.findIndex((d) => d.date === '2026-11-20')]) || r.grid[irene.id][r.days.findIndex((d) => d.date === '2026-11-20')] === 'L');
});

test('la validación detecta ediciones manuales que rompen reglas', () => {
  const r = T.generateMonth(input, 2026, 11);
  const jorge = byName(r, 'Jorge');
  const i = r.days.findIndex((d) => d.date === '2026-11-11');
  r.grid[jorge.id][i] = 'M';                       // Jorge tiene turno fijo de tarde
  const w = T.validate(r);
  assert.ok(w.some((x) => /turno fijo/.test(x.msg) && x.unitName === 'Jorge'));
});

console.log(`\n${passed} correctas, ${failed} con fallos\n`);
process.exit(failed ? 1 : 0);
