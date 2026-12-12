'use strict';

/** Error operacional con código HTTP; lo interpreta el manejador central. */
class AppError extends Error {
  constructor(mensaje, statusCode = 500, detalles = null) {
    super(mensaje);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.detalles = detalles;
    this.esOperacional = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
