'use strict';

const bcrypt = require('bcrypt');
const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { validarRegistro, limpiar } = require('../utils/validators');
const { entero, textoOpcional, booleano } = require('../utils/parametros');

const ROLES = ['cliente', 'profesional', 'administrador'];
const COLUMNAS = 'id_usuario, nombre, correo, telefono, rol, especialidad, activo, creado_en';

/** Profesionales activos (lo usa cualquier usuario autenticado para elegir con quién agendar). */
async function listarProfesionales() {
  const { rows } = await db.query(
    "SELECT id_usuario, nombre, especialidad FROM usuarios WHERE rol = 'profesional' AND activo ORDER BY nombre"
  );
  return rows;
}

async function listar({ rol, activo, q } = {}) {
  const cond = [];
  const params = [];
  if (rol) {
    if (!ROLES.includes(rol)) throw new AppError('Rol de filtro inválido.', 400);
    params.push(rol); cond.push(`rol = $${params.length}`);
  }
  if (activo !== undefined) {
    params.push(booleano(activo, 'activo')); cond.push(`activo = $${params.length}`);
  }
  if (q) {
    params.push(`%${limpiar(String(q)).replace(/[%_]/g, '')}%`);
    cond.push(`(nombre ILIKE $${params.length} OR correo ILIKE $${params.length})`);
  }
  const { rows } = await db.query(
    `SELECT ${COLUMNAS} FROM usuarios ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY nombre LIMIT 200`,
    params
  );
  return rows;
}

/** El administrador crea usuarios con cualquier rol (así se dan de alta los profesionales). */
async function crear(body = {}) {
  const datos = validarRegistro(body);
  if (!ROLES.includes(body.rol)) throw new AppError(`'rol' debe ser uno de: ${ROLES.join(', ')}.`, 400);
  const especialidad = textoOpcional(body.especialidad, 100, 'especialidad');
  const hash = await bcrypt.hash(datos.password, parseInt(process.env.BCRYPT_ROUNDS, 10) || 10);
  try {
    const { rows } = await db.query(
      `INSERT INTO usuarios (nombre, correo, telefono, password_hash, rol, especialidad)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNAS}`,
      [datos.nombre, datos.correo, datos.telefono || null, hash, body.rol, especialidad]
    );
    return rows[0];
  } catch (e) {
    if (e.code === '23505') throw new AppError('Ya existe una cuenta con ese correo electrónico.', 409);
    throw e;
  }
}

async function actualizar(actor, id, body = {}) {
  id = entero(id, 'id');
  const sets = [];
  const params = [id];
  const push = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };

  if (body.rol !== undefined) {
    if (!ROLES.includes(body.rol)) throw new AppError(`'rol' debe ser uno de: ${ROLES.join(', ')}.`, 400);
    push('rol', body.rol);
  }
  if (body.activo !== undefined) push('activo', booleano(body.activo, 'activo'));
  if (body.especialidad !== undefined) push('especialidad', textoOpcional(body.especialidad, 100, 'especialidad'));
  if (!sets.length) throw new AppError('No se enviaron campos para actualizar.', 400);

  if (id === actor.id && (body.rol !== undefined && body.rol !== 'administrador' || body.activo === false || body.activo === 'false')) {
    throw new AppError('No puede quitarse su propio rol de administrador ni desactivar su cuenta.', 409);
  }

  const { rows } = await db.query(
    `UPDATE usuarios SET ${sets.join(', ')} WHERE id_usuario = $1 RETURNING ${COLUMNAS}`, params
  );
  if (!rows[0]) throw new AppError('Usuario no encontrado.', 404);
  return rows[0];
}

module.exports = { listarProfesionales, listar, crear, actualizar };
