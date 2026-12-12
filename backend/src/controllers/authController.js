'use strict';

const authService = require('../services/authService');
const { validarRegistro, validarLogin } = require('../utils/validators');

const registrar = async (req, res, next) => {
  try {
    const datos = validarRegistro(req.body);
    const resultado = await authService.registrar(datos);
    res.status(201).json({ mensaje: 'Cuenta creada correctamente.', ...resultado });
  } catch (error) {
    next(error);
  }
};

const login = async (req, res, next) => {
  try {
    const datos = validarLogin(req.body);
    const resultado = await authService.iniciarSesion(datos);
    res.status(200).json({ mensaje: 'Inicio de sesión exitoso.', ...resultado });
  } catch (error) {
    next(error);
  }
};

const perfil = async (req, res, next) => {
  try {
    const usuario = await authService.obtenerPerfil(req.usuario.id);
    res.status(200).json({ usuario });
  } catch (error) {
    next(error);
  }
};

module.exports = { registrar, login, perfil };
