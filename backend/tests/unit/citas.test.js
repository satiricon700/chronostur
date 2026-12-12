'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const { instalarAgendaFalsa, diaHabil, iso } = require('../helpers/agendaFalsa');
const A = require('../../src/utils/agenda');
const citas = require('../../src/services/citaService');

const cliente = { id: 4, rol: 'cliente', nombre: 'Laura' };
const prof = { id: 2, rol: 'profesional', nombre: 'Dra. Ríos' };
const admin = { id: 1, rol: 'administrador', nombre: 'Admin' };
const reserva = (ymd, hhmm, extra = {}) => ({ id_profesional: 2, id_servicio: 1, fecha_inicio: iso(ymd, hhmm), ...extra });
const rechaza = (promesa, codigo, texto) => assert.rejects(promesa, (e) => {
  assert.equal(e.statusCode, codigo, `esperaba ${codigo}, llegó ${e.statusCode}: ${e.message}`);
  if (texto) assert.match(e.message, texto);
  return true;
});

let mem;
let ymd;
beforeEach(() => { fake.reiniciar(); mem = instalarAgendaFalsa(fake); ymd = diaHabil(5); });

describe('disponibilidad', () => {
  it('ofrece franjas dentro del horario (mañana y tarde) para un día hábil', async () => {
    const r = await citas.disponibilidad({ id_profesional: '2', id_servicio: '1', fecha: ymd });
    assert.equal(r.disponibles.length, 14); // 7 por bloque con cita de 60 min cada 30
    assert.equal(r.disponibles[0].hora, '08:00');
    assert.equal(r.disponibles.at(-1).hora, '17:00');
  });

  it('un domingo (sin horario) no tiene franjas', async () => {
    let d = 5;
    while (A.diaSemana(A.parteLocal(new Date(Date.now() + d * A.MS_DIA)).fecha) !== 0) d++;
    const domingo = A.parteLocal(new Date(Date.now() + d * A.MS_DIA)).fecha;
    assert.equal((await citas.disponibilidad({ id_profesional: 2, id_servicio: 1, fecha: domingo })).disponibles.length, 0);
  });

  it('tras reservar, desaparecen las franjas solapadas pero no las adyacentes', async () => {
    await citas.reservar(cliente, reserva(ymd, '09:00'));
    const horas = (await citas.disponibilidad({ id_profesional: 2, id_servicio: 1, fecha: ymd })).disponibles.map((s) => s.hora);
    assert.deepEqual(horas.filter((h) => ['08:30', '09:00', '09:30'].includes(h)), []);
    assert.ok(horas.includes('08:00') && horas.includes('10:00'));
  });

  it('valida parámetros', async () => {
    await rechaza(citas.disponibilidad({ id_profesional: 2, id_servicio: 1, fecha: '2026-02-30' }), 400);
    await rechaza(citas.disponibilidad({ id_servicio: 1, fecha: ymd }), 400);
  });
});

describe('reservar', () => {
  it('crea la cita y notifica al cliente y al profesional', async () => {
    const r = await citas.reservar(cliente, reserva(ymd, '09:00'));
    assert.equal(r.length, 1);
    assert.equal(r[0].estado, 'pendiente');
    assert.deepEqual(mem.notificaciones.map((n) => n.id_usuario).sort(), [2, 4]);
    assert.ok(mem.notificaciones.every((n) => n.tipo === 'confirmacion'));
  });

  it('rechaza solapamiento (409) pero permite cita adyacente', async () => {
    await citas.reservar(cliente, reserva(ymd, '09:00'));
    await rechaza(citas.reservar(cliente, reserva(ymd, '09:30')), 409, /solapa/);
    await rechaza(citas.reservar(cliente, reserva(ymd, '08:30')), 409, /solapa/);
    const ok = await citas.reservar(cliente, reserva(ymd, '10:00'));
    assert.equal(ok.length, 1);
  });

  it('rechaza franjas fuera del horario de atención (antes, después y al cruzar el cierre)', async () => {
    await rechaza(citas.reservar(cliente, reserva(ymd, '07:00')), 409, /fuera del horario/);
    await rechaza(citas.reservar(cliente, reserva(ymd, '11:30')), 409, /fuera del horario/);
    await rechaza(citas.reservar(cliente, reserva(ymd, '13:00')), 409, /fuera del horario/); // hora de almuerzo
  });

  it('rechaza fechas pasadas y formatos sin zona horaria', async () => {
    await rechaza(citas.reservar(cliente, { ...reserva(ymd, '09:00'), fecha_inicio: '2020-01-06T09:00:00-05:00' }), 400, /futura/);
    await rechaza(citas.reservar(cliente, { ...reserva(ymd, '09:00'), fecha_inicio: `${ymd}T09:00:00` }), 400, /zona/);
  });

  it('el cliente no puede reservar a nombre de otro: el id_cliente del body se ignora', async () => {
    const r = await citas.reservar(cliente, reserva(ymd, '09:00', { id_cliente: 99 }));
    assert.equal(r[0].id_cliente, 4);
  });

  it('el administrador debe indicar id_cliente; el profesional solo agenda en su propia agenda', async () => {
    await rechaza(citas.reservar(admin, reserva(ymd, '15:00')), 400, /id_cliente/);
    const r = await citas.reservar(admin, reserva(ymd, '15:00', { id_cliente: 4 }));
    assert.equal(r[0].id_cliente, 4);
    await rechaza(citas.reservar(prof, { ...reserva(ymd, '16:00'), id_profesional: 3, id_cliente: 4 }), 403);
  });

  it('traduce la violación de la restricción EXCLUDE de PostgreSQL (23P01) a 409', async () => {
    fake.reiniciar();
    instalarAgendaFalsa(fake, { errorInsert: Object.assign(new Error('conflicting key value violates exclusion constraint'), { code: '23P01' }) });
    await rechaza(citas.reservar(cliente, reserva(ymd, '09:00')), 409, /ya tiene una cita/);
  });
});

describe('citas recurrentes', () => {
  it('crea una cita por semana con exactamente 7 días de diferencia', async () => {
    const r = await citas.reservar(cliente, reserva(ymd, '16:00', { repetir_semanas: 3 }));
    assert.equal(r.length, 3);
    assert.equal(new Date(r[1].fecha_inicio) - new Date(r[0].fecha_inicio), 7 * A.MS_DIA);
    assert.equal(new Date(r[2].fecha_inicio) - new Date(r[1].fecha_inicio), 7 * A.MS_DIA);
    assert.equal(mem.notificaciones.length, 6);
  });

  it('el máximo es 12 semanas', async () => {
    await rechaza(citas.reservar(cliente, reserva(ymd, '16:00', { repetir_semanas: 13 })), 400, /12/);
    const r = await citas.reservar(cliente, reserva(ymd, '16:00', { repetir_semanas: 12 }));
    assert.equal(r.length, 12);
  });

  it('si una semana choca se emite ROLLBACK y se informa el conflicto (409)', async () => {
    const dosSemanas = A.parteLocal(new Date(A.desdeLocal(ymd, 0).getTime() + 14 * A.MS_DIA)).fecha;
    mem.citas.push({ id_cita: 500, id_cliente: 9, id_profesional: 2, id_servicio: 1, estado: 'confirmada',
      fecha_inicio: A.desdeLocal(dosSemanas, 16 * 60), fecha_fin: A.desdeLocal(dosSemanas, 17 * 60) });
    await rechaza(citas.reservar(cliente, reserva(ymd, '16:00', { repetir_semanas: 3 })), 409, /solapa/);
    assert.ok(fake.sqls().includes('ROLLBACK'), 'la transacción debe revertirse para que no queden citas parciales');
    assert.ok(!fake.sqls().includes('COMMIT'));
  });
});

describe('regla de antelación (24 horas)', () => {
  const insertarCita = (extra) => {
    const c = { id_cita: 900, id_cliente: 4, id_profesional: 2, id_servicio: 1, estado: 'pendiente', ...extra };
    mem.citas.push(c);
    return c;
  };
  const enHoras = (h) => { const i = new Date(Date.now() + h * 3600000); return { fecha_inicio: i, fecha_fin: new Date(i.getTime() + 3600000) }; };

  it('el cliente puede cancelar y reprogramar con MÁS de 24 h de antelación', async () => {
    const c = insertarCita(enHoras(72));
    const nueva = await citas.reprogramar(cliente, c.id_cita, { fecha_inicio: iso(ymd, '14:00') });
    assert.equal(nueva.estado, 'pendiente');
    assert.equal((await citas.cancelar(cliente, c.id_cita)).estado, 'cancelada');
  });

  it('el cliente NO puede cancelar ni reprogramar con MENOS de 24 h (409)', async () => {
    const c = insertarCita(enHoras(5));
    await rechaza(citas.cancelar(cliente, c.id_cita), 409, /24 horas/);
    await rechaza(citas.reprogramar(cliente, c.id_cita, { fecha_inicio: iso(ymd, '15:00') }), 409, /24 horas/);
    assert.equal(mem.citas[0].estado, 'pendiente');
  });

  it('el límite es exacto: 23 h 59 min bloquea, 24 h 01 min permite', async () => {
    await rechaza(citas.cancelar(cliente, insertarCita({ id_cita: 901, ...enHoras(23.98) }).id_cita), 409);
    assert.equal((await citas.cancelar(cliente, insertarCita({ id_cita: 902, ...enHoras(24.02) }).id_cita)).estado, 'cancelada');
  });

  it('profesional y administrador pueden cancelar sin la restricción', async () => {
    const c = insertarCita(enHoras(2));
    assert.equal((await citas.cancelar(prof, c.id_cita)).estado, 'cancelada');
    const c2 = insertarCita({ id_cita: 903, ...enHoras(2) });
    assert.equal((await citas.cancelar(admin, c2.id_cita)).estado, 'cancelada');
  });

  it('no se puede modificar una cita ya cancelada o atendida', async () => {
    const c = insertarCita({ ...enHoras(72), estado: 'cancelada' });
    await rechaza(citas.cancelar(cliente, c.id_cita), 409, /cancelada/);
    await rechaza(citas.reprogramar(cliente, c.id_cita, { fecha_inicio: iso(ymd, '15:00') }), 409);
  });

  it('al reprogramar se notifica a la OTRA parte, no a quien ejecuta la acción', async () => {
    const c = insertarCita(enHoras(72));
    mem.notificaciones.length = 0;
    await citas.reprogramar(cliente, c.id_cita, { fecha_inicio: iso(ymd, '14:00') });
    assert.deepEqual(mem.notificaciones.map((n) => [n.id_usuario, n.tipo]), [[2, 'reprogramacion']]);
  });

  it('reprogramar no puede solaparse con OTRA cita del profesional', async () => {
    await citas.reservar(admin, reserva(ymd, '14:00', { id_cliente: 9 }));
    const propia = insertarCita({ fecha_inicio: A.desdeLocal(ymd, 16 * 60), fecha_fin: A.desdeLocal(ymd, 17 * 60) });
    await rechaza(citas.reprogramar(cliente, propia.id_cita, { fecha_inicio: iso(ymd, '14:30') }), 409, /solapa/);
  });

  it('reprogramar puede traslapar con la cita misma (se excluye a sí misma del chequeo)', async () => {
    const propia = insertarCita({ fecha_inicio: A.desdeLocal(ymd, 14 * 60), fecha_fin: A.desdeLocal(ymd, 15 * 60) });
    const r = await citas.reprogramar(cliente, propia.id_cita, { fecha_inicio: iso(ymd, '14:30') });
    assert.equal(new Date(r.fecha_inicio).toISOString(), A.desdeLocal(ymd, 14 * 60 + 30).toISOString());
    assert.equal(new Date(r.fecha_fin) - new Date(r.fecha_inicio), 3600000, 'se conserva la duración');
  });
});

describe('permisos sobre citas', () => {
  it('un cliente ajeno recibe 403 al cancelar u obtener la cita de otro', async () => {
    const [c] = await citas.reservar(cliente, reserva(ymd, '09:00'));
    const ajeno = { id: 99, rol: 'cliente' };
    await rechaza(citas.cancelar(ajeno, c.id_cita), 403);
    await rechaza(citas.obtener(ajeno, c.id_cita), 403);
  });

  it('un profesional ajeno no puede cambiar el estado de citas de otro', async () => {
    const [c] = await citas.reservar(cliente, reserva(ymd, '09:00'));
    await rechaza(citas.cambiarEstado({ id: 3, rol: 'profesional' }, c.id_cita, 'confirmada'), 403);
  });

  it('cita inexistente -> 404', async () => {
    await rechaza(citas.cancelar(cliente, 12345), 404);
  });
});

describe('máquina de estados', () => {
  it('pendiente → confirmada → atendida y notifica al cliente', async () => {
    const [c] = await citas.reservar(cliente, reserva(ymd, '09:00'));
    mem.notificaciones.length = 0;
    assert.equal((await citas.cambiarEstado(prof, c.id_cita, 'confirmada')).estado, 'confirmada');
    assert.equal((await citas.cambiarEstado(prof, c.id_cita, 'atendida')).estado, 'atendida');
    assert.deepEqual(mem.notificaciones.map((n) => n.id_usuario), [4, 4]);
  });

  it('transiciones inválidas -> 409; estado desconocido -> 400', async () => {
    const [c] = await citas.reservar(cliente, reserva(ymd, '09:00'));
    await rechaza(citas.cambiarEstado(prof, c.id_cita, 'atendida'), 409, /'pendiente' a 'atendida'/);
    await citas.cambiarEstado(prof, c.id_cita, 'confirmada');
    await citas.cambiarEstado(prof, c.id_cita, 'atendida');
    await rechaza(citas.cambiarEstado(prof, c.id_cita, 'cancelada'), 409);   // atendida es final
    await rechaza(citas.cambiarEstado(prof, c.id_cita, 'inventado'), 400);
  });

  it('cancelar vía estado genera notificación de tipo "cancelacion"', async () => {
    const [c] = await citas.reservar(cliente, reserva(ymd, '09:00'));
    mem.notificaciones.length = 0;
    await citas.cambiarEstado(prof, c.id_cita, 'cancelada');
    assert.equal(mem.notificaciones[0].tipo, 'cancelacion');
  });
});

describe('listar (alcance por rol y filtros)', () => {
  beforeEach(() => {
    fake.cuando(/^SELECT COUNT\(\*\)::int AS total FROM citas c/, () => ({ rows: [{ total: 0 }] }));
    fake.cuando(/^SELECT c\.id_cita.* ORDER BY c\.fecha_inicio/, () => ({ rows: [] }));
  });
  const ultimaListada = () => fake.consultas.filter((c) => /ORDER BY c\.fecha_inicio/.test(c.sql)).at(-1);

  it('cliente: siempre filtra por su propio id y no puede espiar a otros con id_cliente', async () => {
    await citas.listar(cliente, { id_cliente: '99' });
    const q = ultimaListada();
    assert.match(q.sql, /c\.id_cliente = \$1/);
    assert.deepEqual(q.params, [4]);
  });

  it('profesional: solo su agenda, ignorando id_profesional del query', async () => {
    await citas.listar(prof, { id_profesional: '3' });
    const q = ultimaListada();
    assert.match(q.sql, /c\.id_profesional = \$1/);
    assert.deepEqual(q.params, [2]);
  });

  it('administrador: puede filtrar por cliente, profesional, estado y rango', async () => {
    await citas.listar(admin, { id_cliente: '4', id_profesional: '2', estado: 'confirmada', desde: '2026-12-01', hasta: '2026-12-31' });
    const q = ultimaListada();
    assert.equal(q.params.length, 5);
    assert.deepEqual(q.params.slice(0, 3), [4, 2, 'confirmada']);
    assert.equal(q.params[3].toISOString(), '2026-12-01T05:00:00.000Z');
    assert.equal(q.params[4].toISOString(), '2027-01-01T05:00:00.000Z'); // "hasta" es inclusivo
  });

  it('valida estado y fechas del filtro (400) y limita la paginación a 100', async () => {
    await rechaza(citas.listar(admin, { estado: 'x' }), 400);
    await rechaza(citas.listar(admin, { desde: 'ayer' }), 400);
    const r = await citas.listar(admin, { limite: '5000', offset: '-4' });
    assert.equal(r.limite, 100);
    assert.equal(r.offset, 0);
  });

  it('no concatena valores del usuario en el SQL (protección contra inyección)', async () => {
    await citas.listar(admin, { id_cliente: '4', orden: "asc; DROP TABLE citas;--" });
    const q = ultimaListada();
    assert.ok(!/DROP TABLE/i.test(q.sql));
    assert.match(q.sql, /ORDER BY c\.fecha_inicio ASC/);
  });
});
