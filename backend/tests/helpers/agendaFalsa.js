'use strict';

/**
 * Simula en memoria las consultas SQL de citaService (profesional, horarios, servicios, citas).
 * No ejecuta SQL real: valida la LÓGICA de negocio de la capa de servicios.
 * La restricción EXCLUDE de PostgreSQL se verifica en las pruebas de integración.
 */

const A = require('../../src/utils/agenda');

function instalarAgendaFalsa(fake, opciones = {}) {
  const mem = { citas: [], notificaciones: [], sig: 1 };
  const nombres = { 2: 'Dra. Ríos', 3: 'Ing. Mejía', 4: 'Laura' };
  const servicio = { nombre: 'Consulta', duracion_minutos: 60, tarifa: '50000.00' };

  fake.cuando(/FROM usuarios WHERE id_usuario = \$1 AND rol = 'profesional'/, (p) => ({ rows: [{ id_usuario: p[0] }] }));
  fake.cuando(/FROM usuarios WHERE id_usuario = \$1 AND rol = 'cliente'/, () => ({ rows: [{ x: 1 }] }));
  fake.cuando(/FROM horarios WHERE id_profesional/, (p) => ({
    rows: p[1] >= 1 && p[1] <= 5
      ? [{ hora_inicio: '08:00:00', hora_fin: '12:00:00' }, { hora_inicio: '14:00:00', hora_fin: '18:00:00' }] : [],
  }));
  fake.cuando(/SELECT nombre, duracion_minutos FROM servicios/, () => ({ rows: [servicio] }));
  fake.cuando(/SELECT duracion_minutos FROM servicios/, () => ({ rows: [servicio] }));

  fake.cuando(/^SELECT 1 FROM citas/, (p) => {
    const [prof, ini, fin, excluir] = p;
    const choque = mem.citas.find((c) => c.id_profesional === prof && ['pendiente', 'confirmada'].includes(c.estado)
      && c.fecha_inicio < fin && c.fecha_fin > ini && (excluir === null || c.id_cita !== excluir));
    return { rows: choque ? [{ x: 1 }] : [] };
  });
  fake.cuando(/^SELECT fecha_inicio, fecha_fin FROM citas/, (p) => ({
    rows: mem.citas.filter((c) => c.id_profesional === p[0] && ['pendiente', 'confirmada'].includes(c.estado)
      && c.fecha_inicio < p[2] && c.fecha_fin > p[1]),
  }));
  fake.cuando(/^INSERT INTO citas/, (p) => {
    if (opciones.errorInsert) throw opciones.errorInsert;
    const c = { id_cita: mem.sig++, id_cliente: p[0], id_profesional: p[1], id_servicio: p[2], fecha_inicio: p[3], fecha_fin: p[4], estado: 'pendiente' };
    mem.citas.push(c);
    return { rows: [{ id_cita: c.id_cita }] };
  });
  fake.cuando(/^SELECT c\.id_cita.* WHERE c\.id_cita = \$1/, (p) => {
    const c = mem.citas.find((x) => x.id_cita === p[0]);
    return { rows: c ? [{ ...c, cliente_nombre: nombres[c.id_cliente] || 'Cliente', profesional_nombre: nombres[c.id_profesional] || 'Profesional',
      servicio_nombre: servicio.nombre, duracion_minutos: servicio.duracion_minutos, tarifa: servicio.tarifa }] : [] };
  });
  fake.cuando(/^SELECT \* FROM citas WHERE id_cita/, (p) => ({ rows: mem.citas.filter((c) => c.id_cita === p[0]) }));
  fake.cuando(/^UPDATE citas SET fecha_inicio/, (p) => {
    const c = mem.citas.find((x) => x.id_cita === p[0]);
    Object.assign(c, { fecha_inicio: p[1], fecha_fin: p[2], estado: 'pendiente' });
  });
  fake.cuando(/^UPDATE citas SET estado = 'cancelada'/, (p) => { mem.citas.find((x) => x.id_cita === p[0]).estado = 'cancelada'; });
  fake.cuando(/^UPDATE citas SET estado = \$2/, (p) => { mem.citas.find((x) => x.id_cita === p[0]).estado = p[1]; });
  fake.cuando(/^INSERT INTO notificaciones/, (p) => { mem.notificaciones.push({ id_usuario: p[0], id_cita: p[1], tipo: p[2], mensaje: p[3] }); });
  return mem;
}

/** Primer día hábil (lun-vie, hora Bogotá) que esté al menos `diasMin` días en el futuro. */
function diaHabil(diasMin) {
  for (let d = diasMin; d < diasMin + 10; d++) {
    const ymd = A.parteLocal(new Date(Date.now() + d * A.MS_DIA)).fecha;
    const dia = A.diaSemana(ymd);
    if (dia >= 1 && dia <= 5) return ymd;
  }
  throw new Error('No se encontró día hábil');
}

const iso = (ymd, hhmm) => `${ymd}T${hhmm}:00-05:00`;

module.exports = { instalarAgendaFalsa, diaHabil, iso };
