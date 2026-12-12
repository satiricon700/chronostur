'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const bcrypt = require('bcrypt');
const { main } = require('../../database/init');

const silenciar = async (fn) => {
  const log = console.log; const err = console.error;
  const salida = { log: [], error: [] };
  console.log = (...a) => salida.log.push(a.join(' '));
  console.error = (...a) => salida.error.push(a.join(' '));
  try { await fn(); } finally { console.log = log; console.error = err; }
  return salida;
};
const preparar = ({ tabla = null, usuarios = 0 } = {}) => {
  fake.cuando(/to_regclass\('public\.usuarios'\)/, () => ({ rows: [{ tabla }] }));
  fake.cuando(/^SELECT COUNT\(\*\)::int AS total FROM usuarios/, () => ({ rows: [{ total: usuarios }] }));
  fake.cuando(/DROP TABLE IF EXISTS/, () => ({ rows: [] }));
  fake.cuando(/^UPDATE usuarios SET password_hash/, () => ({ rows: [], rowCount: 4 }));
};

describe('database/init.js (inicialización protegida)', () => {
  beforeEach(() => { fake.reiniciar(); process.exitCode = 0; });
  afterEach(() => { process.exitCode = 0; });

  it('base vacía: ejecuta schema.sql y aplica un hash bcrypt real (no la clave en claro)', async () => {
    preparar();
    await silenciar(() => main({ argv: ['node', 'init.js'], env: { SEED_PASSWORD: 'ClaveSemilla2026', BCRYPT_ROUNDS: '4' } }));
    assert.equal(process.exitCode, 0);
    assert.ok(fake.sqls().some((s) => s.includes('DROP TABLE IF EXISTS')), 'debe ejecutar el esquema');
    const upd = fake.consultas.find((c) => c.sql.startsWith('UPDATE usuarios SET password_hash'));
    assert.notEqual(upd.params[0], 'ClaveSemilla2026');
    assert.equal(await bcrypt.compare('ClaveSemilla2026', upd.params[0]), true);
    assert.equal(fake.poolCerrado, true, 'cierra la conexión al terminar');
  });

  it('base con usuarios y sin --force: NO ejecuta schema.sql (no borra datos) y sale con error', async () => {
    preparar({ tabla: 'usuarios', usuarios: 7 });
    const salida = await silenciar(() => main({ argv: ['node', 'init.js'], env: { BCRYPT_ROUNDS: '4' } }));
    assert.equal(process.exitCode, 1);
    assert.ok(!fake.sqls().some((s) => s.includes('DROP TABLE')), 'no debe borrar nada');
    assert.match(salida.error.join('\n'), /7 usuarios/);
    assert.equal(fake.poolCerrado, true);
  });

  it('con --force reinicia aunque haya usuarios', async () => {
    preparar({ tabla: 'usuarios', usuarios: 7 });
    await silenciar(() => main({ argv: ['node', 'init.js', '--force'], env: { BCRYPT_ROUNDS: '4' } }));
    assert.equal(process.exitCode, 0);
    assert.ok(fake.sqls().some((s) => s.includes('DROP TABLE')));
  });

  it('tabla existente pero vacía: se puede inicializar sin --force', async () => {
    preparar({ tabla: 'usuarios', usuarios: 0 });
    await silenciar(() => main({ argv: ['node', 'init.js'], env: { BCRYPT_ROUNDS: '4' } }));
    assert.equal(process.exitCode, 0);
  });

  it('PRODUCCIÓN sin SEED_PASSWORD (o débil) aborta ANTES de tocar la base de datos', async () => {
    preparar();
    for (const env of [{ NODE_ENV: 'production' }, { NODE_ENV: 'production', SEED_PASSWORD: '' }, { NODE_ENV: 'production', SEED_PASSWORD: 'corta123' }]) {
      fake.reiniciar(); preparar(); process.exitCode = 0;
      const salida = await silenciar(() => main({ argv: ['node', 'init.js'], env }));
      assert.equal(process.exitCode, 1, JSON.stringify(env));
      assert.equal(fake.consultas.length, 0, 'no debe hacer ninguna consulta');
      assert.match(salida.error.join(' '), /SEED_PASSWORD/);
    }
  });

  it('producción con SEED_PASSWORD fuerte funciona y NO imprime la contraseña en consola', async () => {
    preparar();
    const clave = 'UnaClaveMuyFuerte-2026';
    const salida = await silenciar(() => main({ argv: ['node', 'init.js'], env: { NODE_ENV: 'production', SEED_PASSWORD: clave, BCRYPT_ROUNDS: '4' } }));
    assert.equal(process.exitCode, 0);
    assert.ok(!salida.log.join('\n').includes(clave), 'la contraseña no debe aparecer en los registros');
  });

  it('en desarrollo sin SEED_PASSWORD usa la clave de demostración documentada', async () => {
    preparar();
    await silenciar(() => main({ argv: ['node', 'init.js'], env: { BCRYPT_ROUNDS: '4' } }));
    const upd = fake.consultas.find((c) => c.sql.startsWith('UPDATE usuarios SET password_hash'));
    assert.equal(await bcrypt.compare('Chronostur2026*', upd.params[0]), true);
  });
});
