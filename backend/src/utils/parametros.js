'use strict';

const AppError = require('./AppError');
const { limpiar } = require('./validators');

/** Entero positivo obligatorio. */
function entero(valor, campo) {
  const n = typeof valor === 'string' && /^\d+$/.test(valor.trim()) ? Number(valor) : valor;
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) {
    throw new AppError(`'${campo}' debe ser un número entero positivo.`, 400);
  }
  return n;
}

/** Texto opcional con longitud máxima; devuelve null si viene vacío. */
function textoOpcional(valor, max, campo) {
  if (valor === undefined || valor === null || valor === '') return null;
  const t = limpiar(String(valor));
  if (t.length > max) throw new AppError(`'${campo}' no puede superar ${max} caracteres.`, 400);
  return t || null;
}

function booleano(valor, campo) {
  if (typeof valor === 'boolean') return valor;
  if (valor === 'true') return true;
  if (valor === 'false') return false;
  throw new AppError(`'${campo}' debe ser verdadero o falso.`, 400);
}

module.exports = { entero, textoOpcional, booleano };
