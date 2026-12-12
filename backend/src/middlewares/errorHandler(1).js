'use strict';

/** 404 para rutas inexistentes. */
function notFound(req, res) {
  res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.originalUrl}` });
}

/** Manejador central de errores. No filtra detalles internos al cliente. */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'El cuerpo de la petición no es un JSON válido.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'El cuerpo de la petición es demasiado grande.' });
  }

  if (err.esOperacional) {
    const cuerpo = { error: err.message };
    if (err.detalles) cuerpo.detalles = err.detalles;
    return res.status(err.statusCode).json(cuerpo);
  }

  console.error('[Error no controlado]', err);
  const cuerpo = { error: 'Error interno del servidor.' };
  if (process.env.NODE_ENV !== 'production') cuerpo.debug = err.message;
  res.status(500).json(cuerpo);
}

module.exports = { notFound, errorHandler };
