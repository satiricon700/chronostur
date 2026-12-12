'use strict';

/**
 * Utilidades de seguridad compartidas (contraseñas y tokens de un solo uso).
 */

const crypto = require('crypto');
const AppError = require('./AppError');
const { REGEX_PASSWORD } = require('./validators');

/**
 * Costo de bcrypt. En producción nunca baja de 12 aunque BCRYPT_ROUNDS sea menor;
 * tope de 15 para que un valor absurdo no se convierta en una denegación de servicio.
 */
function costoBcrypt() {
  const produccion = process.env.NODE_ENV === 'production';
  const pedido = parseInt(process.env.BCRYPT_ROUNDS, 10);
  const minimo = produccion ? 12 : 4;
  return Math.min(Math.max(Number.isInteger(pedido) ? pedido : 12, minimo), 15);
}

/**
 * Política de contraseña nueva. Lanza AppError 400 con detalles.
 *  - 8 a 72 caracteres con mayúscula, minúscula y número (la misma regla del registro).
 *  - Máximo 72 BYTES: bcrypt ignora en silencio lo que exceda (un carácter como «ñ» ocupa 2 bytes).
 *  - No puede ser igual a la contraseña actual, al correo ni contener la parte local del correo.
 */
function validarPasswordNueva(password, { correo = '', actual = '' } = {}) {
  const fallo = (mensaje) => new AppError('La nueva contraseña no cumple los requisitos.', 400,
    [{ campo: 'password_nueva', mensaje }]);

  if (typeof password !== 'string' || !REGEX_PASSWORD.test(password)) {
    throw fallo('Debe tener 8 a 72 caracteres, con mayúscula, minúscula y número.');
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw fallo('Es demasiado larga (máximo 72 bytes; los caracteres con tilde o ñ ocupan más de uno).');
  }
  if (actual && password === actual) throw fallo('Debe ser distinta de su contraseña actual.');

  const c = String(correo).toLowerCase();
  const local = c.split('@')[0];
  const p = password.toLowerCase();
  if (c && (p.includes(c) || (local.length >= 4 && p.includes(local)))) {
    throw fallo('No puede contener su correo electrónico.');
  }
  return password;
}

/** Secreto aleatorio criptográfico de 256 bits en base64url (43 caracteres). */
const generarSecreto = () => crypto.randomBytes(32).toString('base64url');

const sha256Hex = (texto) => crypto.createHash('sha256').update(texto, 'utf8').digest('hex');

/** Comparación de hashes hexadecimales en tiempo constante. */
function iguales(hexA, hexB) {
  const a = Buffer.from(String(hexA).trim(), 'hex');
  const b = Buffer.from(String(hexB).trim(), 'hex');
  return a.length === 32 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Formato del token del enlace: <id_token>.<secreto base64url de 43 caracteres> */
const FORMATO_TOKEN = /^\d{1,15}\.[A-Za-z0-9_-]{43}$/;

const pausa = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

module.exports = { costoBcrypt, validarPasswordNueva, generarSecreto, sha256Hex, iguales, FORMATO_TOKEN, pausa };
