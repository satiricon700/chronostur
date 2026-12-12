'use strict';

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { entero, textoOpcional } = require('../utils/parametros');
const A = require('../utils/agenda');
const notificaciones = require('./notificacionService');

const ESTADOS = ['pendiente', 'confirmada', 'atendida', 'cancelada'];
const ACTIVOS = ['pendiente', 'confirmada'];
const MAX_SEMANAS = 12;

// Transiciones que puede aplicar un profesional (sobre sus citas) o el administrador
const TRANSICIONES = {
  pendiente: ['confirmada', 'cancelada'],
  confirmada: ['atendida', 'cancelada'],
  atendida: [],
  cancelada: [],
};

const horasMinAntelacion = () => parseInt(process.env.HORAS_MIN_ANTELACION, 10) || 24;

const SELECT_CITA = `
  SELECT c.id_cita, c.id_cliente, uc.nombre AS cliente_nombre,
         c.id_profesional, up.nombre AS profesional_nombre,
         c.id_servicio, s.nombre AS servicio_nombre, s.duracion_minutos, s.tarifa,
         c.fecha_inicio, c.fecha_fin, c.estado, c.observaciones, c.creado_en, c.actualizado_en
    FROM citas c
    JOIN usuarios uc ON uc.id_usuario = c.id_cliente
    JOIN usuarios up ON up.id_usuario = c.id_profesional
    JOIN servicios s ON s.id_servicio = c.id_servicio`;

async function detalle(cliente, idCita) {
  const { rows } = await cliente.query(`${SELECT_CITA} WHERE c.id_cita = $1`, [idCita]);
  return rows[0];
}

/** Traduce el error de la restricción de exclusión de PostgreSQL (23P01) a 409. */
function traducirError(e) {
  if (e.code === '23P01') {
    return new AppError('El profesional ya tiene una cita en ese horario.', 409);
  }
  return e;
}

/**
 * Bloquea al profesional (serializa reservas concurrentes), valida que la franja
 * caiga dentro de su horario de atención y que no se solape con citas activas.
 */
async function verificarYBloquear(client, idProfesional, inicio, fin, excluirCita = null) {
  const { rows: prof } = await client.query(
    "SELECT id_usuario FROM usuarios WHERE id_usuario = $1 AND rol = 'profesional' AND activo FOR UPDATE",
    [idProfesional]
  );
  if (!prof[0]) throw new AppError('Profesional no encontrado o inactivo.', 404);

  const pi = A.parteLocal(inicio);
  const pf = A.parteLocal(fin);
  const etiqueta = A.formatoLocal(inicio);

  if (pi.fecha !== pf.fecha) {
    throw new AppError('La cita no puede cruzar de un día a otro.', 400);
  }
  const { rows: bloques } = await client.query(
    'SELECT hora_inicio, hora_fin FROM horarios WHERE id_profesional = $1 AND dia_semana = $2 AND activo',
    [idProfesional, pi.dia]
  );
  const dentro = bloques.some(
    (b) => A.hhmmAMinutos(b.hora_inicio) <= pi.minutos && pf.minutos <= A.hhmmAMinutos(b.hora_fin)
  );
  if (!dentro) {
    throw new AppError(`La franja del ${etiqueta} está fuera del horario de atención del profesional.`, 409);
  }

  const { rows: choques } = await client.query(
    `SELECT 1 FROM citas
      WHERE id_profesional = $1
        AND estado IN ('pendiente', 'confirmada')
        AND fecha_inicio < $3 AND fecha_fin > $2
        AND ($4::int IS NULL OR id_cita <> $4)
      LIMIT 1`,
    [idProfesional, inicio, fin, excluirCita]
  );
  if (choques[0]) {
    throw new AppError(`El profesional ya tiene una cita que se solapa con el ${etiqueta}.`, 409);
  }
}

/** Obtiene y bloquea la cita, validando que el actor tenga permiso sobre ella. */
async function cargarConPermiso(client, idCita, actor) {
  const { rows } = await client.query('SELECT * FROM citas WHERE id_cita = $1 FOR UPDATE', [idCita]);
  const cita = rows[0];
  if (!cita) throw new AppError('Cita no encontrada.', 404);
  const propietario =
    (actor.rol === 'cliente' && cita.id_cliente === actor.id) ||
    (actor.rol === 'profesional' && cita.id_profesional === actor.id) ||
    actor.rol === 'administrador';
  if (!propietario) throw new AppError('No tiene permisos sobre esta cita.', 403);
  return cita;
}

function exigirModificable(cita, actor) {
  if (!ACTIVOS.includes(cita.estado)) {
    throw new AppError(`La cita está '${cita.estado}' y ya no puede modificarse.`, 409);
  }
  if (actor.rol === 'cliente') {
    const horas = (new Date(cita.fecha_inicio).getTime() - Date.now()) / 3600000;
    if (horas < horasMinAntelacion()) {
      throw new AppError(
        `Solo puede reprogramar o cancelar con al menos ${horasMinAntelacion()} horas de antelación.`, 409
      );
    }
  }
}

/** Notifica a las otras partes de la cita (no a quien ejecuta la acción). */
async function notificarPartes(client, d, actor, tipo, texto) {
  const destinos = [d.id_cliente, d.id_profesional].filter((id) => id !== actor.id);
  for (const idUsuario of destinos) {
    await notificaciones.registrar(client, { idUsuario, idCita: d.id_cita, tipo, mensaje: texto });
  }
}

/* ----------------------------- DISPONIBILIDAD ----------------------------- */

async function disponibilidad(query = {}) {
  const idProfesional = entero(query.id_profesional, 'id_profesional');
  const idServicio = entero(query.id_servicio, 'id_servicio');
  const ymd = A.validarYMD(query.fecha, 'fecha');

  const { rows: sv } = await db.query(
    'SELECT duracion_minutos FROM servicios WHERE id_servicio = $1 AND activo', [idServicio]
  );
  if (!sv[0]) throw new AppError('Servicio no encontrado o inactivo.', 404);

  const { rows: bl } = await db.query(
    'SELECT hora_inicio, hora_fin FROM horarios WHERE id_profesional = $1 AND dia_semana = $2 AND activo ORDER BY hora_inicio',
    [idProfesional, A.diaSemana(ymd)]
  );
  const desde = A.desdeLocal(ymd, 0);
  const hasta = new Date(desde.getTime() + A.MS_DIA);
  const { rows: oc } = await db.query(
    `SELECT fecha_inicio, fecha_fin FROM citas
      WHERE id_profesional = $1 AND estado IN ('pendiente', 'confirmada')
        AND fecha_inicio < $3 AND fecha_fin > $2`,
    [idProfesional, desde, hasta]
  );

  const slots = A.generarSlots({
    ymd,
    bloques: bl.map((b) => ({ ini: A.hhmmAMinutos(b.hora_inicio), fin: A.hhmmAMinutos(b.hora_fin) })),
    duracion: sv[0].duracion_minutos,
    paso: parseInt(process.env.SLOT_MINUTOS, 10) || 30,
    ocupadas: oc.map((o) => ({ inicio: new Date(o.fecha_inicio), fin: new Date(o.fecha_fin) })),
  });
  return { fecha: ymd, id_profesional: idProfesional, id_servicio: idServicio,
           duracion_minutos: sv[0].duracion_minutos, disponibles: slots };
}

/* --------------------------------- RESERVAR -------------------------------- */

async function reservar(actor, body = {}) {
  const idProfesional = entero(body.id_profesional, 'id_profesional');
  const idServicio = entero(body.id_servicio, 'id_servicio');
  const inicio = A.parseFechaHora(body.fecha_inicio, 'fecha_inicio');
  const observaciones = textoOpcional(body.observaciones, 500, 'observaciones');

  let semanas = 1; // citas recurrentes semanales
  if (body.repetir_semanas !== undefined && body.repetir_semanas !== null && body.repetir_semanas !== '') {
    semanas = entero(body.repetir_semanas, 'repetir_semanas');
    if (semanas > MAX_SEMANAS) throw new AppError(`'repetir_semanas' no puede superar ${MAX_SEMANAS}.`, 400);
  }

  try {
    return await db.transaction(async (client) => {
      let idCliente = actor.id;
      if (actor.rol !== 'cliente') {
        idCliente = entero(body.id_cliente, 'id_cliente');
        const { rows } = await client.query(
          "SELECT 1 FROM usuarios WHERE id_usuario = $1 AND rol = 'cliente' AND activo", [idCliente]
        );
        if (!rows[0]) throw new AppError('Cliente no encontrado.', 404);
      }
      if (actor.rol === 'profesional' && idProfesional !== actor.id) {
        throw new AppError('Un profesional solo puede agendar en su propia agenda.', 403);
      }

      const { rows: sv } = await client.query(
        'SELECT nombre, duracion_minutos FROM servicios WHERE id_servicio = $1 AND activo', [idServicio]
      );
      if (!sv[0]) throw new AppError('Servicio no encontrado o inactivo.', 404);

      const creadas = [];
      for (let i = 0; i < semanas; i++) {
        const ini = new Date(inicio.getTime() + i * 7 * A.MS_DIA);
        const fin = new Date(ini.getTime() + sv[0].duracion_minutos * A.MS_MIN);
        if (ini <= new Date()) throw new AppError('La fecha de la cita debe ser futura.', 400);

        await verificarYBloquear(client, idProfesional, ini, fin);
        const { rows } = await client.query(
          `INSERT INTO citas (id_cliente, id_profesional, id_servicio, fecha_inicio, fecha_fin, observaciones)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_cita`,
          [idCliente, idProfesional, idServicio, ini, fin, observaciones]
        );
        const d = await detalle(client, rows[0].id_cita);
        const cuando = A.formatoLocal(ini);
        await notificaciones.registrar(client, {
          idUsuario: d.id_cliente, idCita: d.id_cita, tipo: 'confirmacion',
          mensaje: `Su cita de ${d.servicio_nombre} con ${d.profesional_nombre} fue registrada para el ${cuando} (pendiente de confirmación).`,
        });
        await notificaciones.registrar(client, {
          idUsuario: d.id_profesional, idCita: d.id_cita, tipo: 'confirmacion',
          mensaje: `Nueva cita de ${d.cliente_nombre} (${d.servicio_nombre}) el ${cuando}.`,
        });
        creadas.push(d);
      }
      return creadas;
    });
  } catch (e) {
    throw traducirError(e);
  }
}

/* ------------------------------- REPROGRAMAR ------------------------------- */

async function reprogramar(actor, idCita, body = {}) {
  idCita = entero(idCita, 'id');
  const inicio = A.parseFechaHora(body.fecha_inicio, 'fecha_inicio');
  if (inicio <= new Date()) throw new AppError('La nueva fecha debe ser futura.', 400);

  try {
    return await db.transaction(async (client) => {
      const cita = await cargarConPermiso(client, idCita, actor);
      exigirModificable(cita, actor);

      const dur = (new Date(cita.fecha_fin) - new Date(cita.fecha_inicio));
      const fin = new Date(inicio.getTime() + dur);
      await verificarYBloquear(client, cita.id_profesional, inicio, fin, cita.id_cita);

      await client.query(
        `UPDATE citas SET fecha_inicio = $2, fecha_fin = $3, estado = 'pendiente', actualizado_en = NOW()
          WHERE id_cita = $1`,
        [cita.id_cita, inicio, fin]
      );
      const d = await detalle(client, cita.id_cita);
      await notificarPartes(client, d, actor, 'reprogramacion',
        `La cita de ${d.servicio_nombre} (${d.cliente_nombre} / ${d.profesional_nombre}) fue reprogramada para el ${A.formatoLocal(inicio)}.`);
      return d;
    });
  } catch (e) {
    throw traducirError(e);
  }
}

/* -------------------------------- CANCELAR --------------------------------- */

async function cancelar(actor, idCita) {
  idCita = entero(idCita, 'id');
  return db.transaction(async (client) => {
    const cita = await cargarConPermiso(client, idCita, actor);
    exigirModificable(cita, actor);

    await client.query(
      "UPDATE citas SET estado = 'cancelada', actualizado_en = NOW() WHERE id_cita = $1", [cita.id_cita]
    );
    const d = await detalle(client, cita.id_cita);
    await notificarPartes(client, d, actor, 'cancelacion',
      `La cita de ${d.servicio_nombre} (${d.cliente_nombre} / ${d.profesional_nombre}) del ${A.formatoLocal(d.fecha_inicio)} fue cancelada.`);
    return d;
  });
}

/* ----------------------------- CAMBIO DE ESTADO ----------------------------- */

async function cambiarEstado(actor, idCita, nuevoEstado) {
  idCita = entero(idCita, 'id');
  if (!ESTADOS.includes(nuevoEstado)) {
    throw new AppError(`Estado inválido. Valores permitidos: ${ESTADOS.join(', ')}.`, 400);
  }
  return db.transaction(async (client) => {
    const cita = await cargarConPermiso(client, idCita, actor);
    if (!TRANSICIONES[cita.estado].includes(nuevoEstado)) {
      throw new AppError(`No se puede pasar una cita de '${cita.estado}' a '${nuevoEstado}'.`, 409);
    }
    await client.query(
      'UPDATE citas SET estado = $2, actualizado_en = NOW() WHERE id_cita = $1', [cita.id_cita, nuevoEstado]
    );
    const d = await detalle(client, cita.id_cita);
    const tipo = nuevoEstado === 'cancelada' ? 'cancelacion' : 'cambio_estado';
    await notificaciones.registrar(client, {
      idUsuario: d.id_cliente, idCita: d.id_cita, tipo,
      mensaje: `Su cita de ${d.servicio_nombre} del ${A.formatoLocal(d.fecha_inicio)} ahora está '${nuevoEstado}'.`,
    });
    return d;
  });
}

/* --------------------------------- CONSULTA -------------------------------- */

async function listar(actor, q = {}) {
  const cond = [];
  const params = [];
  const add = (sql, valor) => { params.push(valor); cond.push(sql.replace('?', `$${params.length}`)); };

  if (actor.rol === 'cliente') add('c.id_cliente = ?', actor.id);
  if (actor.rol === 'profesional') add('c.id_profesional = ?', actor.id);
  if (actor.rol === 'administrador' && q.id_cliente) add('c.id_cliente = ?', entero(q.id_cliente, 'id_cliente'));
  if (actor.rol !== 'profesional' && q.id_profesional) add('c.id_profesional = ?', entero(q.id_profesional, 'id_profesional'));

  if (q.estado) {
    if (!ESTADOS.includes(q.estado)) throw new AppError('Estado de filtro inválido.', 400);
    add('c.estado = ?', q.estado);
  }
  if (q.desde) add('c.fecha_inicio >= ?', A.desdeLocal(A.validarYMD(q.desde, 'desde'), 0));
  if (q.hasta) {
    const h = A.desdeLocal(A.validarYMD(q.hasta, 'hasta'), 0);
    add('c.fecha_inicio < ?', new Date(h.getTime() + A.MS_DIA));
  }

  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const limite = Math.min(Math.max(parseInt(q.limite, 10) || 50, 1), 100);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  const orden = q.orden === 'desc' ? 'DESC' : 'ASC';

  const { rows: total } = await db.query(`SELECT COUNT(*)::int AS total FROM citas c ${where}`, params);
  const { rows } = await db.query(
    `${SELECT_CITA} ${where} ORDER BY c.fecha_inicio ${orden} LIMIT ${limite} OFFSET ${offset}`, params
  );
  return { total: total[0].total, limite, offset, citas: rows };
}

async function obtener(actor, idCita) {
  idCita = entero(idCita, 'id');
  const d = await detalle(db, idCita);
  if (!d) throw new AppError('Cita no encontrada.', 404);
  const permitido =
    actor.rol === 'administrador' ||
    (actor.rol === 'cliente' && d.id_cliente === actor.id) ||
    (actor.rol === 'profesional' && d.id_profesional === actor.id);
  if (!permitido) throw new AppError('No tiene permisos sobre esta cita.', 403);
  return d;
}

module.exports = { disponibilidad, reservar, reprogramar, cancelar, cambiarEstado, listar, obtener };
