'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const perfil = require('../../src/services/perfilService');

const cliente = { id: 4, rol: 'cliente', nombre: 'Laura' };
const profesional = { id: 2, rol: 'profesional', nombre: 'Dra. Ríos' };
const admin = { id: 1, rol: 'administrador', nombre: 'Admin' };

const filaBD = (extra = {}) => ({
  id_usuario: 4, nombre: 'Laura Gómez', correo: 'laura@correo.com', telefono: '3001234567', rol: 'cliente',
  especialidad: 'Asesoría', direccion: 'Calle 1 # 2-3', ciudad: 'Barbosa', fecha_nacimiento: '1995-05-17',
  biografia: 'Bio', titulo_profesional: 'Abogada', cargo: 'Gerente', acepta_correos: true,
  creado_en: new Date(), actualizado_en: new Date(), password_hash: '$2b$10$NO-DEBE-SALIR', ...extra,
});
const rechaza = (promesa, codigo) => assert.rejects(promesa, (e) => { assert.equal(e.statusCode, codigo, e.message); return true; });
const updates = () => fake.consultas.filter((c) => c.sql.startsWith('UPDATE usuarios'));

beforeEach(() => {
  fake.reiniciar();
  fake.cuando(/^SELECT id_usuario, nombre, correo.* FROM usuarios WHERE id_usuario = \$1 AND activo = TRUE/, () => ({ rows: [filaBD()] }));
  fake.cuando(/^UPDATE usuarios SET .* RETURNING/, () => ({ rows: [filaBD()] }));
});

describe('GET /usuarios/me (perfilService.obtener)', () => {
  it('devuelve únicamente los campos visibles del rol y jamás datos sensibles', async () => {
    const c = await perfil.obtener(cliente);
    assert.deepEqual(Object.keys(c).sort(), ['acepta_correos', 'actualizado_en', 'ciudad', 'correo', 'creado_en', 'direccion',
      'fecha_nacimiento', 'id_usuario', 'nombre', 'rol', 'telefono'].sort());
    assert.ok(!('password_hash' in c) && !('cargo' in c) && !('biografia' in c));
    assert.ok(!JSON.stringify(c).includes('NO-DEBE-SALIR'));

    const p = await perfil.obtener(profesional);
    assert.ok('biografia' in p && 'titulo_profesional' in p && 'especialidad' in p && !('direccion' in p) && !('cargo' in p));
    const a = await perfil.obtener(admin);
    assert.ok('cargo' in a && !('direccion' in a) && !('biografia' in a));
  });

  it('la identidad sale del usuario autenticado (parámetro $1) y la consulta usa lista fija de columnas', async () => {
    await perfil.obtener(profesional);
    const q = fake.consultas.at(-1);
    assert.deepEqual(q.params, [2]);
    assert.ok(!/SELECT \*/i.test(q.sql));
    assert.ok(!/password|token|reset/i.test(q.sql), 'la consulta no debe tocar columnas sensibles');
  });

  it('usuario inexistente/inactivo -> 404; rol desconocido -> 403', async () => {
    fake.cuando(/^SELECT id_usuario, nombre, correo/, () => ({ rows: [] }));
    await rechaza(perfil.obtener(cliente), 404);
    await rechaza(perfil.obtener({ id: 1, rol: 'superusuario' }), 403);
  });
});

describe('PATCH /usuarios/me (perfilService.actualizar): whitelist por rol', () => {
  it('cliente: actualiza sus campos con UPDATE parametrizado y actualizado_en = NOW()', async () => {
    await perfil.actualizar(cliente, { nombre: '  Laura G. ', telefono: '3109998877', direccion: 'Carrera 7', ciudad: 'Medellín', fecha_nacimiento: '1990-01-31', acepta_correos: false });
    const u = updates()[0];
    assert.match(u.sql, /^UPDATE usuarios SET nombre = \$2, telefono = \$3, direccion = \$4, ciudad = \$5, fecha_nacimiento = \$6, acepta_correos = \$7, actualizado_en = NOW\(\) WHERE id_usuario = \$1 AND activo = TRUE RETURNING/);
    assert.deepEqual(u.params, [4, 'Laura G.', '3109998877', 'Carrera 7', 'Medellín', '1990-01-31', false]);
  });

  it('profesional y administrador solo pueden editar los campos de su rol', async () => {
    await perfil.actualizar(profesional, { especialidad: 'Asesoría', titulo_profesional: 'Ing.', biografia: 'Texto' });
    assert.match(updates()[0].sql, /SET especialidad = \$2, titulo_profesional = \$3, biografia = \$4,/);
    fake.consultas.length = 0;
    await perfil.actualizar(admin, { cargo: 'Coordinador' });
    assert.deepEqual(updates()[0].params, [1, 'Coordinador']);
  });

  it('un campo de OTRO rol se rechaza con 400 (sin ejecutar UPDATE)', async () => {
    await rechaza(perfil.actualizar(cliente, { cargo: 'Gerente' }), 400);
    await rechaza(perfil.actualizar(cliente, { biografia: 'x' }), 400);
    await rechaza(perfil.actualizar(profesional, { direccion: 'x' }), 400);
    await rechaza(perfil.actualizar(admin, { especialidad: 'x' }), 400);
    assert.equal(updates().length, 0);
  });

  it('ESCALADA: rol, id_usuario, activo, correo, hash y demás campos sensibles se RECHAZAN con 400', async () => {
    const sensibles = ['rol', 'id_usuario', 'id', 'activo', 'correo', 'password', 'password_hash', 'password_cambiada_en',
      'creado_en', 'actualizado_en', 'token', 'is_admin', 'permisos'];
    for (const campo of sensibles) {
      for (const actor of [cliente, profesional, admin]) {
        await assert.rejects(perfil.actualizar(actor, { nombre: 'Nombre Válido', [campo]: 'administrador' }), (e) => {
          assert.equal(e.statusCode, 400, `${actor.rol} / ${campo}`);
          assert.ok(e.detalles.some((d) => d.campo === campo));
          return true;
        });
      }
    }
    assert.equal(updates().length, 0, 'jamás debe llegar un UPDATE a la base de datos');
  });

  it('prototype pollution: la clave "__proto__" del JSON se rechaza y no contamina Object', async () => {
    const malicioso = JSON.parse('{"__proto__":{"rol":"administrador"},"nombre":"Nombre Válido"}');
    await rechaza(perfil.actualizar(cliente, malicioso), 400);
    assert.equal({}.rol, undefined);
    await rechaza(perfil.actualizar(cliente, JSON.parse('{"constructor":{"prototype":{"rol":"x"}}}')), 400);
    assert.equal(updates().length, 0);
  });

  it('el rol se toma del actor autenticado: un body con rol="administrador" no cambia los campos permitidos', async () => {
    await rechaza(perfil.actualizar(cliente, { rol: 'administrador', cargo: 'Gerente' }), 400);
  });

  it('cuerpo vacío, arreglo, cadena o null -> 400', async () => {
    for (const malo of [{}, [], [{ nombre: 'x' }], 'nombre', null, 42, undefined]) {
      await assert.rejects(perfil.actualizar(cliente, malo), (e) => e.statusCode === 400, JSON.stringify(malo));
    }
  });
});

describe('PATCH /usuarios/me: validación de entradas', () => {
  const campoInvalido = async (actor, body) => {
    try { await perfil.actualizar(actor, body); } catch (e) { return e.detalles ? e.detalles.map((d) => d.campo) : null; }
    return null;
  };

  it('nombre: obligatorio, 3-100 caracteres', async () => {
    assert.deepEqual(await campoInvalido(cliente, { nombre: 'ab' }), ['nombre']);
    assert.deepEqual(await campoInvalido(cliente, { nombre: '' }), ['nombre']);
    assert.deepEqual(await campoInvalido(cliente, { nombre: 'x'.repeat(101) }), ['nombre']);
    assert.deepEqual(await campoInvalido(cliente, { nombre: null }), ['nombre']);
  });

  it('teléfono, fecha y booleano con formato incorrecto', async () => {
    assert.deepEqual(await campoInvalido(cliente, { telefono: 'abc' }), ['telefono']);
    assert.deepEqual(await campoInvalido(cliente, { fecha_nacimiento: '31/01/1990' }), ['fecha_nacimiento']);
    assert.deepEqual(await campoInvalido(cliente, { fecha_nacimiento: '2026-02-30' }), ['fecha_nacimiento']);
    assert.deepEqual(await campoInvalido(cliente, { fecha_nacimiento: '1850-01-01' }), ['fecha_nacimiento']);
    assert.deepEqual(await campoInvalido(cliente, { fecha_nacimiento: '2999-01-01' }), ['fecha_nacimiento']);
    assert.deepEqual(await campoInvalido(cliente, { acepta_correos: 'true' }), ['acepta_correos']);
    assert.deepEqual(await campoInvalido(cliente, { acepta_correos: 1 }), ['acepta_correos']);
  });

  it('reporta TODOS los campos inválidos a la vez', async () => {
    assert.deepEqual((await campoInvalido(cliente, { nombre: 'a', telefono: 'x', direccion: 'y'.repeat(201) })).sort(), ['direccion', 'nombre', 'telefono']);
  });

  it('tipos no string (objeto, arreglo, número) se rechazan', async () => {
    for (const valor of [{ a: 1 }, ['x'], 12345, true]) {
      assert.deepEqual(await campoInvalido(cliente, { direccion: valor }), ['direccion'], JSON.stringify(valor));
    }
  });

  it('rechaza los caracteres < y > (defensa en profundidad contra HTML/XSS almacenado)', async () => {
    assert.deepEqual(await campoInvalido(cliente, { ciudad: '<img src=x onerror=alert(1)>' }), ['ciudad']);
    assert.deepEqual(await campoInvalido(profesional, { biografia: 'hola <script>' }), ['biografia']);
    assert.deepEqual(await campoInvalido(cliente, { nombre: 'Ana <b>' }), ['nombre']);
  });

  it('cadena vacía en un campo opcional lo borra (NULL)', async () => {
    await perfil.actualizar(cliente, { direccion: '', ciudad: '   ', fecha_nacimiento: '', telefono: '' });
    assert.deepEqual(updates()[0].params, [4, null, null, null, null]);
  });
});

describe('PATCH /usuarios/me: inyección SQL', () => {
  const ataques = ["Robert'); DROP TABLE usuarios;--", "' OR '1'='1", '1; UPDATE usuarios SET rol=\'administrador\'', '"; DELETE FROM citas; --'];

  it('el texto malicioso viaja SOLO como parámetro: nunca aparece dentro del SQL', async () => {
    for (const ataque of ataques) {
      fake.consultas.length = 0;
      await perfil.actualizar(cliente, { nombre: `${ataque} Perez`, direccion: ataque });
      const u = updates()[0];
      assert.ok(!u.sql.includes('DROP') && !u.sql.includes('OR \'1\'') && !u.sql.includes('DELETE') && !u.sql.includes("rol='administrador'"), u.sql);
      assert.ok(u.params.includes(ataque), 'el valor debe ir como parámetro');
      assert.match(u.sql, /^UPDATE usuarios SET nombre = \$2, direccion = \$3, actualizado_en = NOW\(\) WHERE id_usuario = \$1 AND activo = TRUE RETURNING/);
    }
  });

  it('las claves del body NUNCA se usan como identificadores SQL (claves con SQL se rechazan)', async () => {
    for (const clave of ["nombre = 'x', rol", 'rol = \'administrador\' --', 'nombre; DROP TABLE usuarios', '"nombre"']) {
      await rechaza(perfil.actualizar(cliente, { [clave]: 'x' }), 400);
    }
    assert.equal(updates().length, 0);
  });

  it('el actor.id es un parámetro numérico: no se interpola', async () => {
    await perfil.actualizar({ id: 4, rol: 'cliente' }, { nombre: 'Laura Gómez' });
    assert.equal(updates()[0].params[0], 4);
    assert.ok(!/\b4\b/.test(updates()[0].sql.replace(/\$\d+/g, '')), 'el id no debe aparecer literal en el SQL');
  });

  it('usuario inexistente al actualizar -> 404', async () => {
    fake.cuando(/^UPDATE usuarios SET .* RETURNING/, () => ({ rows: [] }));
    await rechaza(perfil.actualizar(cliente, { nombre: 'Laura Gómez' }), 404);
  });
});
