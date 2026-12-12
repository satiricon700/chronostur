'use strict';

const AppError = require('./AppError');

const REGEX_CORREO = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const REGEX_TELEFONO = /^[0-9+\-\s]{7,20}$/;
// Mínimo 8 caracteres, al menos una minúscula, una mayúscula y un número
const REGEX_PASSWORD = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;

/** Elimina espacios y caracteres de control; fuerza string. */
function limpiar(valor) {
  if (typeof valor !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return valor.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

function validarRegistro(body = {}) {
  const datos = {
    nombre: limpiar(body.nombre),
    correo: limpiar(body.correo).toLowerCase(),
    telefono: limpiar(body.telefono),
    password: typeof body.password === 'string' ? body.password : '',
  };

  const errores = [];
  if (datos.nombre.length < 3 || datos.nombre.length > 100) {
    errores.push({ campo: 'nombre', mensaje: 'El nombre debe tener entre 3 y 100 caracteres.' });
  }
  if (!REGEX_CORREO.test(datos.correo) || datos.correo.length > 150) {
    errores.push({ campo: 'correo', mensaje: 'El correo electrónico no es válido.' });
  }
  if (datos.telefono && !REGEX_TELEFONO.test(datos.telefono)) {
    errores.push({ campo: 'telefono', mensaje: 'El teléfono no es válido (7 a 20 dígitos).' });
  }
  if (!REGEX_PASSWORD.test(datos.password)) {
    errores.push({
      campo: 'password',
      mensaje: 'La contraseña debe tener 8 a 72 caracteres, con mayúscula, minúscula y número.',
    });
  }

  if (errores.length) throw new AppError('Datos de registro inválidos.', 400, errores);
  return datos;
}

function validarLogin(body = {}) {
  const datos = {
    correo: limpiar(body.correo).toLowerCase(),
    password: typeof body.password === 'string' ? body.password : '',
  };
  if (!datos.correo || !datos.password) {
    throw new AppError('Correo y contraseña son obligatorios.', 400);
  }
  return datos;
}

module.exports = { validarRegistro, validarLogin, limpiar };
