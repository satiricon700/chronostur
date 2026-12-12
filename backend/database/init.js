'use strict';

/**
 * Inicializa la base de datos: ejecuta schema.sql y reemplaza los marcadores de contraseña
 * de los usuarios semilla por un hash bcrypt real de SEED_PASSWORD.
 * Uso: npm run db:init
 *
 * Protecciones:
 *  - schema.sql ELIMINA y recrea las tablas. Si la base ya tiene usuarios, el script se detiene,
 *    salvo que se ejecute con --force (npm run db:init -- --force). Haga un respaldo antes.
 *  - En producción (NODE_ENV=production) exige una SEED_PASSWORD de al menos 12 caracteres:
 *    nunca se usa la contraseña de demostración por defecto.
 */

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const PostgreSQLConnectionManager = require('../src/config/PostgreSQLConnectionManager');

const CLAVE_DEMO = 'Chronostur2026*';

async function main({ argv = process.argv, env = process.env } = {}) {
  const enProduccion = env.NODE_ENV === 'production';
  const clave = env.SEED_PASSWORD || (enProduccion ? '' : CLAVE_DEMO);

  if (enProduccion && clave.length < 12) {
    console.error('[init] En producción debe definir SEED_PASSWORD con al menos 12 caracteres.');
    process.exitCode = 1;
    return;
  }

  const db = PostgreSQLConnectionManager.getInstance();
  try {
    const { rows: previa } = await db.query("SELECT to_regclass('public.usuarios') AS tabla");
    if (previa[0].tabla && !argv.includes('--force')) {
      const { rows } = await db.query('SELECT COUNT(*)::int AS total FROM usuarios');
      if (rows[0].total > 0) {
        console.error(`[init] La base ya contiene ${rows[0].total} usuarios. Se cancela para no borrar datos.`);
        console.error('[init] Si realmente desea reiniciarla (tras un respaldo): npm run db:init -- --force');
        process.exitCode = 1;
        return;
      }
    }

    const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await db.query(sql);
    console.log('[init] Esquema y datos semilla creados.');

    const rondas = parseInt(env.BCRYPT_ROUNDS, 10) || 10;
    const hash = await bcrypt.hash(clave, rondas);
    const { rowCount } = await db.query(
      'UPDATE usuarios SET password_hash = $1 WHERE password_hash LIKE $2',
      [hash, '%REEMPLAZAR_CON_HASH%']
    );
    console.log(`[init] Hash bcrypt aplicado a ${rowCount} usuarios semilla.`);
    if (enProduccion) {
      console.log('[init] Cuenta de administración: admin@chronostur.com (contraseña = SEED_PASSWORD).');
    } else {
      console.log(`[init] Credenciales de desarrollo: admin@chronostur.com / ${clave}`);
    }
  } catch (error) {
    console.error('[init] Error:', error.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}

if (require.main === module) main();

module.exports = { main };
