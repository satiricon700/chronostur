'use strict';

const wrap = require('../utils/asyncHandler');
const passwords = require('../services/passwordService');

const sinCache = (res) => res.set('Cache-Control', 'no-store');

// PATCH /api/usuarios/me/password (autenticado)
exports.cambiar = wrap(async (req, res) => {
  sinCache(res);
  const { token } = await passwords.cambiarPassword(req.usuario, req.body);
  res.json({ mensaje: 'Contraseña actualizada. Las demás sesiones fueron cerradas.', token });
});

// POST /api/auth/forgot-password (público)
exports.olvido = wrap(async (req, res) => {
  sinCache(res);
  res.json(await passwords.solicitarRecuperacion(req.body));
});

// POST /api/auth/reset-password (público)
exports.restablecer = wrap(async (req, res) => {
  sinCache(res);
  res.json(await passwords.restablecerPassword(req.body));
});
