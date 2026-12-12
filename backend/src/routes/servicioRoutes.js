'use strict';

const router = require('express').Router();
const c = require('../controllers/servicioController');
const authenticate = require('../middlewares/authenticate');
const authorize = require('../middlewares/authorize');

router.get('/', c.listar); // catálogo público (solo servicios activos)
router.get('/todos', authenticate, authorize('administrador'), c.listarTodos);
router.get('/:id', c.obtener);
router.post('/', authenticate, authorize('administrador'), c.crear);
router.put('/:id', authenticate, authorize('administrador'), c.actualizar);
router.delete('/:id', authenticate, authorize('administrador'), c.desactivar);

module.exports = router;
