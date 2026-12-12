'use strict';

const wrap = require('../utils/asyncHandler');
const metricas = require('../services/metricasService');

exports.ocupacion = wrap(async (req, res) => {
  res.json(await metricas.ocupacion(req.query));
});
