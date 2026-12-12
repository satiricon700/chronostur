'use strict';

const jwt = require('jsonwebtoken');
const PostgreSQLConnectionManager = require('../config/PostgreSQLConnectionManager');
const AppError = require('../utils/AppError');

const db = PostgreSQLConnectionManager.getInstance();

/**
 * Verifica el token JWT (Authorization: Bearer <token>) y confirma que el
 * usuario siga activo. Deja req.usuario = { id, rol, nombre }.
 */
module.exports = async function authenticate(req, res, next) {
  try {
    const cabecera = req.headers.authorization || '';
    const [esquema, token] = cabecera.split(' ');
    if (esquema !== 'Bearer' || !token) {
      throw new AppError('Token de autenticación requerido.', 401);
    }

    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      const mensaje = err.name === 'TokenExpiredError'
        ? 'La sesión ha expirado. Inicie sesión nuevamente.'
        : 'Token inválido.';
      throw new AppError(mensaje, 401);
    }

    const { rows } = await db.query(
      'SELECT id_usuario, nombre, rol, activo FROM usuarios WHERE id_usuario = $1',
      [payload.sub]
    );
    const usuario = rows[0];
    if (!usuario || !usuario.activo) {
      throw new AppError('Usuario no autorizado.', 401);
    }

    // Se toma el rol vigente de la BD, no el del token (por si fue modificado).
    req.usuario = { id: usuario.id_usuario, rol: usuario.rol, nombre: usuario.nombre };
    next();
  } catch (error) {
    next(error);
  }
};
