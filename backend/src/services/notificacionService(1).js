'use strict';

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { formatoLocal } = require('../utils/agenda');

/**
 * Registra una notificación. Se guarda con enviada=FALSE: aquí se conectará el
 * proveedor de correo/mensajería (Nodemailer / Mailgun / WhatsApp) en el despliegue.
 * Acepta un cliente de transacción para ser atómica con la operación de la cita.
 */
async function registrar(cliente, { idUsuario, idCita = null, tipo, mensaje, canal = 'correo' }) {
  await cliente.query(
    `INSERT INTO notificaciones (id_usuario, id_cita, tipo, mensaje, canal)
     VALUES ($1, $2, $3, $4, $5)`,
    [idUsuario, idCita, tipo, mensaje, canal]
  );
}

async function listar(idUsuario, { soloNoLeidas = false, limite = 50 } = {}) {
  const { rows } = await db.query(
    `SELECT id_notificacion, id_cita, tipo, mensaje, canal, enviada, leida, creado_en
       FROM notificaciones
      WHERE id_usuario = $1 ${soloNoLeidas ? 'AND leida = FALSE' : ''}
      ORDER BY creado_en DESC
      LIMIT $2`,
    [idUsuario, Math.min(Math.max(limite, 1), 100)]
  );
  const { rows: cuenta } = await db.query(
    'SELECT COUNT(*)::int AS no_leidas FROM notificaciones WHERE id_usuario = $1 AND leida = FALSE',
    [idUsuario]
  );
  return { no_leidas: cuenta[0].no_leidas, notificaciones: rows };
}

async function marcarLeida(idNotificacion, idUsuario) {
  const { rowCount } = await db.query(
    'UPDATE notificaciones SET leida = TRUE WHERE id_notificacion = $1 AND id_usuario = $2',
    [idNotificacion, idUsuario]
  );
  if (!rowCount) throw new AppError('Notificación no encontrada.', 404);
}

async function marcarTodasLeidas(idUsuario) {
  const { rowCount } = await db.query(
    'UPDATE notificaciones SET leida = TRUE WHERE id_usuario = $1 AND leida = FALSE',
    [idUsuario]
  );
  return rowCount;
}

/**
 * Genera recordatorios para citas activas que inician en las próximas 24 horas
 * y aún no tienen recordatorio. Idempotente. Lo ejecuta un temporizador y el administrador.
 */
async function generarRecordatorios() {
  return db.transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT c.id_cita, c.id_cliente, c.fecha_inicio, s.nombre AS servicio, up.nombre AS profesional
         FROM citas c
         JOIN servicios s ON s.id_servicio = c.id_servicio
         JOIN usuarios up ON up.id_usuario = c.id_profesional
        WHERE c.estado IN ('pendiente', 'confirmada')
          AND c.fecha_inicio > NOW()
          AND c.fecha_inicio <= NOW() + INTERVAL '24 hours'
          AND NOT EXISTS (
            SELECT 1 FROM notificaciones n
             WHERE n.id_cita = c.id_cita AND n.tipo = 'recordatorio'
          )
        FOR UPDATE OF c SKIP LOCKED`
    );
    for (const c of rows) {
      await registrar(client, {
        idUsuario: c.id_cliente,
        idCita: c.id_cita,
        tipo: 'recordatorio',
        mensaje: `Recordatorio: tiene una cita de ${c.servicio} con ${c.profesional} el ${formatoLocal(c.fecha_inicio)}.`,
      });
    }
    return rows.length;
  });
}

module.exports = { registrar, listar, marcarLeida, marcarTodasLeidas, generarRecordatorios };
