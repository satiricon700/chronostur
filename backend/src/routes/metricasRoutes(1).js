'use strict';

const router = require('express').Router();
const c = require('../controllers/metricasController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.get('/ocupacion', authenticate, authorize('administrador'), c.ocupacion);

module.exports = router;
