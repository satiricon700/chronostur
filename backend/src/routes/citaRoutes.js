'use strict';

const router = require('express').Router();
const c = require('../controllers/citaController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.use(authenticate);
router.get('/disponibilidad', c.disponibilidad);
router.get('/', c.listar);
router.post('/', c.reservar);
router.get('/:id', c.obtener);
router.patch('/:id/reprogramar', c.reprogramar);
router.patch('/:id/cancelar', c.cancelar);
router.patch('/:id/estado', authorize('profesional', 'administrador'), c.cambiarEstado);

module.exports = router;
