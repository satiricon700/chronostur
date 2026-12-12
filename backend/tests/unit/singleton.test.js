'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { instalarDobles } = require('../helpers/doubles');
const fake = instalarDobles();
const Manager = require('../../src/config/PostgreSQLConnectionManager');

describe('PostgreSQLConnectionManager (patrón Singleton)', () => {
  beforeEach(() => fake.reiniciar());

  it('getInstance devuelve SIEMPRE la misma instancia', () => {
    const a = Manager.getInstance();
    const b = Manager.getInstance();
    assert.equal(a, b);
  });

  it('el constructor directo está prohibido cuando ya existe la instancia', () => {
    Manager.getInstance();
    assert.throws(() => new Manager(), /Singleton/);
  });

  it('query delega en el pool con parámetros (consultas parametrizadas)', async () => {
    fake.cuando(/^SELECT \$1::int AS n/, (p) => ({ rows: [{ n: p[0] }] }));
    const { rows } = await Manager.getInstance().query('SELECT $1::int AS n', [7]);
    assert.equal(rows[0].n, 7);
    assert.deepEqual(fake.consultas.at(-1).params, [7]);
  });

  it('transaction hace COMMIT y libera el cliente cuando todo sale bien', async () => {
    fake.cuando(/^SELECT 1/, () => ({ rows: [{ ok: 1 }] }));
    const r = await Manager.getInstance().transaction(async (c) => (await c.query('SELECT 1')).rows[0].ok);
    assert.equal(r, 1);
    assert.deepEqual(fake.sqls(), ['BEGIN', 'SELECT 1', 'COMMIT']);
    assert.equal(fake.clientesLiberados, 1);
  });

  it('transaction hace ROLLBACK, propaga el error y libera el cliente si algo falla', async () => {
    await assert.rejects(
      Manager.getInstance().transaction(async () => { throw new Error('boom'); }),
      /boom/
    );
    assert.deepEqual(fake.sqls(), ['BEGIN', 'ROLLBACK']);
    assert.equal(fake.clientesLiberados, 1);
  });

  it('healthCheck devuelve la hora del servidor', async () => {
    const ahora = new Date();
    fake.cuando(/^SELECT NOW\(\) AS ahora/, () => ({ rows: [{ ahora }] }));
    assert.equal(await Manager.getInstance().healthCheck(), ahora);
  });

  it('close cierra el pool y libera el Singleton para crear uno nuevo', async () => {
    const vieja = Manager.getInstance();
    await vieja.close();
    assert.equal(fake.poolCerrado, true);
    const nueva = Manager.getInstance();
    assert.notEqual(nueva, vieja);
  });
});
