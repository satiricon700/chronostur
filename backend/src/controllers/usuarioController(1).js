'use strict';

const wrap = require('../utils/asyncHandler');
const usuarios = require('../services/usuarioService');

exports.profesionales = wrap(async (req, res) => {
  res.json({ profesionales: await usuarios.listarProfesionales() });
});
exports.listar = wrap(async (req, res) => {
  res.json({ usuarios: await usuarios.listar(req.query) });
});
exports.crear = wrap(async (req, res) => {
  res.status(201).json({ mensaje: 'Usuario creado.', usuario: await usuarios.crear(req.body) });
});
exports.actualizar = wrap(async (req, res) => {
  res.json({ mensaje: 'Usuario actualizado.', usuario: await usuarios.actualizar(req.usuario, req.params.id, req.body) });
});
