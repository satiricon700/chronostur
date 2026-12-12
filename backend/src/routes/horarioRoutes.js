'use strict';

const router = require('express').Router();
const c = require('../controllers/horarioController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.use(authenticate);
router.get('/', c.listar);
router.post('/', authorize('profesional', 'administrador'), c.crear);
router.delete('/:id', authorize('profesional', 'administrador'), c.eliminar);

module.exports = router;
