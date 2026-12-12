'use strict';

/** Envuelve un controlador async para delegar los errores al manejador central. */
module.exports = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
