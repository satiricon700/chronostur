'use strict';

const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const correo = require('../../src/services/correoService');
const seguridad = require('../../src/utils/seguridad');
const passwords = require('../../src/services/passwordService');
const authenticate = require('../../src/middlewares/authenticate');

const ACTUAL = 'ClaveActual1';
const NUEVA = 'ClaveNueva2026';
const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const rechaza = (p, codigo, texto) => assert.rejects(p, (e) => {
  assert.equal(e.statusCode, codigo, `${e.statusCode}: ${e.message}`);
  if (texto) assert.match(e.message, texto);
  return true;
});

let U; let tokens; let enviados; let sig; let salida; const orig = {};

/** Captura todo lo que se escriba en consola (para comprobar que no se filtran secretos). */
function capturarConsola() {
  salida = [];
  for (const m of ['log', 'warn', 'error']) { orig[m] = console[m]; console[m] = (...a) => salida.push(a.join(' ')); }
}
const restaurarConsola = () => { for (const m of ['log', 'warn', 'error']) console[m] = orig[m]; };

before(() => {
  process.env.SMTP_HOST = 'smtp.prueba.local';
  process.env.SMTP_FROM = 'Chronostur <no-reply@prueba.local>';
  process.env.APP_URL = 'https://citas.ejemplo.com';
});

beforeEach(async () => {
  await espera(25);   // drena los correos en segundo plano de la prueba anterior (evita que se mezclen)
  fake.reiniciar();
  U = { id_usuario: 10, correo: 'ana@correo.com', nombre: 'Ana', rol: 'cliente', activo: true, password_hash: bcrypt.hashSync(ACTUAL, 4) };
  tokens = []; enviados = []; sig = 1;
  correo._usarTransporte({ sendMail: async (m) => { enviados.push(m); return {}; } });

  fake.cuando(/^SELECT id_usuario, correo, password_hash FROM usuarios WHERE id_usuario = \$1 AND activo = TRUE/, (p) => ({ rows: p[0] === U.id_usuario && U.activo ? [U] : [] }));
  fake.cuando(/^UPDATE usuarios SET password_hash = \$2/, (p) => { U.password_hash = p[1]; U.cambiada = true; return { rows: [{ id_usuario: U.id_usuario, nombre: U.nombre, rol: U.rol }] }; });
  fake.cuando(/^UPDATE tokens_recuperacion SET usado_en = NOW\(\) WHERE id_usuario = \$1 AND usado_en IS NULL/, () => {
    tokens.forEach((t) => { if (t.usado_en === null) t.usado_en = new Date(); });
  });
  fake.cuando(/^SELECT id_usuario, correo FROM usuarios WHERE correo = \$1 AND activo = TRUE/, (p) => ({ rows: p[0] === U.correo && U.activo ? [U] : [] }));
  fake.cuando(/^SELECT 1 FROM usuarios WHERE id_usuario = \$1 FOR UPDATE/, () => ({ rows: [{ x: 1 }] }));
  fake.cuando(/^SELECT COUNT\(\*\)::int AS total FROM tokens_recuperacion/, () => ({ rows: [{ total: tokens.filter((t) => Date.now() - t.creado_en < 3600000).length }] }));
  fake.cuando(/^DELETE FROM tokens_recuperacion/, () => ({ rows: [] }));
  fake.cuando(/^INSERT INTO tokens_recuperacion/, (p) => {
    const t = { id_token: String(sig++), id_usuario: p[0], token_hash: p[1], expira_en: Date.now() + p[2] * 60000, usado_en: null, creado_en: Date.now(), minutos: p[2] };
    tokens.push(t);
    return { rows: [{ id_token: t.id_token }] };
  });
  fake.cuando(/^SELECT t\.id_usuario, t\.token_hash, t\.usado_en, \(t\.expira_en > NOW\(\)\) AS vigente/, (p) => {
    const t = tokens.find((x) => x.id_token === p[0]);
    return { rows: t ? [{ id_usuario: t.id_usuario, token_hash: t.token_hash, usado_en: t.usado_en, vigente: t.expira_en > Date.now(), activo: U.activo, correo: U.correo }] : [] };
  });
});

const tokenDelCorreo = () => {
  const m = /#\/restablecer\?token=(\d+\.[A-Za-z0-9_-]{43})/.exec(enviados.at(-1).text);
  return m && m[1];
};

describe('seguridad.js', () => {
  it('costoBcrypt: en producción nunca baja de 12; en desarrollo mínimo 4; tope 15', () => {
    const e = { n: process.env.NODE_ENV, b: process.env.BCRYPT_ROUNDS };
    try {
      process.env.NODE_ENV = 'production';
      process.env.BCRYPT_ROUNDS = '4'; assert.equal(seguridad.costoBcrypt(), 12);
      process.env.BCRYPT_ROUNDS = '14'; assert.equal(seguridad.costoBcrypt(), 14);
      process.env.BCRYPT_ROUNDS = '99'; assert.equal(seguridad.costoBcrypt(), 15);
      delete process.env.BCRYPT_ROUNDS; assert.equal(seguridad.costoBcrypt(), 12);
      process.env.NODE_ENV = 'test';
      process.env.BCRYPT_ROUNDS = '4'; assert.equal(seguridad.costoBcrypt(), 4);
      process.env.BCRYPT_ROUNDS = '1'; assert.equal(seguridad.costoBcrypt(), 4);
    } finally { process.env.NODE_ENV = e.n; process.env.BCRYPT_ROUNDS = e.b; }
  });

  it('validarPasswordNueva: política, 72 bytes, igual a la actual y contiene el correo', () => {
    const f = (p, o) => { try { seguridad.validarPasswordNueva(p, o); return null; } catch (e) { return e.statusCode; } };
    assert.equal(f('Valida2026x'), null);
    for (const mala of ['corta1A', 'sinmayuscula1', 'SINMINUSCULA1', 'SinNumeros', '', undefined, null, 12345678, ['Aa1xxxxx']]) assert.equal(f(mala), 400, String(mala));
    assert.equal(f(`Aa1${'ñ'.repeat(35)}`), 400, 'más de 72 bytes aunque tenga menos de 72 caracteres');
    assert.equal(f('ClaveActual1', { actual: 'ClaveActual1' }), 400);
    assert.equal(f('Maria.Perez2026', { correo: 'maria.perez@correo.com' }), 400);
    assert.equal(f('Maria.perez@correo.com1A', { correo: 'maria.perez@correo.com' }), 400);
  });

  it('generarSecreto: 256 bits únicos en base64url; iguales() compara en tiempo constante y rechaza basura', () => {
    const a = seguridad.generarSecreto();
    assert.match(a, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(a, seguridad.generarSecreto());
    const h = seguridad.sha256Hex(a);
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(seguridad.iguales(h, seguridad.sha256Hex(a)), true);
    assert.equal(seguridad.iguales(h, seguridad.sha256Hex(a + 'x')), false);
    assert.equal(seguridad.iguales(h, 'zz'), false);
    assert.equal(seguridad.iguales('', ''), false);
  });
});

describe('PATCH /usuarios/me/password (cambiarPassword)', () => {
  it('éxito: guarda un hash bcrypt (no texto plano), invalida tokens pendientes y devuelve solo un JWT nuevo', async () => {
    tokens.push({ id_token: '99', id_usuario: 10, token_hash: 'x', expira_en: Date.now() + 9e5, usado_en: null, creado_en: Date.now() });
    const r = await passwords.cambiarPassword({ id: 10, rol: 'cliente' }, { password_actual: ACTUAL, password_nueva: NUEVA });
    assert.deepEqual(Object.keys(r), ['token']);
    const p = jwt.verify(r.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    assert.equal(p.sub, 10);
    assert.equal(p.rol, 'cliente');
    assert.notEqual(U.password_hash, NUEVA);
    assert.equal(await bcrypt.compare(NUEVA, U.password_hash), true);
    assert.equal(await bcrypt.compare(ACTUAL, U.password_hash), false);
    assert.ok(tokens[0].usado_en, 'el enlace de recuperación pendiente debe quedar invalidado');
    const upd = fake.consultas.find((c) => c.sql.startsWith('UPDATE usuarios SET password_hash'));
    assert.match(upd.sql, /password_cambiada_en = NOW\(\)/);
    await espera();
    assert.equal(enviados.length, 1, 'aviso de seguridad por correo');
    assert.equal(enviados[0].to, 'ana@correo.com');
    assert.ok(!enviados[0].text.includes(NUEVA) && !enviados[0].html.includes(NUEVA));
  });

  it('contraseña actual incorrecta -> 403, no cambia nada y no filtra la contraseña en logs', async () => {
    capturarConsola();
    try {
      await rechaza(passwords.cambiarPassword({ id: 10, rol: 'cliente' }, { password_actual: 'Equivocada9', password_nueva: NUEVA }), 403, /actual no es correcta/);
    } finally { restaurarConsola(); }
    assert.equal(await bcrypt.compare(ACTUAL, U.password_hash), true);
    assert.ok(!fake.sqls().some((s) => s.startsWith('UPDATE usuarios')));
    assert.ok(!salida.join('\n').includes('Equivocada9') && !salida.join('\n').includes(NUEVA));
  });

  it('la política de la nueva se valida ANTES de consultar la BD (no sirve de oráculo de la actual)', async () => {
    await rechaza(passwords.cambiarPassword({ id: 10, rol: 'cliente' }, { password_actual: 'cualquiera', password_nueva: 'debil' }), 400);
    assert.equal(fake.consultas.length, 0);
  });

  it('rechaza nueva igual a la actual, que contenga el correo, o sin actual / con actual gigante / cuerpo inválido', async () => {
    const a = { id: 10, rol: 'cliente' };
    await rechaza(passwords.cambiarPassword(a, { password_actual: ACTUAL, password_nueva: ACTUAL }), 400);
    await rechaza(passwords.cambiarPassword(a, { password_actual: ACTUAL, password_nueva: 'Mi-ana@correo.com-1A' }), 400);
    await rechaza(passwords.cambiarPassword(a, { password_nueva: NUEVA }), 400);
    await rechaza(passwords.cambiarPassword(a, { password_actual: 'x'.repeat(201), password_nueva: NUEVA }), 400);
    await rechaza(passwords.cambiarPassword(a, null), 400);
    await rechaza(passwords.cambiarPassword(a, [NUEVA]), 400);
    await rechaza(passwords.cambiarPassword(a, { password_actual: { $ne: '' }, password_nueva: NUEVA }), 400);
    assert.equal(await bcrypt.compare(ACTUAL, U.password_hash), true);
  });

  it('el id viene del actor autenticado: un id_usuario en el body se ignora', async () => {
    await passwords.cambiarPassword({ id: 10, rol: 'cliente' }, { id_usuario: 1, id: 1, password_actual: ACTUAL, password_nueva: NUEVA });
    const sel = fake.consultas.find((c) => c.sql.startsWith('SELECT id_usuario, correo, password_hash'));
    assert.deepEqual(sel.params, [10]);
  });
});

describe('POST /auth/forgot-password (solicitarRecuperacion)', () => {
  it('respuesta IDÉNTICA y de duración mínima tanto para cuentas existentes como inexistentes', async () => {
    const t0 = Date.now();
    const existe = await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' });
    const t1 = Date.now();
    const noExiste = await passwords.solicitarRecuperacion({ correo: 'nadie@correo.com' });
    const t2 = Date.now();
    assert.deepEqual(existe, noExiste);
    assert.ok(t1 - t0 >= 330 && t2 - t1 >= 330, `duraciones ${t1 - t0} / ${t2 - t1} ms`);
    assert.equal(tokens.length, 1, 'solo la cuenta existente genera token');
  });

  it('formato de correo inválido -> 400 (no revela nada de cuentas)', async () => {
    for (const malo of [{}, { correo: 'sin-arroba' }, { correo: ['a@b.co'] }, { correo: { $ne: null } }, null]) {
      await assert.rejects(passwords.solicitarRecuperacion(malo), (e) => e.statusCode === 400);
    }
  });

  it('guarda SOLO el SHA-256 del secreto; el secreto va en el correo (fragmento #) y expira en 20 min', async () => {
    capturarConsola();
    try { await passwords.solicitarRecuperacion({ correo: ' ANA@Correo.com ' }); } finally { restaurarConsola(); }
    await espera();
    assert.equal(enviados.length, 1);
    const token = tokenDelCorreo();
    assert.ok(token, 'el correo debe traer el enlace');
    const [id, secreto] = token.split('.');
    assert.equal(tokens[0].id_token, id);
    assert.equal(tokens[0].token_hash, seguridad.sha256Hex(secreto));
    assert.notEqual(tokens[0].token_hash, secreto);
    assert.equal(tokens[0].minutos, 20);
    assert.ok(enviados[0].text.includes(`https://citas.ejemplo.com/#/restablecer?token=${token}`));
    assert.ok(!fake.consultas.some((c) => c.sql.includes(secreto) || c.params.some((p) => String(p) === secreto)), 'el secreto no debe viajar a la BD');
    assert.ok(!salida.join('\n').includes(secreto), 'el secreto no debe aparecer en logs');
  });

  it('la URL del enlace sale de APP_URL, nunca de la petición (Host header injection)', async () => {
    const guardada = process.env.APP_URL;
    process.env.APP_URL = 'javascript:alert(1)';
    try {
      await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' });
      await espera();
      assert.ok(!enviados.length || !/javascript:/i.test(enviados[0].text), 'no debe usar una URL no http(s)');
      assert.ok(enviados.length === 0 || enviados[0].text.includes('http://localhost:3000'));
    } finally { process.env.APP_URL = guardada; }
  });

  it('al emitir un token nuevo se invalidan los anteriores (solo el último sirve)', async () => {
    await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' }); await espera();
    const primero = tokenDelCorreo();
    await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' }); await espera();
    const segundo = tokenDelCorreo();
    assert.notEqual(primero, segundo);
    assert.ok(tokens[0].usado_en, 'el primero queda invalidado');
    assert.equal(tokens[1].usado_en, null);
    await rechaza(passwords.restablecerPassword({ token: primero, password_nueva: NUEVA }), 400);
    await passwords.restablecerPassword({ token: segundo, password_nueva: NUEVA });
  });

  it('máximo 3 solicitudes por hora por cuenta: la 4.ª no emite token ni correo (y responde igual)', async () => {
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' }));
    await espera();
    assert.equal(tokens.length, 3);
    assert.equal(enviados.length, 3);
    assert.deepEqual(r[3], r[0]);
  });

  it('un error interno no cambia la respuesta ni filtra el mensaje de la BD en logs', async () => {
    fake.cuando(/^SELECT id_usuario, correo FROM usuarios WHERE correo/, () => { throw Object.assign(new Error('password authentication failed for user "postgres" host=10.0.0.5'), { code: '28P01' }); });
    capturarConsola();
    let r;
    try { r = await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' }); } finally { restaurarConsola(); }
    assert.match(r.mensaje, /Si el correo está registrado/);
    assert.ok(!salida.join('\n').includes('postgres') && !salida.join('\n').includes('10.0.0.5'));
  });
});

describe('POST /auth/reset-password (restablecerPassword)', () => {
  const emitir = async () => { await passwords.solicitarRecuperacion({ correo: 'ana@correo.com' }); await espera(); return tokenDelCorreo(); };

  it('éxito: cambia el hash, invalida TODOS los tokens, avisa por correo y NO devuelve token de sesión', async () => {
    const token = await emitir();
    const r = await passwords.restablecerPassword({ token, password_nueva: NUEVA });
    assert.deepEqual(Object.keys(r), ['mensaje']);
    assert.equal(await bcrypt.compare(NUEVA, U.password_hash), true);
    assert.ok(tokens.every((t) => t.usado_en));
    assert.ok(fake.consultas.some((c) => /^UPDATE usuarios SET password_hash.*password_cambiada_en = NOW\(\)/.test(c.sql)));
    await espera();
    assert.equal(enviados.length, 2);
    assert.match(enviados[1].subject, /restablecida/);
  });

  it('UN SOLO USO: el mismo enlace falla la segunda vez', async () => {
    const token = await emitir();
    await passwords.restablecerPassword({ token, password_nueva: NUEVA });
    await rechaza(passwords.restablecerPassword({ token, password_nueva: 'OtraClave2026x' }), 400);
    assert.equal(await bcrypt.compare(NUEVA, U.password_hash), true, 'la segunda contraseña no se aplica');
  });

  it('TODOS los fallos devuelven exactamente el mismo mensaje (no distinguen causa)', async () => {
    const token = await emitir();
    const [id, secreto] = token.split('.');
    const mensajes = new Set();
    const intentar = async (t) => { try { await passwords.restablecerPassword({ token: t, password_nueva: NUEVA }); } catch (e) { assert.equal(e.statusCode, 400); mensajes.add(e.message); } };

    await intentar(`${id}.${'A'.repeat(43)}`);                  // secreto incorrecto
    await intentar(`999999.${secreto}`);                         // id inexistente
    await intentar('basura');                                    // formato inválido
    await intentar(`${id}.${secreto}extra`);                     // formato inválido (largo)
    await intentar('');                                          // vacío
    tokens[0].expira_en = Date.now() - 1000; await intentar(token);   // expirado
    tokens[0].expira_en = Date.now() + 9e5; tokens[0].usado_en = new Date(); await intentar(token);   // usado
    tokens[0].usado_en = null; U.activo = false; await intentar(token);   // cuenta inactiva
    assert.equal(mensajes.size, 1, `mensajes distintos: ${[...mensajes].join(' | ')}`);
    assert.equal(await bcrypt.compare(ACTUAL, U.password_hash), true);
  });

  it('contraseña débil -> 400 y el token NO se consume (el usuario puede reintentar)', async () => {
    const token = await emitir();
    await rechaza(passwords.restablecerPassword({ token, password_nueva: 'debil' }), 400, /no cumple/);
    await rechaza(passwords.restablecerPassword({ token, password_nueva: 'Ana-ana@correo.com-1' }), 400);
    assert.equal(tokens[0].usado_en, null);
    await passwords.restablecerPassword({ token, password_nueva: NUEVA });
  });

  it('cuerpo inválido -> 400 sin tocar la BD', async () => {
    for (const malo of [null, [], 'x', { token: { a: 1 }, password_nueva: NUEVA }, { token: 123, password_nueva: NUEVA }]) {
      fake.consultas.length = 0;
      await assert.rejects(passwords.restablecerPassword(malo), (e) => e.statusCode === 400);
      assert.equal(fake.consultas.length, 0);
    }
  });
});

describe('authenticate: sesiones anteriores al último cambio de contraseña', () => {
  const ejecutar = async (token) => { const req = { headers: { authorization: `Bearer ${token}` } }; let err; await authenticate(req, {}, (e) => { err = e; }); return { req, err }; };
  const ahora = () => Math.floor(Date.now() / 1000);
  const firmar = (iat) => jwt.sign({ sub: 10, rol: 'cliente', iat }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
  const bd = (cambiada) => fake.cuando(/^SELECT id_usuario, nombre, rol, activo, password_cambiada_en FROM usuarios WHERE id_usuario = \$1/, () => ({ rows: [{ id_usuario: 10, nombre: 'Ana', rol: 'cliente', activo: true, password_cambiada_en: cambiada }] }));

  it('un token emitido ANTES del cambio de contraseña se rechaza (401)', async () => {
    bd(new Date());
    const { err } = await ejecutar(firmar(ahora() - 120));
    assert.equal(err.statusCode, 401);
    assert.match(err.message, /sesión ya no es válida/);
  });

  it('un token emitido después del cambio (o en el mismo segundo) se acepta', async () => {
    bd(new Date(Date.now() - 5000));
    assert.equal((await ejecutar(firmar(ahora()))).err, undefined);
    fake.reiniciar();
    bd(new Date());
    assert.equal((await ejecutar(firmar(ahora()))).err, undefined);
  });

  it('cuentas que nunca cambiaron la contraseña (valor inicial de la migración) no se afectan', async () => {
    bd(new Date(0));
    assert.equal((await ejecutar(firmar(ahora() - 86000))).err, undefined);
  });
});
