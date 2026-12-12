'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const bcrypt = require('bcrypt');
const servicios = require('../../src/services/servicioService');
const horarios = require('../../src/services/horarioService');
const usuarios = require('../../src/services/usuarioService');
const notificaciones = require('../../src/services/notificacionService');

const rechaza = (p, codigo, texto) => assert.rejects(p, (e) => {
  assert.equal(e.statusCode, codigo, `esperaba ${codigo}, llegó ${e.statusCode}: ${e.message}`);
  if (texto) assert.match(e.message, texto);
  return true;
});
beforeEach(() => fake.reiniciar());

describe('servicioService', () => {
  const valido = { nombre: 'Consulta general', descripcion: 'Primera atención', duracion_minutos: 30, tarifa: 50000 };

  it('crear valida todos los campos y reporta cada error', async () => {
    try {
      await servicios.crear({ nombre: 'ab', duracion_minutos: 2, tarifa: -5 });
      assert.fail();
    } catch (e) {
      assert.equal(e.statusCode, 400);
      assert.deepEqual(e.detalles.map((d) => d.campo).sort(), ['duracion_minutos', 'nombre', 'tarifa']);
    }
    await rechaza(servicios.crear({ ...valido, duracion_minutos: 500 }), 400);
    await rechaza(servicios.crear({ ...valido, duracion_minutos: 30.5 }), 400);
  });

  it('crear inserta con parámetros y devuelve el servicio', async () => {
    fake.cuando(/^INSERT INTO servicios/, (p) => ({ rows: [{ id_servicio: 1, nombre: p[0], duracion_minutos: p[2], tarifa: p[3] }] }));
    const s = await servicios.crear(valido);
    assert.equal(s.nombre, 'Consulta general');
    assert.deepEqual(fake.consultas.at(-1).params, ['Consulta general', 'Primera atención', 30, 50000]);
  });

  it('nombre duplicado -> 409', async () => {
    fake.cuando(/^INSERT INTO servicios/, () => { throw Object.assign(new Error('dup'), { code: '23505' }); });
    await rechaza(servicios.crear(valido), 409, /nombre/);
  });

  it('actualizar parcial solo toca los campos enviados; sin campos -> 400; inexistente -> 404', async () => {
    fake.cuando(/^UPDATE servicios SET/, () => ({ rows: [] }));
    await rechaza(servicios.actualizar(1, {}), 400);
    await rechaza(servicios.actualizar(1, { tarifa: 70000 }), 404);
    const upd = fake.consultas.find((c) => c.sql.startsWith('UPDATE servicios'));
    assert.match(upd.sql, /SET tarifa = \$2 WHERE/);
    assert.deepEqual(upd.params, [1, 70000]);
  });

  it('desactivar es baja lógica (UPDATE activo = FALSE), no DELETE', async () => {
    fake.cuando(/^UPDATE servicios SET activo = FALSE/, () => ({ rows: [], rowCount: 1 }));
    await servicios.desactivar(1);
    assert.ok(fake.sqls().every((s) => !/DELETE/i.test(s)));
    fake.reiniciar();
    fake.cuando(/^UPDATE servicios SET activo = FALSE/, () => ({ rows: [], rowCount: 0 }));
    await rechaza(servicios.desactivar(99), 404);
  });
});

describe('horarioService', () => {
  const admin = { id: 1, rol: 'administrador' };
  const prof = { id: 2, rol: 'profesional' };
  const prepararCrear = (existentes) => {
    fake.cuando(/FROM usuarios WHERE id_usuario = \$1 AND rol = 'profesional'/, (p) => ({ rows: [{ id_usuario: p[0] }] }));
    fake.cuando(/FROM horarios WHERE id_profesional = \$1 AND dia_semana = \$2/, () => ({ rows: existentes }));
    fake.cuando(/^INSERT INTO horarios/, (p) => ({ rows: [{ id_horario: 7, id_profesional: p[0], dia_semana: p[1], hora_inicio: p[2], hora_fin: p[3], activo: true }] }));
  };

  it('valida día, formato HH:MM y orden de las horas', async () => {
    await rechaza(horarios.crear(admin, { id_profesional: 2, dia_semana: 7, hora_inicio: '08:00', hora_fin: '12:00' }), 400);
    await rechaza(horarios.crear(admin, { id_profesional: 2, dia_semana: 1, hora_inicio: '8:00', hora_fin: '12:00' }), 400);
    await rechaza(horarios.crear(admin, { id_profesional: 2, dia_semana: 1, hora_inicio: '25:00', hora_fin: '26:00' }), 400);
    await rechaza(horarios.crear(admin, { id_profesional: 2, dia_semana: 1, hora_inicio: '12:00', hora_fin: '12:00' }), 400, /posterior/);
  });

  it('rechaza bloques que se solapan con uno existente, permite adyacentes', async () => {
    prepararCrear([{ hora_inicio: '08:00:00', hora_fin: '12:00:00' }]);
    await rechaza(horarios.crear(admin, { id_profesional: 2, dia_semana: 1, hora_inicio: '11:00', hora_fin: '13:00' }), 409, /solapa/);
    const ok = await horarios.crear(admin, { id_profesional: 2, dia_semana: 1, hora_inicio: '12:00', hora_fin: '14:00' });
    assert.equal(ok.hora_inicio, '12:00');
  });

  it('un profesional solo gestiona SU horario (ignora id_profesional del body)', async () => {
    prepararCrear([]);
    await horarios.crear(prof, { id_profesional: 3, dia_semana: 2, hora_inicio: '08:00', hora_fin: '10:00' });
    const ins = fake.consultas.find((c) => c.sql.startsWith('INSERT INTO horarios'));
    assert.equal(ins.params[0], 2);
  });

  it('un profesional no puede eliminar el horario de otro (403); inexistente -> 404', async () => {
    fake.cuando(/^SELECT id_profesional FROM horarios WHERE id_horario/, (p) => ({ rows: p[0] === 5 ? [{ id_profesional: 3 }] : [] }));
    await rechaza(horarios.eliminar(prof, 5), 403);
    await rechaza(horarios.eliminar(prof, 6), 404);
  });
});

describe('usuarioService', () => {
  const admin = { id: 1, rol: 'administrador' };

  it('crear exige rol válido, cifra la contraseña y aplica la política de contraseña', async () => {
    const base = { nombre: 'Dr. Nuevo', correo: 'nuevo@chronostur.com', password: 'Profesional1', rol: 'profesional' };
    await rechaza(usuarios.crear({ ...base, rol: 'superadmin' }), 400, /rol/);
    await rechaza(usuarios.crear({ ...base, password: 'debil' }), 400);
    fake.cuando(/^INSERT INTO usuarios/, (p) => ({ rows: [{ id_usuario: 8, nombre: p[0], correo: p[1], rol: p[4] }] }));
    const u = await usuarios.crear(base);
    assert.equal(u.rol, 'profesional');
    const ins = fake.consultas.find((c) => c.sql.startsWith('INSERT INTO usuarios'));
    assert.equal(await bcrypt.compare('Profesional1', ins.params[3]), true);
    assert.notEqual(ins.params[3], 'Profesional1');
  });

  it('el administrador no puede quitarse su rol ni desactivarse a sí mismo', async () => {
    await rechaza(usuarios.actualizar(admin, 1, { rol: 'cliente' }), 409);
    await rechaza(usuarios.actualizar(admin, 1, { activo: false }), 409);
    await rechaza(usuarios.actualizar(admin, 1, { activo: 'false' }), 409);
  });

  it('actualizar valida rol, campos vacíos e inexistentes', async () => {
    await rechaza(usuarios.actualizar(admin, 5, { rol: 'dios' }), 400);
    await rechaza(usuarios.actualizar(admin, 5, {}), 400);
    fake.cuando(/^UPDATE usuarios SET/, () => ({ rows: [] }));
    await rechaza(usuarios.actualizar(admin, 5, { activo: false }), 404);
  });

  it('listar escapa comodines LIKE del buscador y usa parámetros', async () => {
    fake.cuando(/^SELECT id_usuario.* FROM usuarios/, () => ({ rows: [] }));
    await usuarios.listar({ rol: 'cliente', q: '%_ana%' });
    const q = fake.consultas.at(-1);
    assert.deepEqual(q.params, ['cliente', '%ana%']);
    await rechaza(usuarios.listar({ rol: 'x' }), 400);
  });
});

describe('notificacionService', () => {
  it('marcarLeida solo afecta notificaciones del propio usuario (404 si no es suya)', async () => {
    fake.cuando(/^UPDATE notificaciones SET leida = TRUE WHERE id_notificacion = \$1 AND id_usuario = \$2/, (p) => ({ rows: [], rowCount: p[1] === 4 ? 1 : 0 }));
    await notificaciones.marcarLeida(10, 4);
    await rechaza(notificaciones.marcarLeida(10, 99), 404);
  });

  it('generarRecordatorios es idempotente: crea uno por cita sin recordatorio previo y confirma la transacción', async () => {
    const citas = [
      { id_cita: 1, id_cliente: 4, fecha_inicio: new Date(Date.now() + 5 * 3600000), servicio: 'Consulta', profesional: 'Dra. Ríos' },
      { id_cita: 2, id_cliente: 5, fecha_inicio: new Date(Date.now() + 9 * 3600000), servicio: 'Seguimiento', profesional: 'Ing. Mejía' },
    ];
    fake.cuando(/NOT EXISTS \( SELECT 1 FROM notificaciones n/, () => ({ rows: citas }));
    fake.cuando(/^INSERT INTO notificaciones/, () => ({ rows: [] }));
    assert.equal(await notificaciones.generarRecordatorios(), 2);
    const inserts = fake.consultas.filter((c) => c.sql.startsWith('INSERT INTO notificaciones'));
    assert.deepEqual(inserts.map((i) => i.params[2]), ['recordatorio', 'recordatorio']);
    assert.deepEqual(fake.sqls().filter((s) => /^(BEGIN|COMMIT)$/.test(s)), ['BEGIN', 'COMMIT']);
  });
});
