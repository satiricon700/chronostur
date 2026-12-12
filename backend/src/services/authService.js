'use strict';

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const PostgreSQLConnectionManager = require('../config/PostgreSQLConnectionManager');
const AppError = require('../utils/AppError');

const db = PostgreSQLConnectionManager.getInstance();
const RONDAS = parseInt(process.env.BCRYPT_ROUNDS, 10) || 10;

// Hash falso para igualar tiempos de respuesta cuando el correo no existe
// (evita enumeración de usuarios por diferencia de tiempos).
const HASH_FALSO = bcrypt.hashSync('chronostur-hash-falso', RONDAS);

function firmarToken(usuario) {
  return jwt.sign(
    { sub: usuario.id_usuario, rol: usuario.rol, nombre: usuario.nombre },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '2h' }
  );
}

function usuarioPublico(u) {
  return {
    id_usuario: u.id_usuario,
    nombre: u.nombre,
    correo: u.correo,
    telefono: u.telefono,
    rol: u.rol,
    especialidad: u.especialidad || null,
  };
}

/** Registra un CLIENTE. El rol nunca se toma del body (evita escalada de privilegios). */
async function registrar({ nombre, correo, telefono, password }) {
  const passwordHash = await bcrypt.hash(password, RONDAS);
  try {
    const { rows } = await db.query(
      `INSERT INTO usuarios (nombre, correo, telefono, password_hash, rol)
       VALUES ($1, $2, $3, $4, 'cliente')
       RETURNING id_usuario, nombre, correo, telefono, rol, especialidad`,
      [nombre, correo, telefono || null, passwordHash]
    );
    const usuario = rows[0];
    return { usuario: usuarioPublico(usuario), token: firmarToken(usuario) };
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError('Ya existe una cuenta con ese correo electrónico.', 409);
    }
    throw error;
  }
}

async function iniciarSesion({ correo, password }) {
  const { rows } = await db.query(
    `SELECT id_usuario, nombre, correo, telefono, password_hash, rol, especialidad, activo
       FROM usuarios WHERE correo = $1`,
    [correo]
  );
  const usuario = rows[0];
  const coincide = await bcrypt.compare(password, usuario ? usuario.password_hash : HASH_FALSO);

  if (!usuario || !coincide) {
    throw new AppError('Credenciales incorrectas.', 401);
  }
  if (!usuario.activo) {
    throw new AppError('La cuenta está desactivada. Contacte al administrador.', 403);
  }
  return { usuario: usuarioPublico(usuario), token: firmarToken(usuario) };
}

async function obtenerPerfil(idUsuario) {
  const { rows } = await db.query(
    `SELECT id_usuario, nombre, correo, telefono, rol, especialidad
       FROM usuarios WHERE id_usuario = $1 AND activo = TRUE`,
    [idUsuario]
  );
  if (!rows[0]) throw new AppError('Usuario no encontrado.', 404);
  return rows[0];
}

module.exports = { registrar, iniciarSesion, obtenerPerfil };
