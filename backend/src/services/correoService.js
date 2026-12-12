'use strict';

/**
 * Envío de correo por SMTP con nodemailer.
 *
 * Reglas de seguridad:
 *  - Las credenciales solo se leen de variables de entorno y NUNCA se escriben en logs.
 *  - Los errores del servidor SMTP se reducen a un motivo clasificado fijo; no se propaga ni se
 *    guarda el mensaje original (puede incluir usuario, host o fragmentos de la conversación SMTP).
 *  - Se evita la inyección de cabeceras: asunto y remitente sin saltos de línea; un único
 *    destinatario con formato válido.
 *  - En producción se exige TLS (secure=true o STARTTLS obligatorio) con TLS >= 1.2 y certificado válido.
 *  - enviarCorreo() nunca lanza: devuelve { ok, motivo?, permanente? }.
 */

const { REGEX_CORREO } = require('../utils/validators');

let transporte = null;

const configurado = () => Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);

const unaLinea = (texto, max = 200) => String(texto || '').replace(/[\r\n\u2028\u2029]+/g, ' ').trim().slice(0, max);

function obtenerTransporte() {
  if (transporte) return transporte;
  const nodemailer = require('nodemailer'); // carga diferida: sin SMTP configurado no se necesita
  const secure = process.env.SMTP_SECURE === 'true';
  const puerto = parseInt(process.env.SMTP_PORT, 10) || (secure ? 465 : 587);
  const opciones = {
    host: process.env.SMTP_HOST,
    port: puerto,
    secure,
    requireTLS: !secure && process.env.NODE_ENV === 'production',
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
  };
  if (process.env.SMTP_USER) {
    opciones.auth = { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' };
  }
  transporte = nodemailer.createTransport(opciones);
  return transporte;
}

const MOTIVOS = Object.freeze({
  EAUTH: ['autenticacion_smtp', false],
  ETIMEDOUT: ['timeout', false],
  ESOCKET: ['conexion', false],
  ECONNECTION: ['conexion', false],
  ECONNREFUSED: ['conexion', false],
  ECONNRESET: ['conexion', false],
  ENOTFOUND: ['dns', false],
  ETLS: ['tls', false],
  EENVELOPE: ['destinatario_rechazado', true],
  EMESSAGE: ['mensaje_rechazado', true],
});

/** Reduce un error de nodemailer a { motivo, permanente } sin exponer su mensaje. */
function clasificarError(err) {
  const codigo = err && typeof err.code === 'string' ? err.code : '';
  if (MOTIVOS[codigo]) return { motivo: MOTIVOS[codigo][0], permanente: MOTIVOS[codigo][1] };
  const respuesta = err && Number(err.responseCode);
  if (respuesta >= 500 && respuesta < 600) return { motivo: 'rechazo_permanente', permanente: true };
  return { motivo: 'error_smtp', permanente: false };
}

const escaparHtml = (texto) => String(texto).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** HTML mínimo y seguro (todo el contenido dinámico se escapa). `enlace` debe ser http(s). */
function htmlBasico(titulo, parrafos = [], enlace = null) {
  const cuerpo = parrafos.map((p) => `<p style="margin:0 0 14px">${escaparHtml(p)}</p>`).join('');
  const boton = enlace && /^https?:\/\/[^\s"'<>]+$/.test(enlace)
    ? `<p style="margin:18px 0"><a href="${escaparHtml(enlace)}" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">Abrir enlace</a></p>
       <p style="margin:0 0 14px;color:#556575;font-size:13px">Si el botón no funciona, copie y pegue esta dirección en su navegador:<br>${escaparHtml(enlace)}</p>`
    : '';
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#17212b;max-width:560px;margin:0 auto;padding:16px">
<h2 style="color:#0b5a54;margin:0 0 16px">${escaparHtml(titulo)}</h2>${cuerpo}${boton}
<hr style="border:0;border-top:1px solid #d6dee5;margin:20px 0"><p style="color:#556575;font-size:12px;margin:0">Chronostur · Gestión de citas y turnos</p></div>`;
}

/**
 * @param {{para:string, asunto:string, texto:string, html?:string}} correo
 * @returns {Promise<{ok:boolean, motivo?:string, permanente?:boolean}>}
 */
async function enviarCorreo({ para, asunto, texto, html }) {
  if (!configurado()) return { ok: false, motivo: 'smtp_no_configurado', permanente: false };

  const destino = typeof para === 'string' ? para.trim() : '';
  if (!REGEX_CORREO.test(destino) || destino.length > 150) {
    return { ok: false, motivo: 'destinatario_invalido', permanente: true };
  }
  try {
    await obtenerTransporte().sendMail({
      from: unaLinea(process.env.SMTP_FROM),
      to: destino,
      subject: unaLinea(asunto, 150),
      text: String(texto || '').slice(0, 20000),
      html: html ? String(html).slice(0, 50000) : undefined,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, ...clasificarError(err) };
  }
}

// Solo para pruebas: inyectar un transporte falso / reiniciar el estado
const _usarTransporte = (t) => { transporte = t; };
const _reiniciar = () => { transporte = null; };

module.exports = { configurado, estaConfigurado: configurado, enviarCorreo, htmlBasico, escaparHtml, clasificarError, _usarTransporte, _reiniciar };
