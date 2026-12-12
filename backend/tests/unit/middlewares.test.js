'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const authorize = require('../../src/middlewares/authorize');
const { notFound, errorHandler } = require('../../src/middlewares/errorHandler');
const AppError = require('../../src/utils/AppError');

const respuestaFalsa = () => ({
  codigo: null, cuerpo: null,
  status(c) { this.codigo = c; return this; },
  json(j) { this.cuerpo = j; return this; },
});

describe('authorize (control de acceso por rol)', () => {
  const ejecutar = (roles, usuario) => { let err; authorize(...roles)({ usuario }, {}, (e) => { err = e; }); return err; };

  it('permite el rol autorizado', () => {
    assert.equal(ejecutar(['administrador', 'profesional'], { rol: 'profesional' }), undefined);
  });
  it('deniega con 403 a un rol no autorizado', () => {
    const e = ejecutar(['administrador'], { rol: 'cliente' });
    assert.equal(e.statusCode, 403);
  });
  it('devuelve 401 si no hay usuario autenticado', () => {
    assert.equal(ejecutar(['administrador'], undefined).statusCode, 401);
  });
  it('no confunde roles parecidos', () => {
    assert.equal(ejecutar(['administrador'], { rol: 'Administrador' }).statusCode, 403);
    assert.equal(ejecutar(['administrador'], { rol: 'administrador ' }).statusCode, 403);
  });
});

describe('errorHandler', () => {
  const entorno = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = entorno; });
  const silenciar = (fn) => { const orig = console.error; console.error = () => {}; try { return fn(); } finally { console.error = orig; } };

  it('responde con el código y mensaje de un AppError, incluyendo detalles', () => {
    const res = respuestaFalsa();
    errorHandler(new AppError('Datos inválidos.', 400, [{ campo: 'x' }]), {}, res, () => {});
    assert.equal(res.codigo, 400);
    assert.deepEqual(res.cuerpo, { error: 'Datos inválidos.', detalles: [{ campo: 'x' }] });
  });

  it('JSON mal formado -> 400; cuerpo demasiado grande -> 413', () => {
    let res = respuestaFalsa();
    errorHandler({ type: 'entity.parse.failed' }, {}, res, () => {});
    assert.equal(res.codigo, 400);
    res = respuestaFalsa();
    errorHandler({ type: 'entity.too.large' }, {}, res, () => {});
    assert.equal(res.codigo, 413);
  });

  it('en producción un error inesperado NO revela detalles internos', () => {
    process.env.NODE_ENV = 'production';
    const res = respuestaFalsa();
    silenciar(() => errorHandler(new Error('password authentication failed for user "postgres"'), {}, res, () => {}));
    assert.equal(res.codigo, 500);
    assert.deepEqual(res.cuerpo, { error: 'Error interno del servidor.' });
  });

  it('en desarrollo incluye el campo debug para facilitar la depuración', () => {
    process.env.NODE_ENV = 'development';
    const res = respuestaFalsa();
    silenciar(() => errorHandler(new Error('fallo'), {}, res, () => {}));
    assert.equal(res.cuerpo.debug, 'fallo');
  });

  it('notFound responde 404 con el método y la ruta', () => {
    const res = respuestaFalsa();
    notFound({ method: 'GET', originalUrl: '/api/nada' }, res);
    assert.equal(res.codigo, 404);
    assert.match(res.cuerpo.error, /GET \/api\/nada/);
  });
});
