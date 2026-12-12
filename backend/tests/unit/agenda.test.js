'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../src/utils/agenda');

describe('agenda: conversión de zona horaria (America/Bogota, UTC-5)', () => {
  it('parteLocal convierte un instante UTC a fecha/día/minutos locales', () => {
    const p = A.parteLocal(new Date('2026-12-01T13:30:00Z'));
    assert.equal(p.fecha, '2026-12-01');
    assert.equal(p.dia, 2); // martes
    assert.equal(p.minutos, 8 * 60 + 30);
  });

  it('parteLocal respeta el cambio de día (02:00 UTC es la noche anterior en Colombia)', () => {
    const p = A.parteLocal(new Date('2026-12-02T02:00:00Z'));
    assert.equal(p.fecha, '2026-12-01');
    assert.equal(p.minutos, 21 * 60);
  });

  it('desdeLocal y parteLocal son inversas', () => {
    const d = A.desdeLocal('2026-12-24', 14 * 60 + 15);
    assert.equal(d.toISOString(), '2026-12-24T19:15:00.000Z');
    assert.deepEqual(A.parteLocal(d), { fecha: '2026-12-24', dia: 4, minutos: 14 * 60 + 15 });
  });

  it('diaSemana: 0=domingo ... 6=sábado', () => {
    assert.equal(A.diaSemana('2026-11-29'), 0);
    assert.equal(A.diaSemana('2026-12-05'), 6);
  });
});

describe('agenda: validaciones de entrada', () => {
  it('validarYMD acepta fechas reales', () => {
    assert.equal(A.validarYMD('2028-02-29'), '2028-02-29'); // bisiesto
  });

  it('validarYMD rechaza formato incorrecto y fechas imposibles con 400', () => {
    for (const malo of ['30/02/2026', '2026-2-3', '', null, undefined, 20261201, '2026-02-30', '2026-13-01']) {
      assert.throws(() => A.validarYMD(malo), (e) => e.statusCode === 400, `debió rechazar ${malo}`);
    }
  });

  it('parseFechaHora exige zona horaria explícita', () => {
    assert.throws(() => A.parseFechaHora('2026-12-01T09:00:00'), (e) => e.statusCode === 400 && /zona/.test(e.message));
    assert.throws(() => A.parseFechaHora('2026-12-01'), (e) => e.statusCode === 400);
    assert.throws(() => A.parseFechaHora(12345), (e) => e.statusCode === 400);
  });

  it('parseFechaHora normaliza a UTC y descarta los segundos', () => {
    assert.equal(A.parseFechaHora('2026-12-01T09:00:45-05:00').toISOString(), '2026-12-01T14:00:00.000Z');
    assert.equal(A.parseFechaHora('2026-12-01T14:00:00Z').toISOString(), '2026-12-01T14:00:00.000Z');
  });
});

describe('agenda: horas y solapamiento', () => {
  it('hhmmAMinutos y minutosAHHMM', () => {
    assert.equal(A.hhmmAMinutos('08:30:00'), 510);
    assert.equal(A.hhmmAMinutos('18:00'), 1080);
    assert.equal(A.minutosAHHMM(510), '08:30');
  });

  it('solapa: intervalos semiabiertos (terminar justo cuando otra empieza NO solapa)', () => {
    const t = (h) => new Date(`2026-12-01T${h}:00Z`);
    assert.equal(A.solapa(t('09:00'), t('10:00'), t('09:30'), t('10:30')), true);
    assert.equal(A.solapa(t('09:00'), t('10:00'), t('10:00'), t('11:00')), false);
    assert.equal(A.solapa(t('09:00'), t('10:00'), t('08:00'), t('09:00')), false);
    assert.equal(A.solapa(t('09:00'), t('12:00'), t('10:00'), t('11:00')), true); // contenida
  });
});

describe('agenda: generarSlots', () => {
  const ahoraPasado = new Date('2020-01-01T00:00:00Z');
  const base = { ymd: '2026-12-01', bloques: [{ ini: 480, fin: 720 }], duracion: 60, paso: 30, ocupadas: [], ahora: ahoraPasado };

  it('genera franjas cada `paso` minutos y ninguna termina después del cierre del bloque', () => {
    const s = A.generarSlots(base);
    assert.deepEqual(s.map((x) => x.hora), ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00']);
    assert.equal(s.at(-1).fin, A.desdeLocal('2026-12-01', 720).toISOString());
  });

  it('excluye franjas que se solapan con citas ocupadas, pero conserva las adyacentes', () => {
    const ocupada = { inicio: A.desdeLocal('2026-12-01', 9 * 60), fin: A.desdeLocal('2026-12-01', 10 * 60) };
    const horas = A.generarSlots({ ...base, ocupadas: [ocupada] }).map((x) => x.hora);
    assert.ok(!horas.includes('08:30') && !horas.includes('09:00') && !horas.includes('09:30'));
    assert.ok(horas.includes('08:00') && horas.includes('10:00'));
  });

  it('nunca ofrece franjas pasadas', () => {
    const ahora = A.desdeLocal('2026-12-01', 9 * 60 + 15);
    const horas = A.generarSlots({ ...base, ahora }).map((x) => x.hora);
    assert.equal(horas[0], '09:30');
  });

  it('soporta varios bloques en el día (mañana y tarde)', () => {
    const s = A.generarSlots({ ...base, bloques: [{ ini: 480, fin: 540 }, { ini: 840, fin: 900 }], duracion: 60, paso: 60 });
    assert.deepEqual(s.map((x) => x.hora), ['08:00', '14:00']);
  });

  it('un servicio más largo que el bloque no genera franjas', () => {
    assert.equal(A.generarSlots({ ...base, duracion: 300 }).length, 0);
  });
});

describe('agenda: formato', () => {
  it('formatoLocal muestra la hora de Colombia', () => {
    const txt = A.formatoLocal(new Date('2026-12-01T14:00:00Z'));
    assert.match(txt, /2026/);
    assert.match(txt, /9:00/);
  });
});
