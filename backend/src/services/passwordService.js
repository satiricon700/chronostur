'use strict';

/**
 * Cambio, olvido y restablecimiento de contraseña.
 *
 * Garantías de seguridad:
 *  - Cambio: exige la contraseña actual (bcrypt.compare) y valida la política de la nueva.
 *  - Token de recuperación: 256 bits aleatorios (crypto.randomBytes); en BD solo se guarda su SHA-256;
 *    un solo uso; vigencia de 20 min; al emitir uno nuevo se invalidan los anteriores; comparación en
 *    tiempo constante (timingSafeEqual). El secreto NUNCA se registra en logs ni se devuelve en la API.
 *  - Respuesta uniforme en "olvidé mi contraseña" (mismo mensaje y duración mínima exista o no la cuenta).
 *  - Todos los fallos de restablecimiento devuelven el mismo mensaje (no revelan si el token existió,
 *    expiró o ya se usó).
 *  - Tras cambiar/restablecer se actualiza password_cambiada_en: los JWT anteriores dejan de valer.
 *  - El enlace se construye con APP_URL (configuración), jamás con la cabecera Host de la petición.
 */

const bcrypt = require('bcrypt');
const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { limpiar, REGEX_CORREO } = require('../utils/validators');
const {
  costoBcrypt, validarPasswordNueva, generarSecreto, sha256Hex, iguales, FORMATO_TOKEN, pausa,
} = require('../utils/seguridad');
const { firmarToken } = require('./authService');
const correoService = require('./correoService');

const MINUTOS_VIGENCIA = 20;
const MAX_SOLICITUDES_POR_HORA = 3;
const DURACION_MINIMA_MS = 350;
const MENSAJE_OLVIDO = 'Si el correo está registrado, recibirá en unos minutos las instrucciones para restablecer su contraseña.';
const ERROR_ENLACE = 'El enlace de recuperación no es válido o ya expiró. Solicite uno nuevo.';

/** URL base de la aplicación (para el enlace del correo). Solo http(s) sin ruta; nunca desde la petición. */
function urlApp() {
  const configurada = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(configurada)) return configurada;
  if (process.env.NODE_ENV !== 'production') return 'http://localhost:3000';
  return null;
}

/** Aviso al usuario por correo, en segundo plano. Nunca lanza ni registra datos sensibles. */
function avisarPorCorreo(destino, asunto, parrafos, enlace) {
  setImmediate(() => {
    correoService.enviarCorreo({
      para: destino,
      asunto,
      texto: `${parrafos.join('\n\n')}${enlace ? `\n\n${enlace}` : ''}\n\n— Chronostur`,
      html: correoService.htmlBasico(asunto, parrafos, enlace),
    }).then((r) => {
      if (!r.ok && r.motivo !== 'smtp_no_configurado') console.warn(`[Correo] Aviso de seguridad no enviado (${r.motivo}).`);
    }).catch(() => {});
  });
}

/* ------------------------- Cambio de contraseña (autenticado) ------------------------- */

async function cambiarPassword(actor, body) {
  const datos = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const actual = typeof datos.password_actual === 'string' ? datos.password_actual : '';
  if (!actual || actual.length > 200) throw new AppError('Debe indicar su contraseña actual.', 400);

  // La política de la nueva se valida primero: no depende de la contraseña actual (no es un oráculo)
  validarPasswordNueva(datos.password_nueva, { actual });

  const { rows } = await db.query(
    'SELECT id_usuario, correo, password_hash FROM usuarios WHERE id_usuario = $1 AND activo = TRUE',
    [actor.id]
  );
  const u = rows[0];
  if (!u) throw new AppError('Usuario no autorizado.', 401);

  if (!(await bcrypt.compare(actual, u.password_hash))) {
    console.warn(`[Seguridad] Contraseña actual incorrecta al cambiar la contraseña (usuario ${u.id_usuario}).`);
    throw new AppError('La contraseña actual no es correcta.', 403);
  }
  validarPasswordNueva(datos.password_nueva, { actual, correo: u.correo });

  const hash = await bcrypt.hash(datos.password_nueva, costoBcrypt());
  const usuario = await db.transaction(async (client) => {
    const { rows: r } = await client.query(
      `UPDATE usuarios SET password_hash = $2, password_cambiada_en = NOW(), actualizado_en = NOW()
        WHERE id_usuario = $1 AND activo = TRUE RETURNING id_usuario, nombre, rol`,
      [u.id_usuario, hash]
    );
    if (!r[0]) throw new AppError('Usuario no autorizado.', 401);
    // Cualquier enlace de recuperación pendiente deja de servir
    await client.query(
      'UPDATE tokens_recuperacion SET usado_en = NOW() WHERE id_usuario = $1 AND usado_en IS NULL',
      [u.id_usuario]
    );
    return r[0];
  });

  avisarPorCorreo(u.correo, 'Su contraseña de Chronostur fue cambiada', [
    'Le informamos que la contraseña de su cuenta fue modificada.',
    'Si usted no realizó este cambio, restablezca su contraseña de inmediato desde «¿Olvidó su contraseña?» y contacte al administrador.',
  ]);

  // Las sesiones anteriores quedan invalidadas; se entrega un token nuevo para esta sesión
  return { token: firmarToken(usuario) };
}

/* ------------------------------ Olvidé mi contraseña ------------------------------ */

async function emitirToken(correo) {
  const { rows } = await db.query(
    'SELECT id_usuario, correo FROM usuarios WHERE correo = $1 AND activo = TRUE', [correo]
  );
  const u = rows[0];
  if (!u) return;

  const base = urlApp();
  if (!base) {
    console.error('[Recuperación] APP_URL no está configurada: no se puede generar el enlace.');
    return;
  }

  const secreto = generarSecreto();
  const idToken = await db.transaction(async (client) => {
    // Serializa solicitudes simultáneas de la misma cuenta
    await client.query('SELECT 1 FROM usuarios WHERE id_usuario = $1 FOR UPDATE', [u.id_usuario]);
    const { rows: c } = await client.query(
      `SELECT COUNT(*)::int AS total FROM tokens_recuperacion
        WHERE id_usuario = $1 AND creado_en > NOW() - INTERVAL '1 hour'`,
      [u.id_usuario]
    );
    if (c[0].total >= MAX_SOLICITUDES_POR_HORA) return null;

    await client.query(
      `DELETE FROM tokens_recuperacion WHERE id_usuario = $1 AND expira_en < NOW() - INTERVAL '1 day'`,
      [u.id_usuario]
    );
    // Invalida los tokens anteriores aún pendientes
    await client.query(
      'UPDATE tokens_recuperacion SET usado_en = NOW() WHERE id_usuario = $1 AND usado_en IS NULL',
      [u.id_usuario]
    );
    const { rows: t } = await client.query(
      `INSERT INTO tokens_recuperacion (id_usuario, token_hash, expira_en)
       VALUES ($1, $2, NOW() + make_interval(mins => $3::int)) RETURNING id_token`,
      [u.id_usuario, sha256Hex(secreto), MINUTOS_VIGENCIA]
    );
    return t[0].id_token;
  });
  if (!idToken) return;

  // El token viaja en el fragmento (#) del enlace: no llega a los registros del servidor ni al Referer
  avisarPorCorreo(u.correo, 'Restablecer su contraseña de Chronostur', [
    'Recibimos una solicitud para restablecer la contraseña de su cuenta.',
    `Use el siguiente enlace dentro de los próximos ${MINUTOS_VIGENCIA} minutos. Solo puede usarse una vez.`,
    'Si usted no lo solicitó, ignore este mensaje: su contraseña no cambiará.',
  ], `${base}/#/restablecer?token=${idToken}.${secreto}`);
}

async function solicitarRecuperacion(body) {
  const inicio = Date.now();
  const correo = body && typeof body.correo === 'string' ? limpiar(body.correo).toLowerCase() : '';
  if (!REGEX_CORREO.test(correo) || correo.length > 150) {
    throw new AppError('Indique un correo electrónico válido.', 400);
  }
  try {
    await emitirToken(correo);
  } catch (e) {
    // Un fallo interno no debe distinguir cuentas existentes de inexistentes
    console.error('[Recuperación] Error interno al emitir el token:', (e && e.code) || 'error');
  }
  await pausa(Math.max(0, inicio + DURACION_MINIMA_MS - Date.now()));
  return { mensaje: MENSAJE_OLVIDO };
}

/* --------------------------- Restablecer con el token --------------------------- */

async function restablecerPassword(body) {
  const datos = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const token = typeof datos.token === 'string' ? datos.token.trim() : '';

  validarPasswordNueva(datos.password_nueva);             // política (no depende del token)
  if (!FORMATO_TOKEN.test(token)) throw new AppError(ERROR_ENLACE, 400);
  const [idToken, secreto] = token.split('.');
  const hashRecibido = sha256Hex(secreto);

  const usuario = await db.transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT t.id_usuario, t.token_hash, t.usado_en, (t.expira_en > NOW()) AS vigente, u.activo, u.correo
         FROM tokens_recuperacion t
         JOIN usuarios u ON u.id_usuario = t.id_usuario
        WHERE t.id_token = $1
        FOR UPDATE OF t`,
      [idToken]
    );
    const t = rows[0];
    // Un único mensaje para: no existe / secreto incorrecto / ya usado / expirado / cuenta inactiva
    if (!t || !iguales(t.token_hash, hashRecibido) || t.usado_en !== null || !t.vigente || !t.activo) {
      throw new AppError(ERROR_ENLACE, 400);
    }
    validarPasswordNueva(datos.password_nueva, { correo: t.correo });   // si falla: ROLLBACK, el token sigue vigente

    const hash = await bcrypt.hash(datos.password_nueva, costoBcrypt());
    await client.query(
      `UPDATE usuarios SET password_hash = $2, password_cambiada_en = NOW(), actualizado_en = NOW()
        WHERE id_usuario = $1`,
      [t.id_usuario, hash]
    );
    // Consume este token y cualquier otro pendiente de la cuenta
    await client.query(
      'UPDATE tokens_recuperacion SET usado_en = NOW() WHERE id_usuario = $1 AND usado_en IS NULL',
      [t.id_usuario]
    );
    return { correo: t.correo };
  });

  avisarPorCorreo(usuario.correo, 'Su contraseña de Chronostur fue restablecida', [
    'La contraseña de su cuenta fue restablecida mediante un enlace de recuperación.',
    'Si usted no lo hizo, solicite un nuevo restablecimiento y contacte al administrador.',
  ]);
  // No se inicia sesión automáticamente ni se devuelve ningún token
  return { mensaje: 'Contraseña actualizada. Ya puede iniciar sesión con su nueva contraseña.' };
}

module.exports = { cambiarPassword, solicitarRecuperacion, restablecerPassword };
