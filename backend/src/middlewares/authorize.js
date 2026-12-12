'use strict';

const AppError = require('../utils/AppError');

/**
 * Restringe un endpoint a ciertos roles.
 * Uso: router.post('/', authenticate, authorize('administrador'), handler)
 */
module.exports = function authorize(...rolesPermitidos) {
  return (req, res, next) => {
    if (!req.usuario) return next(new AppError('No autenticado.', 401));
    if (!rolesPermitidos.includes(req.usuario.rol)) {
      return next(new AppError('No tiene permisos para realizar esta acción.', 403));
    }
    next();
  };
};
