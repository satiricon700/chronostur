'use strict';

const wrap = require('../utils/asyncHandler');
const citas = require('../services/citaService');

exports.disponibilidad = wrap(async (req, res) => {
  res.json(await citas.disponibilidad(req.query));
});
exports.reservar = wrap(async (req, res) => {
  const creadas = await citas.reservar(req.usuario, req.body);
  res.status(201).json({
    mensaje: creadas.length > 1 ? `Se registraron ${creadas.length} citas recurrentes.` : 'Cita registrada.',
    citas: creadas,
  });
});
exports.listar = wrap(async (req, res) => {
  res.json(await citas.listar(req.usuario, req.query));
});
exports.obtener = wrap(async (req, res) => {
  res.json({ cita: await citas.obtener(req.usuario, req.params.id) });
});
exports.reprogramar = wrap(async (req, res) => {
  res.json({ mensaje: 'Cita reprogramada.', cita: await citas.reprogramar(req.usuario, req.params.id, req.body) });
});
exports.cancelar = wrap(async (req, res) => {
  res.json({ mensaje: 'Cita cancelada.', cita: await citas.cancelar(req.usuario, req.params.id) });
});
exports.cambiarEstado = wrap(async (req, res) => {
  const cita = await citas.cambiarEstado(req.usuario, req.params.id, req.body && req.body.estado);
  res.json({ mensaje: `Cita ${cita.estado}.`, cita });
});
