'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');
const authenticate = require('../middlewares/authenticate');

const router = express.Router();

// Protección contra fuerza bruta: 10 intentos por IP cada 15 minutos (configurable por entorno;
// en CI/pruebas se puede ampliar con LOGIN_MAX_INTENTOS)
const limitadorLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.LOGIN_MAX_INTENTOS, 10) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de inicio de sesión. Intente de nuevo en 15 minutos.' },
});

// Límite más holgado para registro
const limitadorRegistro = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.REGISTRO_MAX_POR_HORA, 10) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados registros desde esta IP. Intente más tarde.' },
});

router.post('/register', limitadorRegistro, authController.registrar);
router.post('/login', limitadorLogin, authController.login);
router.get('/me', authenticate, authController.perfil);

module.exports = router;
