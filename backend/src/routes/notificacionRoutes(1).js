'use strict';

const router = require('express').Router();
const c = require('../controllers/notificacionController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.use(authenticate);
router.get('/', c.listar);
router.patch('/leidas', c.marcarTodas);
router.patch('/:id/leida', c.marcarLeida);
router.post('/recordatorios', authorize('administrador'), c.recordatorios);

module.exports = router;
