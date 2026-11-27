// Ejecutar con: node tests/test.js
const assert = require('assert');
const S = require('../js/scheduler.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('FALLA ' + name + '\n   ' + e.message); process.exitCode = 1; }
}

function run({ absences, weeks = 26, start = '2026-10-26', config } = {}) {
  const d = require('../js/demo.js').demo();
  const ctx = S.makeContext(d.workers, absences === undefined ? [] : absences, config);
  const list = S.generateWeeks(ctx, start, weeks);
  const map = {};
  list.forEach(w => Object.entries(w.codes).forEach(([k, arr]) => arr.forEach((c, i) => { map[k + '|' + S.addDays(w.monday, i)] = c; })));
  const get = (k, iso) => map[k + '|' + iso];
  return { ctx, list, get, d };
}
const U = (ctx, name) => ctx.units.find(u => u.name.startsWith(name));

console.log('Sin ausencias (26 semanas)');
const base = run();

test('no hay incumplimientos de cobertura ni de descanso 12 h', () => {
  const w = S.validate(base.ctx, base.get, '2026-10-26', S.addDays('2026-10-26', 26 * 7 - 1))
    .filter(x => x.type !== 'libranza' || true);
  assert.deepStrictEqual(w.filter(x => x.type === 'cobertura' || x.type === 'descanso').slice(0, 5), []);
});

test('todos libran exactamente 2 días por semana (sin ausencias)', () => {
  const w = S.validate(base.ctx, base.get, '2026-10-26', S.addDays('2026-10-26', 26 * 7 - 1)).filter(x => x.type === 'libranza');
  assert.deepStrictEqual(w.slice(0, 5), []);
  base.list.forEach(wk => base.ctx.units.forEach(u => {
    const l = wk.codes[u.key].filter(c => c === 'L').length;
    assert.ok(l >= 2 && l <= 2, `${u.name} semana ${wk.monday}: ${l} libres`);
  }));
});

test('noches L-V siempre las hace Pedro y Pedro libra todos los fines de semana', () => {
  const pedro = U(base.ctx, 'Pedro').key;
  base.list.forEach(wk => {
    for (let i = 0; i < 5; i++) assert.strictEqual(wk.codes[pedro][i], 'N');
    assert.strictEqual(wk.codes[pedro][5], 'L'); assert.strictEqual(wk.codes[pedro][6], 'L');
  });
});

test('noches de fin de semana: mismo trabajador 3 semanas seguidas y luego rota', () => {
  const pool = base.ctx.pool;
  const who = base.list.map(wk => {
    const n5 = base.ctx.units.filter(u => wk.codes[u.key][5] === 'N').map(u => u.key);
    const n6 = base.ctx.units.filter(u => wk.codes[u.key][6] === 'N').map(u => u.key);
    assert.deepStrictEqual(n5, n6); assert.strictEqual(n5.length, 1);
    assert.ok(pool.includes(n5[0]));
    return n5[0];
  });
  for (let i = 0; i < who.length; i += 3) {
    if (i + 1 < who.length) assert.strictEqual(who[i], who[i + 1]);
    if (i + 2 < who.length) assert.strictEqual(who[i], who[i + 2]);
    if (i + 3 < who.length) assert.notStrictEqual(who[i], who[i + 3]);
  }
  assert.strictEqual(new Set(who).size, pool.length);
});

test('cada fin de semana libra una persona (aparte del de noches) y se le juntan lunes y martes siguientes', () => {
  const pedro = U(base.ctx, 'Pedro').key;
  base.list.forEach((wk, i) => {
    const off = base.ctx.units.filter(u => u.key !== pedro && wk.codes[u.key][5] === 'L' && wk.codes[u.key][6] === 'L');
    assert.strictEqual(off.length, 1, `semana ${wk.monday}: ${off.length} con fin de semana libre`);
    if (i + 1 < base.list.length) {
      const nx = base.list[i + 1].codes[off[0].key];
      assert.strictEqual(nx[0], 'L'); assert.strictEqual(nx[1], 'L');
      assert.ok(nx.slice(2, 7).every(c => c !== 'L'), 'solo lunes y martes libres esa semana');
    }
  });
});

test('el fin de semana libre se reparte equitativamente', () => {
  const pedro = U(base.ctx, 'Pedro').key, c = {};
  base.list.forEach(wk => base.ctx.units.forEach(u => {
    if (u.key !== pedro && wk.codes[u.key][5] === 'L' && wk.codes[u.key][6] === 'L') c[u.key] = (c[u.key] || 0) + 1;
  }));
  const v = Object.values(c); assert.ok(Math.max(...v) - Math.min(...v) <= 2, JSON.stringify(c));
});

test('libranzas correlativas L-M, M-X, X-J, J-V (cada semana "normal" avanza un día)', () => {
  let pairs = 0, devs = 0;
  base.ctx.units.filter(u => u.restMode === 'correlative' && !u.nightWeekday).forEach(u => {
    let prev = null;
    base.list.forEach(wk => {
      const s = wk.info.restStarts[u.key];
      if (s === undefined) { prev = null; return; }      // semana con fin de semana libre / arrastre: el ciclo se reanuda libre
      if (prev !== null) {
        pairs++;
        if (s !== (prev + 1) % S.cycleOf(base.ctx.cfg).n) { devs++; assert.ok(wk.info.adjustments.length > 0, 'desvío sin ajuste registrado ' + u.name); }
      }
      prev = s;
    });
  });
  assert.ok(pairs > 50);
  assert.ok(devs <= 6, 'demasiados ajustes de libranza: ' + devs);
  console.log('      (' + pairs + ' transiciones, ' + devs + ' ajustes por cobertura)');
});

test('turnos fijos se respetan; quien no hace noches no las hace; sin partidos si nadie falta', () => {
  base.list.forEach(wk => {
    wk.codes[U(base.ctx, 'Marta').key].forEach(c => assert.ok(['M', 'L'].includes(c), 'Marta ' + c));
    wk.codes[U(base.ctx, 'Irene').key].forEach(c => assert.ok(['T', 'L'].includes(c), 'Irene ' + c));
    ['Lucía', 'David', 'Marta', 'Irene'].forEach(n => wk.codes[U(base.ctx, n).key].forEach(c => assert.notStrictEqual(c, 'N')));
    base.ctx.units.forEach(u => wk.codes[u.key].forEach(c => assert.notStrictEqual(c, 'P')));
  });
});

test('Marta libra lunes y viernes salvo semanas de fin de semana libre', () => {
  const m = U(base.ctx, 'Marta').key;
  base.list.forEach((wk, i) => {
    const c = wk.codes[m], prev = i > 0 ? base.list[i - 1].codes[m] : null;
    if (c[5] === 'L') return;                       // semana de fin de semana libre
    if (prev && prev[5] === 'L' && prev[6] === 'L') return; // lunes y martes tras finde
    assert.deepStrictEqual([c[0], c[4]], ['L', 'L']);
  });
});

test('la pareja de 4 h cuenta como una sola persona', () => {
  const pair = base.ctx.units.find(u => u.members.length === 2);
  assert.ok(pair); assert.strictEqual(pair.hours, 8); assert.strictEqual(pair.name, 'Elena / Raúl');
});

console.log('Con vacaciones y baja');
const abs = require('../js/demo.js').demo().absences;
const withAbs = run({ absences: abs, weeks: 14 });

test('Ana está de vacaciones y Luis de baja los días indicados', () => {
  const ana = U(withAbs.ctx, 'Ana').key, luis = U(withAbs.ctx, 'Luis').key;
  for (let d = 9; d <= 15; d++) assert.strictEqual(withAbs.get(ana, `2026-11-${String(d).padStart(2, '0')}`), 'V');
  for (let d = 24; d <= 26; d++) assert.strictEqual(withAbs.get(luis, `2026-11-${d}`), 'B');
});

test('el turno partido solo aparece cuando hay ausencias y solo a quien puede hacerlo', () => {
  let n = 0;
  withAbs.list.forEach(wk => withAbs.ctx.units.forEach(u => wk.codes[u.key].forEach((c, i) => {
    if (c !== 'P') return; n++;
    const iso = S.addDays(wk.monday, i);
    assert.ok(abs.some(a => a.from <= iso && iso <= a.to), 'partido sin ausencia ' + iso);
    assert.ok(u.canPartido, u.name + ' no puede hacer partido');
  })));
  console.log('      (turnos partidos generados: ' + n + ')');
});

test('con ausencias sigue sin haber incumplimientos de descanso de 12 h', () => {
  const w = S.validate(withAbs.ctx, withAbs.get, '2026-10-26', S.addDays('2026-10-26', 14 * 7 - 1));
  assert.deepStrictEqual(w.filter(x => x.type === 'descanso'), []);
  const cob = w.filter(x => x.type === 'cobertura');
  console.log('      (avisos de cobertura con ausencias: ' + cob.length + ')');
});

test('con varias ausencias a la vez aparece el turno partido y la cobertura se mantiene', () => {
  const d = require('../js/demo.js').demo();
  const a = [{ workerId: 'w1', type: 'V', from: '2026-11-09', to: '2026-11-22' }, { workerId: 'w2', type: 'V', from: '2026-11-09', to: '2026-11-22' },
    { workerId: 'w11', type: 'B', from: '2026-11-10', to: '2026-11-14' }];
  const ctx = S.makeContext(d.workers, a, { cycleFrom: 0 });
  const wks = S.generateWeeks(ctx, '2026-11-02', 4);
  const get = (k, iso) => { const w = wks.find(x => x.monday <= iso && iso <= S.addDays(x.monday, 6)); return w && w.codes[k][S.weekday(iso)]; };
  assert.deepStrictEqual(S.validate(ctx, get, '2026-11-02', '2026-11-29').filter(x => x.type !== 'libranza'), []);
  const ps = wks.flatMap(w => ctx.units.flatMap(u => w.codes[u.key].filter(c => c === 'P')));
  assert.ok(ps.length >= 1, 'debería haber turno partido');
  wks.forEach(w => { ['Marta', 'Irene', 'Pedro', 'Lucía'].forEach(n => assert.ok(!w.codes[ctx.units.find(u => u.name === n).key].includes('P') || n === 'Lucía')); });
});

test('si falta el de noches L-V, otra persona cubre la noche', () => {
  const d = require('../js/demo.js').demo();
  const ctx = S.makeContext(d.workers, [{ id: 'x', workerId: 'w4', type: 'V', from: '2026-11-02', to: '2026-11-13' }]);
  const wks = S.generateWeeks(ctx, '2026-10-26', 4);
  const pedro = ctx.units.find(u => u.name === 'Pedro').key;
  wks.slice(1, 3).forEach(wk => {
    for (let i = 0; i < 5; i++) {
      assert.strictEqual(wk.codes[pedro][i], 'V');
      assert.strictEqual(ctx.units.filter(u => wk.codes[u.key][i] === 'N').length, 1);
    }
  });
});

test('contador de vacaciones', () => {
  const r = S.vacationSummary(abs.length ? require('../js/demo.js').demo().workers : [], abs, 2026, 'naturales');
  const ana = r.find(x => x.name === 'Ana');
  assert.strictEqual(ana.used, 7); assert.strictEqual(ana.remaining, 23);
  const l = S.vacationSummary(require('../js/demo.js').demo().workers, abs, 2026, 'laborables').find(x => x.name === 'Ana');
  assert.strictEqual(l.used, 5);
  assert.strictEqual(S.vacationSummary(require('../js/demo.js').demo().workers, abs, 2026, 'naturales').find(x => x.name === 'Luis').used, 0); // la baja no resta vacaciones
});

test('encadenar meses da lo mismo que generar de golpe', () => {
  const d = require('../js/demo.js').demo();
  const ctx = S.makeContext(d.workers, []);
  const all = S.generateWeeks(ctx, '2026-10-26', 8);
  const a = S.generateWeeks(ctx, '2026-10-26', 4);
  const b = S.generateWeeks(ctx, S.addDays('2026-10-26', 28), 4, JSON.parse(JSON.stringify(a[3].state)));
  assert.deepStrictEqual([...a, ...b].map(w => w.codes), all.map(w => w.codes));
});

console.log('Noches de todos los fines de semana (salvo el que libra)');
test('la persona de noches de finde las hace todos los fines de semana salvo cuando libra, y libra lunes y viernes', () => {
  const d = require('../js/demo.js').demo();
  d.workers.forEach(x => { x.weekendNight = false; });
  const sara = d.workers.find(x => x.name === 'Sara');
  Object.assign(sara, { role: 'nochesFinde', restMode: 'fixed', restDays: [0, 4] });
  const ctx = S.makeContext(d.workers, []);
  const wks = S.generateWeeks(ctx, '2026-10-26', 26);
  const u = ctx.units.find(x => x.name === 'Sara').key;
  let nights = 0, off = 0;
  wks.forEach((w, i) => {
    const c = w.codes[u], prev = i ? wks[i - 1].codes[u] : null;
    const restWeekend = c[5] === 'L' && c[6] === 'L';
    if (restWeekend) { off++; assert.ok(c.slice(1, 5).every(x => x !== 'L'), 'sin libres entre semana (salvo el lunes tras la noche del domingo)'); }
    else {
      nights++; assert.strictEqual(c[5], 'N'); assert.strictEqual(c[6], 'N');
      const afterRest = prev && prev[5] === 'L' && prev[6] === 'L';
      if (afterRest) { assert.strictEqual(c[0], 'L'); assert.strictEqual(c[1], 'L'); }
      else { assert.strictEqual(c[0], 'L'); assert.strictEqual(c[4], 'L'); }
    }
    // siempre hay alguien de noche el fin de semana
    assert.strictEqual(ctx.units.filter(x => w.codes[x.key][5] === 'N').length, 1);
    assert.strictEqual(ctx.units.filter(x => w.codes[x.key][6] === 'N').length, 1);
  });
  assert.ok(off >= 2 && off <= 4, 'fines de semana libres: ' + off);
  const g = (k, iso) => { const w = wks.find(x => x.monday <= iso && iso <= S.addDays(x.monday, 6)); return w && w.codes[k][S.weekday(iso)]; };
  assert.deepStrictEqual(S.validate(ctx, g, '2026-10-26', '2027-04-24').filter(x => x.type !== 'libranza'), []);
  console.log('      (fines de semana de noches: ' + nights + ', libres: ' + off + ')');
});

console.log('Plantilla ajustada (7 unidades, 2 mañana + 2 tarde sin margen)');
test('siempre 2 de mañana y 2 de tarde, sin otros incumplimientos, con una plantilla justa', () => {
  const w = (id, name, x) => Object.assign({ id, name, hours: 8, pairWith: '', fixedShift: '', role: 'normal', weekendNight: false, noNights: false,
    noPartido: false, restMode: 'correlative', restStart: '', restDays: [], restDaysPartido: [], vacationAllowance: 30 }, x || {});
  const workers = [w('1', 'Sara', { hours: 4, pairWith: '2', noNights: true }), w('2', 'Ángela', { hours: 4, pairWith: '1', noNights: true }),
    w('3', 'Ortega', { weekendNight: true }), w('4', 'Alejandro', { weekendNight: true }), w('5', 'Lorena', { noNights: true }),
    w('6', 'Manu', { role: 'nochesLV' }), w('7', 'Pablo', { noNights: true }), w('8', 'Edu', { noNights: true })];
  const ctx = S.makeContext(workers, [], { flexRest: true });
  const wks = S.generateWeeks(ctx, '2026-10-26', 26);
  const g = (k, iso) => { const x = wks.find(y => y.monday <= iso && iso <= S.addDays(y.monday, 6)); return x && x.codes[k][S.weekday(iso)]; };
  assert.deepStrictEqual(S.validate(ctx, g, '2026-10-26', S.addDays('2026-10-26', 26 * 7 - 1)), []);
  // con la opción desactivada vuelven los huecos (comprobación de que el ajuste es lo que los arregla)
  const strict = S.makeContext(workers, [], { flexRest: false, allowPhaseShift: false });
  const w2 = S.generateWeeks(strict, '2026-10-26', 8);
  assert.ok(w2.some(x => x.info.deficit > 0));
});

console.log('Configuración real: Manu noches L-V; Ortega solo tardes + noches de finde; Alejandro/Pablo/Edu cubren');
const realWorkers = () => {
  const w = (id, name, x) => Object.assign({ id, name, hours: 8, pairWith: '', fixedShift: '', role: 'normal', weekendNight: false, noNights: false,
    noPartido: false, restMode: 'correlative', restStart: '', restDays: [], restDaysPartido: [], restAfterWeekend: true, vacationAllowance: 30 }, x || {});
  return [w('1', 'Sara', { hours: 4, pairWith: '2', noNights: true }), w('2', 'Ángela', { hours: 4, pairWith: '1', noNights: true }),
    w('3', 'Ortega', { fixedShift: 'T', role: 'nochesFinde', restMode: 'fixed', restDays: [0, 4], restAfterWeekend: false }),
    w('4', 'Alejandro', { weekendNight: true }), w('5', 'Lorena', { noNights: true }), w('6', 'Manu', { role: 'nochesLV' }),
    w('7', 'Pablo', { weekendNight: true }), w('8', 'Edu', { weekendNight: true })];
};
test('Ortega: solo tardes, noches de finde salvo su finde libre, lunes y viernes siempre; cubren Alejandro/Pablo/Edu por turnos; días libres siempre seguidos', () => {
  // 8 h: tras la noche del domingo (hasta las 7:00) entra a las 15:00 el lunes de su semana de fin de semana libre
  const ctx = S.makeContext(realWorkers(), [], { minRestHours: 8 });
  const wks = S.generateWeeks(ctx, '2026-10-26', 52);
  const key = n => ctx.units.find(u => u.name.startsWith(n)).key;
  const [O, M] = [key('Ortega'), key('Manu')], cover = { Alejandro: 0, Pablo: 0, Edu: 0 };
  let restWeekends = 0;
  wks.forEach((wk, i) => {
    const c = wk.codes[O];
    c.forEach(x => assert.ok(['T', 'N', 'L'].includes(x), 'Ortega solo tardes: ' + x));
    for (let d = 0; d < 5; d++) assert.strictEqual(wk.codes[M][d], 'N');
    assert.strictEqual(wk.codes[M][5], 'L'); assert.strictEqual(wk.codes[M][6], 'L');
    const off = ctx.units.filter(u => u.key !== M && wk.codes[u.key][5] === 'L' && wk.codes[u.key][6] === 'L');
    assert.strictEqual(off.length, 1, 'un solo fin de semana libre por semana');
    // Ortega: SIEMPRE lunes y viernes libres, salvo la semana de su fin de semana libre
    if (off[0].key === O) {
      restWeekends++;
      assert.deepStrictEqual([c[0], c[4]], ['T', 'T']);
      const nights = ['Alejandro', 'Pablo', 'Edu'].filter(n => wk.codes[key(n)][5] === 'N' && wk.codes[key(n)][6] === 'N');
      assert.strictEqual(nights.length, 1, 'una sola persona cubre las dos noches'); cover[nights[0]]++;
    } else {
      assert.deepStrictEqual([c[0], c[4], c[5], c[6]], ['L', 'L', 'N', 'N']);
    }
    // el resto: libres siempre seguidos (los de patrón correlativo)
    ctx.units.filter(u => u.restMode === 'correlative').forEach(u => {
      const l = wk.codes[u.key].map((x, d) => (x === 'L' && d < 5 ? d : -1)).filter(d => d >= 0);
      if (l.length === 2) assert.strictEqual(l[1] - l[0], 1, `${u.name} semana ${wk.monday}: libres separados ${l}`);
    });
  });
  const v = Object.values(cover);
  assert.ok(restWeekends >= 6, 'Ortega entra en el reparto: ' + restWeekends);
  assert.ok(Math.max(...v) - Math.min(...v) <= 1, 'sustituciones equilibradas ' + JSON.stringify(cover));
  console.log('      (fines de semana libres de Ortega: ' + restWeekends + '; sustituciones ' + JSON.stringify(cover) + ')');
});
test('con días libres siempre seguidos solo puede faltar gente la semana del fin de semana libre de Ortega; permitiendo días sueltos no falta nadie', () => {
  const strict = S.makeContext(realWorkers(), [], { minRestHours: 8 });
  const wks = S.generateWeeks(strict, '2026-10-26', 52);
  const g = (k, iso) => { const x = wks.find(y => y.monday <= iso && iso <= S.addDays(y.monday, 6)); return x && x.codes[k][S.weekday(iso)]; };
  const O = strict.units.find(u => u.name === 'Ortega').key;
  const bad = S.validate(strict, g, '2026-10-26', S.addDays('2026-10-26', 52 * 7 - 1)).filter(x => x.type !== 'libranza');
  // la primera semana generada arranca sin historial de rotación: no cuenta
  bad.filter(x => x.date >= '2026-11-02').forEach(x => { const wk = wks.find(y => y.monday <= x.date && x.date <= S.addDays(y.monday, 6)); assert.strictEqual(wk.codes[O][5], 'L', 'hueco fuera de la semana de Ortega: ' + x.date); });
  const flex = S.makeContext(realWorkers(), [], { minRestHours: 8, flexRest: true });
  const w2 = S.generateWeeks(flex, '2026-10-26', 52);
  const g2 = (k, iso) => { const x = w2.find(y => y.monday <= iso && iso <= S.addDays(y.monday, 6)); return x && x.codes[k][S.weekday(iso)]; };
  assert.deepStrictEqual(S.validate(flex, g2, '2026-10-26', S.addDays('2026-10-26', 52 * 7 - 1)), []);
  console.log('      (huecos con días siempre seguidos: ' + bad.length + ')');
});

console.log(`\n${passed} pruebas correctas`);
