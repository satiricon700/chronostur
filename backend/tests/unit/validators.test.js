'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validarRegistro, validarLogin, limpiar } = require('../../src/utils/validators');
const { entero, textoOpcional, booleano } = require('../../src/utils/parametros');

const valido = { nombre: 'Ana Pérez', correo: 'ana@correo.com', telefono: '3001234567', password: 'Clave1234' };
const camposConError = (fn) => { try { fn(); } catch (e) { return (e.detalles || []).map((d) => d.campo); } return null; };

describe('validarRegistro', () => {
  it('normaliza: recorta espacios y pone el correo en minúsculas', () => {
    const d = validarRegistro({ ...valido, nombre: '  Ana Pérez  ', correo: ' ANA@Correo.COM ' });
    assert.equal(d.nombre, 'Ana Pérez');
    assert.equal(d.correo, 'ana@correo.com');
  });

  it('el teléfono es opcional', () => {
    assert.equal(validarRegistro({ ...valido, telefono: undefined }).telefono, '');
  });

  it('reporta TODOS los campos inválidos a la vez con código 400', () => {
    try {
      validarRegistro({ nombre: 'A', correo: 'x', telefono: 'abc', password: '123' });
      assert.fail('debió lanzar');
    } catch (e) {
      assert.equal(e.statusCode, 400);
      assert.deepEqual(e.detalles.map((d) => d.campo).sort(), ['correo', 'nombre', 'password', 'telefono']);
    }
  });

  it('política de contraseña: mayúscula, minúscula, número y 8-72 caracteres', () => {
    for (const mala of ['corta1A', 'sinmayuscula1', 'SINMINUSCULA1', 'SinNumeros', `Aa1${'x'.repeat(70)}`, '']) {
      assert.deepEqual(camposConError(() => validarRegistro({ ...valido, password: mala })), ['password'], `aceptó: ${mala}`);
    }
    assert.equal(camposConError(() => validarRegistro({ ...valido, password: 'Aa1xxxxx' })), null);
  });

  it('rechaza correos mal formados', () => {
    for (const malo of ['sin-arroba', 'a@b', '@correo.com', 'a b@correo.com', `${'a'.repeat(150)}@correo.com`]) {
      assert.deepEqual(camposConError(() => validarRegistro({ ...valido, correo: malo })), ['correo'], malo);
    }
  });

  it('no se deja engañar por tipos no string (arreglos/objetos en el body)', () => {
    assert.ok(camposConError(() => validarRegistro({ nombre: ['Ana'], correo: { a: 1 }, password: 12345678 })).includes('nombre'));
  });

  it('ignora cualquier campo "rol" enviado por el cliente (no forma parte del resultado)', () => {
    const d = validarRegistro({ ...valido, rol: 'administrador' });
    assert.equal(Object.prototype.hasOwnProperty.call(d, 'rol'), false);
  });

  it('elimina caracteres de control del nombre', () => {
    assert.equal(validarRegistro({ ...valido, nombre: 'An\u0000a\u0007 Pérez' }).nombre, 'Ana Pérez');
  });
});

describe('validarLogin', () => {
  it('exige correo y contraseña', () => {
    assert.throws(() => validarLogin({}), (e) => e.statusCode === 400);
    assert.throws(() => validarLogin({ correo: 'a@b.co' }), (e) => e.statusCode === 400);
    assert.throws(() => validarLogin(undefined), (e) => e.statusCode === 400);
  });
  it('normaliza el correo y no altera la contraseña', () => {
    assert.deepEqual(validarLogin({ correo: ' A@B.co ', password: ' con espacios ' }), { correo: 'a@b.co', password: ' con espacios ' });
  });
});

describe('limpiar', () => {
  it('devuelve cadena vacía para valores no string', () => {
    assert.equal(limpiar(null), '');
    assert.equal(limpiar(42), '');
    assert.equal(limpiar({}), '');
  });
});

describe('parametros', () => {
  it('entero acepta enteros positivos y cadenas numéricas', () => {
    assert.equal(entero(5, 'x'), 5);
    assert.equal(entero('12', 'x'), 12);
    assert.equal(entero(' 7 ', 'x'), 7);
  });
  it('entero rechaza cero, negativos, decimales, texto y desbordes', () => {
    for (const malo of [0, -1, 1.5, '1.5', 'abc', '', null, undefined, [], {}, 2147483648, '1; DROP TABLE citas']) {
      assert.throws(() => entero(malo, 'id'), (e) => e.statusCode === 400, `aceptó ${JSON.stringify(malo)}`);
    }
  });
  it('textoOpcional: vacío -> null; respeta el máximo', () => {
    assert.equal(textoOpcional(undefined, 10, 'n'), null);
    assert.equal(textoOpcional('', 10, 'n'), null);
    assert.equal(textoOpcional('  hola  ', 10, 'n'), 'hola');
    assert.throws(() => textoOpcional('x'.repeat(11), 10, 'n'), (e) => e.statusCode === 400);
  });
  it('booleano acepta true/false y sus cadenas; rechaza lo demás', () => {
    assert.equal(booleano(true, 'a'), true);
    assert.equal(booleano('false', 'a'), false);
    assert.throws(() => booleano('si', 'a'), (e) => e.statusCode === 400);
  });
});
