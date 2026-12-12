'use strict';

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { limpiar } = require('../utils/validators');
const { entero, textoOpcional, booleano } = require('../utils/parametros');

const COLUMNAS = 'id_servicio, nombre, descripcion, duracion_minutos, tarifa, activo';

function validar(body, parcial = false) {
  const d = {};
  const errores = [];
  if (!parcial || body.nombre !== undefined) {
    d.nombre = limpiar(body.nombre);
    if (d.nombre.length < 3 || d.nombre.length > 120) {
      errores.push({ campo: 'nombre', mensaje: 'El nombre debe tener entre 3 y 120 caracteres.' });
    }
  }
  if (!parcial || body.descripcion !== undefined) {
    d.descripcion = textoOpcional(body.descripcion, 500, 'descripcion');
  }
  if (!parcial || body.duracion_minutos !== undefined) {
    const n = Number(body.duracion_minutos);
    if (!Number.isInteger(n) || n < 5 || n > 480) {
      errores.push({ campo: 'duracion_minutos', mensaje: 'La duración debe ser un entero entre 5 y 480.' });
    }
    d.duracion_minutos = n;
  }
  if (!parcial || body.tarifa !== undefined) {
    const t = Number(body.tarifa);
    if (!Number.isFinite(t) || t < 0 || t > 100000000) {
      errores.push({ campo: 'tarifa', mensaje: 'La tarifa debe ser un número mayor o igual a 0.' });
    }
    d.tarifa = t;
  }
  if (body.activo !== undefined) d.activo = booleano(body.activo, 'activo');
  if (errores.length) throw new AppError('Datos del servicio inválidos.', 400, errores);
  return d;
}

async function listar({ todos = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${COLUMNAS} FROM servicios ${todos ? '' : 'WHERE activo = TRUE'} ORDER BY nombre`
  );
  return rows;
}

async function obtener(id) {
  const { rows } = await db.query(`SELECT ${COLUMNAS} FROM servicios WHERE id_servicio = $1`, [entero(id, 'id')]);
  if (!rows[0]) throw new AppError('Servicio no encontrado.', 404);
  return rows[0];
}

async function crear(body) {
  const d = validar(body);
  try {
    const { rows } = await db.query(
      `INSERT INTO servicios (nombre, descripcion, duracion_minutos, tarifa)
       VALUES ($1, $2, $3, $4) RETURNING ${COLUMNAS}`,
      [d.nombre, d.descripcion, d.duracion_minutos, d.tarifa]
    );
    return rows[0];
  } catch (e) {
    if (e.code === '23505') throw new AppError('Ya existe un servicio con ese nombre.', 409);
    throw e;
  }
}

async function actualizar(id, body) {
  id = entero(id, 'id');
  const d = validar(body, true);
  const campos = Object.keys(d);
  if (!campos.length) throw new AppError('No se enviaron campos para actualizar.', 400);
  const sets = campos.map((c, i) => `${c} = $${i + 2}`).join(', ');
  try {
    const { rows } = await db.query(
      `UPDATE servicios SET ${sets} WHERE id_servicio = $1 RETURNING ${COLUMNAS}`,
      [id, ...campos.map((c) => d[c])]
    );
    if (!rows[0]) throw new AppError('Servicio no encontrado.', 404);
    return rows[0];
  } catch (e) {
    if (e.code === '23505') throw new AppError('Ya existe un servicio con ese nombre.', 409);
    throw e;
  }
}

/** Baja lógica: conserva el historial de citas. */
async function desactivar(id) {
  const { rowCount } = await db.query(
    'UPDATE servicios SET activo = FALSE WHERE id_servicio = $1', [entero(id, 'id')]
  );
  if (!rowCount) throw new AppError('Servicio no encontrado.', 404);
}

module.exports = { listar, obtener, crear, actualizar, desactivar };
