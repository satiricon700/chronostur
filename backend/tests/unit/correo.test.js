'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const correo = require('../../src/services/correoService');
const notificaciones = require('../../src/services/notificacionService');

const ENV = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'NODE_ENV'];
const guardado = {};
let enviados; let salida; const orig = {};

function capturarConsola() {
  salida = [];
  for (const m of ['log', 'warn', 'error']) { orig[m] = console[m]; console[m] = (...a) => salida.push(a.join(' ')); }
}
const restaurarConsola = () => { for (const m of ['log', 'warn', 'error']) if (orig[m]) console[m] = orig[m]; };
const configurar = () => {
  process.env.SMTP_HOST = 'smtp.prueba.local';
  process.env.SMTP_FROM = 'Chronostur <no-reply@prueba.local>';
};
const transporteOk = () => correo._usarTransporte({ sendMail: async (m) => { enviados.push(m); return {}; } });

beforeEach(() => {
  ENV.forEach((k) => { guardado[k] = process.env[k]; delete process.env[k]; });
  correo._reiniciar(); fake.reiniciar(); enviados = [];
});
afterEach(() => {
  restaurarConsola();
  ENV.forEach((k) => { if (guardado[k] === undefined) delete process.env[k]; else process.env[k] = guardado[k]; });
  correo._reiniciar();
});

describe('correoService.enviarCorreo', () => {
  it('sin SMTP_HOST/SMTP_FROM queda desactivado y no intenta conectar', async () => {
    assert.equal(correo.estaConfigurado(), false);
    assert.deepEqual(await correo.enviarCorreo({ para: 'a@b.co', asunto: 'x', texto: 'y' }), { ok: false, motivo: 'smtp_no_configurado', permanente: false });
  });

  it('envía con from/to/subject/text/html y devuelve ok', async () => {
    configurar(); transporteOk();
    const r = await correo.enviarCorreo({ para: ' ana@correo.com ', asunto: 'Hola', texto: 'Texto', html: '<p>Hola</p>' });
    assert.deepEqual(r, { ok: true });
    assert.deepEqual(enviados[0], { from: 'Chronostur <no-reply@prueba.local>', to: 'ana@correo.com', subject: 'Hola', text: 'Texto', html: '<p>Hola</p>' });
  });

  it('INYECCIÓN DE CABECERAS: saltos de línea en asunto/remitente se eliminan y el destinatario debe ser UNO válido', async () => {
    process.env.SMTP_HOST = 'smtp.prueba.local';
    process.env.SMTP_FROM = 'Chronostur <a@b.co>\r\nBcc: espia@malo.com';
    transporteOk();
    await correo.enviarCorreo({ para: 'ana@correo.com', asunto: 'Asunto\r\nBcc: victima@x.com', texto: 't' });
    assert.ok(!/[\r\n]/.test(enviados[0].subject) && !/[\r\n]/.test(enviados[0].from));
    for (const malo of ['a@b.co\nBcc: x@y.co', 'a@b.co,c@d.co', 'a@b.co;c@d.co', '', 'sin-arroba', null, undefined, ['a@b.co']]) {
      const r = await correo.enviarCorreo({ para: malo, asunto: 'x', texto: 'y' });
      assert.equal(r.motivo, 'destinatario_invalido', String(malo));
      assert.equal(r.permanente, true);
    }
    assert.equal((await correo.enviarCorreo({ para: `${'a'.repeat(146)}@b.co`, asunto: 'x', texto: 'y' })).motivo, 'destinatario_invalido', 'direcciones de más de 150 caracteres');
    assert.equal(enviados.length, 1, 'ningún destinatario inválido debe llegar al transporte');
  });

  it('un fallo SMTP NO lanza: se reduce a un motivo clasificado sin exponer el mensaje original ni credenciales', async () => {
    configurar();
    process.env.SMTP_USER = 'usuario-smtp'; process.env.SMTP_PASS = 'SuperSecreta123';
    correo._usarTransporte({ sendMail: async () => { throw Object.assign(new Error('Invalid login: 535 usuario-smtp SuperSecreta123 rechazado por smtp.prueba.local'), { code: 'EAUTH', response: '535 5.7.8 ...' }); } });
    capturarConsola();
    let r;
    try { r = await correo.enviarCorreo({ para: 'a@b.co', asunto: 'x', texto: 'y' }); } finally { restaurarConsola(); }
    assert.deepEqual(r, { ok: false, motivo: 'autenticacion_smtp', permanente: false });
    const todo = JSON.stringify(r) + salida.join('\n');
    assert.ok(!todo.includes('SuperSecreta123') && !todo.includes('usuario-smtp') && !todo.includes('smtp.prueba.local'));
  });

  it('clasificarError: temporales vs permanentes', () => {
    const c = correo.clasificarError;
    assert.deepEqual(c({ code: 'ETIMEDOUT' }), { motivo: 'timeout', permanente: false });
    assert.deepEqual(c({ code: 'ECONNREFUSED' }), { motivo: 'conexion', permanente: false });
    assert.deepEqual(c({ code: 'EENVELOPE' }), { motivo: 'destinatario_rechazado', permanente: true });
    assert.deepEqual(c({ responseCode: 550 }), { motivo: 'rechazo_permanente', permanente: true });
    assert.deepEqual(c({ responseCode: 421 }), { motivo: 'error_smtp', permanente: false });
    assert.deepEqual(c(new Error('cualquier cosa')), { motivo: 'error_smtp', permanente: false });
    assert.deepEqual(c(null), { motivo: 'error_smtp', permanente: false });
  });
});

describe('correoService: configuración del transporte SMTP (nodemailer)', () => {
  const capturarOpciones = (fn) => {
    const original = Module._load; let opciones = null;
    Module._load = function (peticion, ...resto) {
      if (peticion === 'nodemailer') return { createTransport: (o) => { opciones = o; return { sendMail: async () => ({}) }; } };
      return original.call(this, peticion, ...resto);
    };
    return fn().finally(() => { Module._load = original; }).then(() => opciones);
  };

  it('producción: STARTTLS obligatorio, TLS >= 1.2, certificado verificado, tiempos límite y credenciales solo del entorno', async () => {
    configurar();
    Object.assign(process.env, { NODE_ENV: 'production', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_USER: 'u', SMTP_PASS: 'p' });
    const o = await capturarOpciones(() => correo.enviarCorreo({ para: 'a@b.co', asunto: 'x', texto: 'y' }));
    assert.equal(o.host, 'smtp.prueba.local');
    assert.equal(o.port, 587);
    assert.equal(o.secure, false);
    assert.equal(o.requireTLS, true);
    assert.deepEqual(o.tls, { minVersion: 'TLSv1.2', rejectUnauthorized: true });
    assert.deepEqual(o.auth, { user: 'u', pass: 'p' });
    assert.ok(o.connectionTimeout <= 10000 && o.socketTimeout <= 20000);
  });

  it('puerto 465 con SMTP_SECURE=true usa TLS implícito; sin SMTP_USER no envía autenticación (p. ej. Mailpit local)', async () => {
    configurar();
    Object.assign(process.env, { SMTP_PORT: '465', SMTP_SECURE: 'true' });
    const o = await capturarOpciones(() => correo.enviarCorreo({ para: 'a@b.co', asunto: 'x', texto: 'y' }));
    assert.equal(o.secure, true);
    assert.equal(o.requireTLS, false);
    assert.equal('auth' in o, false);
  });
});

describe('correoService.htmlBasico', () => {
  it('escapa todo el contenido dinámico (HTML en el mensaje o el título no se interpreta)', () => {
    const h = correo.htmlBasico('<img src=x onerror=alert(1)>', ['<script>alert(1)</script> & "comillas"']);
    assert.ok(!h.includes('<script>') && !h.includes('<img'));
    assert.ok(h.includes('&lt;script&gt;') && h.includes('&amp;') && h.includes('&quot;'));
  });
  it('solo acepta enlaces http(s): "javascript:" no genera botón', () => {
    assert.ok(!correo.htmlBasico('t', ['p'], 'javascript:alert(1)').includes('href='));
    assert.ok(correo.htmlBasico('t', ['p'], 'https://citas.ejemplo.com/#/x?token=1.abc').includes('href="https://citas.ejemplo.com/#/x?token=1.abc"'));
    assert.ok(!correo.htmlBasico('t', ['p'], 'https://a.com/" onclick="x').includes('onclick'));
  });
});

describe('notificacionService.despacharPendientes', () => {
  const pendiente = (extra = {}) => ({ id_notificacion: 1, tipo: 'confirmacion', mensaje: 'Su cita fue registrada.', correo: 'ana@correo.com', acepta_correos: true, ...extra });
  const reclamar = (filas) => fake.cuando(/^WITH candidatas AS/, () => ({ rows: filas }));
  const actualizaciones = () => fake.consultas.filter((c) => c.sql.startsWith('UPDATE notificaciones'));
  const comunes = () => fake.cuando(/^UPDATE notificaciones/, () => ({ rows: [] }));

  it('sin SMTP configurado no toca la base de datos (las notificaciones quedan pendientes)', async () => {
    comunes();
    assert.deepEqual(await notificaciones.despacharPendientes(), { enviadas: 0, fallidas: 0, omitidas: 0 });
    assert.equal(fake.consultas.length, 0);
  });

  it('éxito: envía el correo, marca enviada = TRUE con enviada_en y limpia error_envio', async () => {
    configurar(); transporteOk(); comunes(); reclamar([pendiente({ id_notificacion: 7, tipo: 'cancelacion' })]);
    assert.deepEqual(await notificaciones.despacharPendientes(), { enviadas: 1, fallidas: 0, omitidas: 0 });
    assert.equal(enviados[0].to, 'ana@correo.com');
    assert.equal(enviados[0].subject, 'Una cita fue cancelada');
    assert.match(enviados[0].text, /Su cita fue registrada\./);
    assert.match(enviados[0].text, /Mi perfil/);
    const u = actualizaciones()[0];
    assert.match(u.sql, /SET enviada = TRUE, enviada_en = NOW\(\), error_envio = NULL WHERE id_notificacion = \$1/);
    assert.deepEqual(u.params, [7]);
    const reclamo = fake.consultas.find((c) => c.sql.startsWith('WITH candidatas'));
    assert.deepEqual(reclamo.params, [5, 20]);
    assert.match(reclamo.sql, /FOR UPDATE SKIP LOCKED/);
  });

  it('el HTML del correo escapa el mensaje (los nombres de usuario no pueden inyectar marcado)', async () => {
    configurar(); transporteOk(); comunes();
    reclamar([pendiente({ mensaje: 'Nueva cita de <img src=x onerror=alert(1)> Laura' })]);
    await notificaciones.despacharPendientes();
    assert.ok(!enviados[0].html.includes('<img') && enviados[0].html.includes('&lt;img'));
  });

  it('fallo temporal: NO marca enviada, guarda el motivo clasificado y conserva los reintentos', async () => {
    configurar(); comunes(); reclamar([pendiente({ id_notificacion: 8 })]);
    correo._usarTransporte({ sendMail: async () => { throw Object.assign(new Error('boom'), { code: 'ETIMEDOUT' }); } });
    assert.deepEqual(await notificaciones.despacharPendientes(), { enviadas: 0, fallidas: 1, omitidas: 0 });
    const u = actualizaciones()[0];
    assert.ok(!/enviada = TRUE/.test(u.sql));
    assert.deepEqual(u.params, [8, 'timeout', false]);
  });

  it('fallo permanente: se detienen los reintentos (permanente = true)', async () => {
    configurar(); comunes(); reclamar([pendiente({ id_notificacion: 9 })]);
    correo._usarTransporte({ sendMail: async () => { throw Object.assign(new Error('x'), { code: 'EENVELOPE' }); } });
    await notificaciones.despacharPendientes();
    assert.deepEqual(actualizaciones()[0].params, [9, 'destinatario_rechazado', true]);
    assert.match(actualizaciones()[0].sql, /CASE WHEN \$3::boolean THEN 99 ELSE intentos END/);
  });

  it('usuario que desactivó los correos: no se envía y se marca como omitida', async () => {
    configurar(); transporteOk(); comunes(); reclamar([pendiente({ id_notificacion: 3, acepta_correos: false })]);
    assert.deepEqual(await notificaciones.despacharPendientes(), { enviadas: 0, fallidas: 0, omitidas: 1 });
    assert.equal(enviados.length, 0);
    assert.match(actualizaciones()[0].sql, /omitida_sin_consentimiento/);
  });

  it('un error de base de datos no lanza ni filtra su mensaje en los logs; el despachador queda disponible', async () => {
    configurar(); transporteOk(); comunes();
    fake.cuando(/^WITH candidatas AS/, () => { throw Object.assign(new Error('connection to server at "10.0.0.5" failed: password=secreto'), { code: '08006' }); });
    capturarConsola();
    let r;
    try { r = await notificaciones.despacharPendientes(); } finally { restaurarConsola(); }
    assert.deepEqual(r, { enviadas: 0, fallidas: 0, omitidas: 0 });
    assert.ok(salida.join('\n').includes('08006'));
    assert.ok(!salida.join('\n').includes('10.0.0.5') && !salida.join('\n').includes('secreto'));
    reclamar([pendiente()]);
    assert.equal((await notificaciones.despacharPendientes()).enviadas, 1, 'se recupera en la siguiente ejecución');
  });

  it('no se solapan dos despachos simultáneos en el mismo proceso (sin envíos duplicados)', async () => {
    configurar(); comunes();
    let reclamos = 0;
    fake.cuando(/^WITH candidatas AS/, () => { reclamos += 1; return { rows: [pendiente()] }; });
    correo._usarTransporte({ sendMail: async (m) => { await new Promise((r) => setTimeout(r, 40)); enviados.push(m); return {}; } });
    const [a, b] = await Promise.all([notificaciones.despacharPendientes(), notificaciones.despacharPendientes()]);
    assert.equal(reclamos, 1);
    assert.equal(a.enviadas + b.enviadas, 1);
    assert.equal(enviados.length, 1);
  });
});

describe('notificacionService.registrar (ya no envía dentro de la transacción)', () => {
  it('solo hace el INSERT con los mismos parámetros y no falla si no hay SMTP', async () => {
    fake.cuando(/^INSERT INTO notificaciones/, () => ({ rows: [] }));
    await notificaciones.registrar({ query: (s, p) => fake.ejecutar(s, p) }, { idUsuario: 4, idCita: 9, tipo: 'confirmacion', mensaje: 'Hola' });
    assert.deepEqual(fake.consultas.at(-1).params, [4, 9, 'confirmacion', 'Hola', 'correo']);
    assert.equal(fake.consultas.length, 1, 'ninguna consulta adicional ni envío durante la transacción');
  });

  it('con SMTP configurado, el envío se programa DESPUÉS (no durante el INSERT) y se reclama el lote', async () => {
    configurar(); transporteOk();
    fake.cuando(/^INSERT INTO notificaciones/, () => ({ rows: [] }));
    fake.cuando(/^WITH candidatas AS/, () => ({ rows: [] }));
    await notificaciones.registrar({ query: (s, p) => fake.ejecutar(s, p) }, { idUsuario: 4, tipo: 'confirmacion', mensaje: 'Hola' });
    assert.equal(fake.consultas.length, 1, 'durante registrar solo existe el INSERT');
    await new Promise((r) => setTimeout(r, 1700));
    assert.ok(fake.sqls().some((s) => s.startsWith('WITH candidatas')), 'el despacho se ejecuta tras el retardo');
  });
});
