'use strict';

const wrap = require('../utils/asyncHandler');
const notif = require('../services/notificacionService');
const { entero } = require('../utils/parametros');

exports.listar = wrap(async (req, res) => {
  res.json(await notif.listar(req.usuario.id, {
    soloNoLeidas: req.query.no_leidas === 'true',
    limite: parseInt(req.query.limite, 10) || 50,
  }));
});
exports.marcarLeida = wrap(async (req, res) => {
  await notif.marcarLeida(entero(req.params.id, 'id'), req.usuario.id);
  res.json({ mensaje: 'Notificación marcada como leída.' });
});
exports.marcarTodas = wrap(async (req, res) => {
  const n = await notif.marcarTodasLeidas(req.usuario.id);
  res.json({ mensaje: `${n} notificaciones marcadas como leídas.` });
});
exports.recordatorios = wrap(async (req, res) => {
  const n = await notif.generarRecordatorios();
  res.json({ mensaje: `${n} recordatorios generados.`, generados: n });
});
