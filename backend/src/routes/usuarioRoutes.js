'use strict';

const router = require('express').Router();
const c = require('../controllers/usuarioController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.use(authenticate);
router.get('/profesionales', c.profesionales); // cualquier rol autenticado
router.get('/', authorize('administrador'), c.listar);
router.post('/', authorize('administrador'), c.crear);
router.patch('/:id', authorize('administrador'), c.actualizar);

module.exports = router;
