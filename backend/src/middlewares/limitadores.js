'use strict';

/**
 * Limitadores de peticiones para los flujos de contraseña (fuerza bruta y abuso de correo).
 * Valores ajustables por entorno; en producción déjelos por defecto.
 */

const rateLimit = require('express-rate-limit');

const base = { standardHeaders: true, legacyHeaders: false };
const entero = (valor, defecto) => parseInt(valor, 10) || defecto;

// Cambio de contraseña (usuario autenticado): por USUARIO, no por IP. Solo cuentan los intentos con
// contraseña actual incorrecta (403): equivocarse en la política de la nueva clave no consume intentos.
const cambioPassword = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  max: entero(process.env.PASSWORD_MAX_FALLOS, 5),
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 403,
  keyGenerator: (req) => `usuario:${req.usuario ? req.usuario.id : 'anonimo'}`,
  message: { error: 'Demasiados intentos fallidos. Intente de nuevo en 15 minutos.' },
});

// "Olvidé mi contraseña": por IP. Además el servicio limita a 3 solicitudes/hora por cuenta.
const olvido = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  max: entero(process.env.OLVIDO_MAX_POR_HORA, 5),
  message: { error: 'Demasiadas solicitudes. Intente de nuevo más tarde.' },
});

// Restablecimiento con token: por IP
const reset = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  max: entero(process.env.RESET_MAX_INTENTOS, 10),
  message: { error: 'Demasiados intentos. Intente de nuevo en 15 minutos.' },
});

module.exports = { cambioPassword, olvido, reset };
