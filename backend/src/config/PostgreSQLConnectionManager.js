'use strict';

/**
 * PostgreSQLConnectionManager
 * Patrón de diseño: SINGLETON.
 * Garantiza una única instancia del pool de conexiones (pg.Pool) en toda la
 * aplicación, evitando la sobrecarga por múltiples pools abiertos.
 *
 * Uso:
 *   const db = PostgreSQLConnectionManager.getInstance();
 *   const { rows } = await db.query('SELECT * FROM servicios WHERE id_servicio = $1', [1]);
 */

require('dotenv').config();
const { Pool } = require('pg');

class PostgreSQLConnectionManager {
  /** @type {PostgreSQLConnectionManager|null} */
  static #instance = null;

  /** @type {import('pg').Pool} */
  #pool;

  constructor() {
    if (PostgreSQLConnectionManager.#instance) {
      throw new Error(
        'PostgreSQLConnectionManager es un Singleton. Use PostgreSQLConnectionManager.getInstance().'
      );
    }

    this.#pool = new Pool({
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT, 10) || 5432,
      database: process.env.DB_NAME || 'chronostur',
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD,
      max: parseInt(process.env.DB_POOL_MAX, 10) || 10,
      idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT_MS, 10) || 30000,
      connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10) || 5000,
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
    });

    this.#pool.on('error', (err) => {
      console.error('[PostgreSQL] Error inesperado en cliente inactivo:', err.message);
    });

    PostgreSQLConnectionManager.#instance = this;
  }

  /**
   * Devuelve la única instancia, creándola si aún no existe.
   * @returns {PostgreSQLConnectionManager}
   */
  static getInstance() {
    if (!PostgreSQLConnectionManager.#instance) {
      new PostgreSQLConnectionManager();
    }
    return PostgreSQLConnectionManager.#instance;
  }

  /**
   * Ejecuta una consulta parametrizada (protege contra inyección SQL).
   * @param {string} texto
   * @param {Array} [parametros]
   */
  async query(texto, parametros = []) {
    return this.#pool.query(texto, parametros);
  }

  /**
   * Obtiene un cliente dedicado del pool (para transacciones).
   * Recordar llamar a client.release() en bloque finally.
   */
  async getClient() {
    return this.#pool.connect();
  }

  /**
   * Ejecuta una función dentro de una transacción con BEGIN/COMMIT/ROLLBACK.
   * @param {(client: import('pg').PoolClient) => Promise<any>} callback
   */
  async transaction(callback) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const resultado = await callback(client);
      await client.query('COMMIT');
      return resultado;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Verifica conectividad con la base de datos. */
  async healthCheck() {
    const { rows } = await this.#pool.query('SELECT NOW() AS ahora');
    return rows[0].ahora;
  }

  /** Cierra el pool y libera la instancia (apagado ordenado / pruebas). */
  async close() {
    await this.#pool.end();
    PostgreSQLConnectionManager.#instance = null;
  }
}

module.exports = PostgreSQLConnectionManager;
