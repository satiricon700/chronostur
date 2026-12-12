'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');
const authenticate = require('../middlewares/authenticate');

const router = express.Router();

// Protección contra fuerza bruta: 10 intentos por IP cada 15 minutos
const limitadorLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Intente de nuevo en 15 minutos.' },
});

// Límite más holgado para registro
const limitadorRegistro = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados registros desde esta IP. Intente más tarde.' },
});

router.post('/register', limitadorRegistro, authController.registrar);
router.post('/login', limitadorLogin, authController.login);
router.get('/me', authenticate, authController.perfil);

module.exports = router;
