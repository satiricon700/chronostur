'use strict';

const wrap = require('../utils/asyncHandler');
const servicios = require('../services/servicioService');

exports.listar = wrap(async (req, res) => {
  res.json({ servicios: await servicios.listar() });
});
exports.listarTodos = wrap(async (req, res) => {
  res.json({ servicios: await servicios.listar({ todos: true }) });
});
exports.obtener = wrap(async (req, res) => {
  res.json({ servicio: await servicios.obtener(req.params.id) });
});
exports.crear = wrap(async (req, res) => {
  res.status(201).json({ mensaje: 'Servicio creado.', servicio: await servicios.crear(req.body) });
});
exports.actualizar = wrap(async (req, res) => {
  res.json({ mensaje: 'Servicio actualizado.', servicio: await servicios.actualizar(req.params.id, req.body) });
});
exports.desactivar = wrap(async (req, res) => {
  await servicios.desactivar(req.params.id);
  res.json({ mensaje: 'Servicio desactivado.' });
});
