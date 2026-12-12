'use strict';

const wrap = require('../utils/asyncHandler');
const horarios = require('../services/horarioService');

exports.listar = wrap(async (req, res) => {
  res.json({ horarios: await horarios.listar(req.query.id_profesional) });
});
exports.crear = wrap(async (req, res) => {
  res.status(201).json({ mensaje: 'Horario creado.', horario: await horarios.crear(req.usuario, req.body) });
});
exports.eliminar = wrap(async (req, res) => {
  await horarios.eliminar(req.usuario, req.params.id);
  res.json({ mensaje: 'Horario eliminado.' });
});
