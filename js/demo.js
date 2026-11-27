/* Datos de ejemplo (se pueden borrar desde la app). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DemoData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const w = (id, name, extra) => Object.assign({
    id, name, hours: 8, pairWith: '', fixedShift: '', role: 'normal', weekendNight: false,
    noNights: false, noPartido: false, restMode: 'correlative', restStart: '', restDays: [],
    restDaysPartido: [], vacationAllowance: 30,
  }, extra || {});

  function demo() {
    return {
      workers: [
        w('w1', 'Ana'),
        w('w2', 'Luis'),
        w('w3', 'Marta', { fixedShift: 'M', restMode: 'fixed', restDays: [0, 4], restDaysPartido: [1, 2] }),
        w('w4', 'Pedro', { role: 'nochesLV' }),
        w('w5', 'Sara', { weekendNight: true }),
        w('w6', 'Javier', { weekendNight: true }),
        w('w7', 'Lucía', { noNights: true }),
        w('w8', 'Elena', { hours: 4, pairWith: 'w9' }),
        w('w9', 'Raúl', { hours: 4, pairWith: 'w8' }),
        w('w10', 'Irene', { fixedShift: 'T' }),
        w('w11', 'David', { noNights: true }),
        w('w12', 'Carmen', { weekendNight: true }),
      ],
      absences: [
        { id: 'a1', workerId: 'w1', type: 'V', from: '2026-11-09', to: '2026-11-15' },
        { id: 'a2', workerId: 'w2', type: 'B', from: '2026-11-24', to: '2026-11-26' },
      ],
    };
  }
  return { demo };
});
