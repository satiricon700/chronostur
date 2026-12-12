'use strict';

const wrap = require('../utils/asyncHandler');
const perfil = require('../services/perfilService');

// Respuestas con datos personales: nunca deben guardarse en cachés compartidas ni del navegador
const sinCache = (res) => res.set('Cache-Control', 'no-store');

exports.obtener = wrap(async (req, res) => {
  sinCache(res);
  res.json({ usuario: await perfil.obtener(req.usuario) });
});

exports.actualizar = wrap(async (req, res) => {
  sinCache(res);
  res.json({ mensaje: 'Perfil actualizado.', usuario: await perfil.actualizar(req.usuario, req.body) });
});
