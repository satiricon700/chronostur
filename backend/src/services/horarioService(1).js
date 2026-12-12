'use strict';

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { entero } = require('../utils/parametros');
const { hhmmAMinutos, minutosAHHMM } = require('../utils/agenda');

const REGEX_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

function formatear(r) {
  return {
    id_horario: r.id_horario,
    id_profesional: r.id_profesional,
    dia_semana: r.dia_semana,
    hora_inicio: minutosAHHMM(hhmmAMinutos(r.hora_inicio)),
    hora_fin: minutosAHHMM(hhmmAMinutos(r.hora_fin)),
    activo: r.activo,
  };
}

async function listar(idProfesional) {
  const { rows } = await db.query(
    `SELECT id_horario, id_profesional, dia_semana, hora_inicio, hora_fin, activo
       FROM horarios WHERE id_profesional = $1 ORDER BY dia_semana, hora_inicio`,
    [entero(idProfesional, 'id_profesional')]
  );
  return rows.map(formatear);
}

/** Un profesional gestiona su propio horario; el administrador el de cualquiera. */
function resolverProfesional(actor, body) {
  if (actor.rol === 'profesional') return actor.id;
  return entero(body.id_profesional, 'id_profesional');
}

async function crear(actor, body = {}) {
  const idProfesional = resolverProfesional(actor, body);
  const dia = Number(body.dia_semana);
  if (!Number.isInteger(dia) || dia < 0 || dia > 6) {
    throw new AppError("'dia_semana' debe ser un entero de 0 (domingo) a 6 (sábado).", 400);
  }
  if (!REGEX_HORA.test(body.hora_inicio || '') || !REGEX_HORA.test(body.hora_fin || '')) {
    throw new AppError("'hora_inicio' y 'hora_fin' deben tener formato HH:MM.", 400);
  }
  const ini = hhmmAMinutos(body.hora_inicio);
  const fin = hhmmAMinutos(body.hora_fin);
  if (fin <= ini) throw new AppError('La hora de fin debe ser posterior a la de inicio.', 400);

  return db.transaction(async (client) => {
    const { rows: prof } = await client.query(
      "SELECT id_usuario FROM usuarios WHERE id_usuario = $1 AND rol = 'profesional' AND activo FOR UPDATE",
      [idProfesional]
    );
    if (!prof[0]) throw new AppError('Profesional no encontrado.', 404);

    const { rows: existentes } = await client.query(
      'SELECT hora_inicio, hora_fin FROM horarios WHERE id_profesional = $1 AND dia_semana = $2 AND activo',
      [idProfesional, dia]
    );
    const choca = existentes.some((e) => ini < hhmmAMinutos(e.hora_fin) && fin > hhmmAMinutos(e.hora_inicio));
    if (choca) throw new AppError('El bloque se solapa con otro horario existente ese día.', 409);

    const { rows } = await client.query(
      `INSERT INTO horarios (id_profesional, dia_semana, hora_inicio, hora_fin)
       VALUES ($1, $2, $3, $4)
       RETURNING id_horario, id_profesional, dia_semana, hora_inicio, hora_fin, activo`,
      [idProfesional, dia, body.hora_inicio, body.hora_fin]
    );
    return formatear(rows[0]);
  });
}

async function eliminar(actor, idHorario) {
  idHorario = entero(idHorario, 'id');
  const { rows } = await db.query('SELECT id_profesional FROM horarios WHERE id_horario = $1', [idHorario]);
  if (!rows[0]) throw new AppError('Horario no encontrado.', 404);
  if (actor.rol === 'profesional' && rows[0].id_profesional !== actor.id) {
    throw new AppError('No puede modificar el horario de otro profesional.', 403);
  }
  await db.query('DELETE FROM horarios WHERE id_horario = $1', [idHorario]);
}

module.exports = { listar, crear, eliminar };
