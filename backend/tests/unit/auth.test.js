'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const authService = require('../../src/services/authService');
const authenticate = require('../../src/middlewares/authenticate');

const CLAVE = 'Clave1234';
const usuarioBD = (extra = {}) => ({
  id_usuario: 10, nombre: 'Ana Pérez', correo: 'ana@correo.com', telefono: '300', rol: 'cliente',
  especialidad: null, activo: true, password_hash: bcrypt.hashSync(CLAVE, 4), ...extra,
});

describe('authService.registrar', () => {
  beforeEach(() => fake.reiniciar());

  it('crea SIEMPRE un usuario con rol cliente y guarda la contraseña cifrada (nunca en texto plano)', async () => {
    fake.cuando(/^INSERT INTO usuarios/, (p) => ({ rows: [usuarioBD({ nombre: p[0], correo: p[1], password_hash: p[3] })] }));
    const r = await authService.registrar({ nombre: 'Ana Pérez', correo: 'ana@correo.com', telefono: '300', password: CLAVE });

    const insert = fake.consultas.find((c) => c.sql.startsWith('INSERT INTO usuarios'));
    assert.match(insert.sql, /'cliente'/, 'el rol debe fijarse en el SQL, no venir del cliente');
    assert.notEqual(insert.params[3], CLAVE, 'la contraseña no debe guardarse en texto plano');
    assert.equal(await bcrypt.compare(CLAVE, insert.params[3]), true, 'el hash debe corresponder a la contraseña');
    assert.equal(r.usuario.rol, 'cliente');
    assert.equal(Object.prototype.hasOwnProperty.call(r.usuario, 'password_hash'), false, 'no se expone el hash');
    assert.ok(r.token);
  });

  it('el token emitido contiene id y rol y es verificable con el secreto', async () => {
    fake.cuando(/^INSERT INTO usuarios/, () => ({ rows: [usuarioBD()] }));
    const { token } = await authService.registrar({ nombre: 'Ana Pérez', correo: 'ana@correo.com', password: CLAVE });
    const p = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    assert.equal(p.sub, 10);
    assert.equal(p.rol, 'cliente');
    assert.ok(p.exp > Date.now() / 1000, 'el token debe tener expiración futura');
  });

  it('correo duplicado -> 409', async () => {
    fake.cuando(/^INSERT INTO usuarios/, () => { throw Object.assign(new Error('duplicate key'), { code: '23505' }); });
    await assert.rejects(authService.registrar({ nombre: 'Ana', correo: 'a@b.co', password: CLAVE }), (e) => e.statusCode === 409);
  });

  it('un error de base de datos distinto NO se enmascara como 409', async () => {
    fake.cuando(/^INSERT INTO usuarios/, () => { throw Object.assign(new Error('conexión perdida'), { code: '08006' }); });
    await assert.rejects(authService.registrar({ nombre: 'Ana', correo: 'a@b.co', password: CLAVE }), /conexión perdida/);
  });
});

describe('authService.iniciarSesion', () => {
  beforeEach(() => fake.reiniciar());
  const buscar = (u) => fake.cuando(/FROM usuarios WHERE correo = \$1/, () => ({ rows: u ? [u] : [] }));

  it('credenciales correctas -> usuario público + token', async () => {
    buscar(usuarioBD());
    const r = await authService.iniciarSesion({ correo: 'ana@correo.com', password: CLAVE });
    assert.equal(r.usuario.correo, 'ana@correo.com');
    assert.equal('password_hash' in r.usuario, false);
    assert.ok(r.token);
  });

  it('contraseña incorrecta -> 401 "Credenciales incorrectas."', async () => {
    buscar(usuarioBD());
    await assert.rejects(authService.iniciarSesion({ correo: 'ana@correo.com', password: 'Otra12345' }),
      (e) => e.statusCode === 401 && e.message === 'Credenciales incorrectas.');
  });

  it('correo inexistente -> MISMO 401 y mensaje (no permite enumerar usuarios)', async () => {
    buscar(null);
    await assert.rejects(authService.iniciarSesion({ correo: 'nadie@correo.com', password: CLAVE }),
      (e) => e.statusCode === 401 && e.message === 'Credenciales incorrectas.');
  });

  it('correo inexistente: igualmente se ejecuta UNA comparación bcrypt con un hash bien formado (iguala tiempos)', async () => {
    buscar(null);
    const original = bcrypt.compare;
    const llamadas = [];
    bcrypt.compare = async (...args) => { llamadas.push(args); return original.apply(bcrypt, args); };
    try {
      await assert.rejects(authService.iniciarSesion({ correo: 'nadie@correo.com', password: CLAVE }), (e) => e.statusCode === 401);
    } finally { bcrypt.compare = original; }
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0][0], CLAVE);
    assert.ok(typeof llamadas[0][1] === 'string' && llamadas[0][1].startsWith('$') && llamadas[0][1].length >= 20);
  });

  it('cuenta desactivada -> 403 (solo si la contraseña es correcta)', async () => {
    buscar(usuarioBD({ activo: false }));
    await assert.rejects(authService.iniciarSesion({ correo: 'ana@correo.com', password: CLAVE }), (e) => e.statusCode === 403);
    await assert.rejects(authService.iniciarSesion({ correo: 'ana@correo.com', password: 'Otra12345' }), (e) => e.statusCode === 401);
  });
});

describe('authService.obtenerPerfil', () => {
  beforeEach(() => fake.reiniciar());
  it('devuelve el perfil o 404', async () => {
    fake.cuando(/FROM usuarios WHERE id_usuario = \$1 AND activo/, (p) => ({ rows: p[0] === 10 ? [usuarioBD()] : [] }));
    assert.equal((await authService.obtenerPerfil(10)).correo, 'ana@correo.com');
    await assert.rejects(authService.obtenerPerfil(99), (e) => e.statusCode === 404);
  });
});

describe('middleware authenticate', () => {
  beforeEach(() => fake.reiniciar());
  const firmar = (payload = { sub: 10, rol: 'cliente' }, opciones = { algorithm: 'HS256', expiresIn: '1h' }, secreto = process.env.JWT_SECRET) =>
    jwt.sign(payload, secreto, opciones);
  const ejecutar = async (cabecera) => {
    const req = { headers: cabecera === undefined ? {} : { authorization: cabecera } };
    let err;
    await authenticate(req, {}, (e) => { err = e; });
    return { req, err };
  };
  const bdUsuario = (u) => fake.cuando(/FROM usuarios WHERE id_usuario = \$1/, () => ({ rows: u ? [u] : [] }));

  it('sin cabecera Authorization -> 401', async () => {
    assert.equal((await ejecutar()).err.statusCode, 401);
  });

  it('esquema distinto de Bearer -> 401', async () => {
    assert.equal((await ejecutar(`Basic ${firmar()}`)).err.statusCode, 401);
  });

  it('token manipulado o firmado con otro secreto -> 401 "Token inválido."', async () => {
    const e1 = (await ejecutar(`Bearer ${firmar({ sub: 10 }, undefined, 'otro-secreto-distinto-de-32-caracteres!!')}`)).err;
    assert.equal(e1.statusCode, 401);
    assert.equal(e1.message, 'Token inválido.');
    assert.equal((await ejecutar('Bearer abc.def.ghi')).err.statusCode, 401);
  });

  it('token sin firma (alg "none") es rechazado', async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const sinFirma = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: 1, rol: 'administrador' })}.`;
    assert.equal((await ejecutar(`Bearer ${sinFirma}`)).err.statusCode, 401);
  });

  it('token vencido -> 401 con mensaje de sesión expirada', async () => {
    const vencido = firmar({ sub: 10, rol: 'cliente' }, { algorithm: 'HS256', expiresIn: -60 });
    const { err } = await ejecutar(`Bearer ${vencido}`);
    assert.equal(err.statusCode, 401);
    assert.match(err.message, /expirado/);
  });

  it('usuario desactivado o inexistente aunque el token sea válido -> 401', async () => {
    bdUsuario({ id_usuario: 10, nombre: 'Ana', rol: 'cliente', activo: false });
    assert.equal((await ejecutar(`Bearer ${firmar()}`)).err.statusCode, 401);
    fake.reiniciar();
    bdUsuario(null);
    assert.equal((await ejecutar(`Bearer ${firmar()}`)).err.statusCode, 401);
  });

  it('token válido -> req.usuario con el ROL VIGENTE de la BD (no el del token)', async () => {
    bdUsuario({ id_usuario: 10, nombre: 'Ana', rol: 'cliente', activo: true });
    const tokenEscalado = firmar({ sub: 10, rol: 'administrador' });
    const { req, err } = await ejecutar(`Bearer ${tokenEscalado}`);
    assert.equal(err, undefined);
    assert.deepEqual(req.usuario, { id: 10, rol: 'cliente', nombre: 'Ana' });
  });
});
