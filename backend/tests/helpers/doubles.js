'use strict';

/**
 * Dobles de prueba para ejecutar la lógica sin PostgreSQL ni red.
 *  - 'pg'      : siempre simulado (Pool en memoria con manejadores por expresión regular).
 *  - 'dotenv'  : sin efecto.
 *  - 'bcrypt' y 'jsonwebtoken': se usan las librerías REALES si están instaladas;
 *    solo si faltan (p. ej. entorno sin red) se usan réplicas mínimas.
 * Cada archivo de prueba corre en su propio proceso, por lo que el estado es aislado.
 */

const Module = require('module');
const crypto = require('crypto');

class BaseFalsa {
  constructor() { this.reiniciar(); }

  reiniciar() {
    this.consultas = [];
    this.manejadores = [];
    this.clientesLiberados = 0;
    this.poolCerrado = false;
  }

  /** Registra un manejador; el más reciente tiene prioridad. fn(params, sql) -> { rows } | lanza error. */
  cuando(regex, fn) { this.manejadores.unshift([regex, fn]); }

  async ejecutar(sql, params = []) {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    this.consultas.push({ sql: s, params });
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [], rowCount: 0 };
    for (const [re, fn] of this.manejadores) {
      if (re.test(s)) {
        const r = fn(params, s) || {};
        const rows = r.rows || [];
        return { rows, rowCount: r.rowCount !== undefined ? r.rowCount : rows.length };
      }
    }
    throw new Error(`SQL no simulado: ${s.slice(0, 120)}`);
  }

  sqls() { return this.consultas.map((c) => c.sql); }
}

const fake = new BaseFalsa();

class PoolFalso {
  constructor(opciones) { this.opciones = opciones; this.listeners = {}; }
  on(evento, fn) { this.listeners[evento] = fn; }
  query(sql, params) { return fake.ejecutar(sql, params); }
  async connect() {
    return { query: (sql, params) => fake.ejecutar(sql, params), release() { fake.clientesLiberados += 1; } };
  }
  async end() { fake.poolCerrado = true; }
}

/* ---- Réplicas mínimas (solo si las librerías reales no están instaladas) ---- */
const bcryptFalso = {
  esFalso: true,
  hashSync: (p, r) => `$fake$${r}$${Buffer.from(String(p)).reverse().toString('hex')}`,
  hash: async (p, r) => bcryptFalso.hashSync(p, r),
  compare: async (p, h) => bcryptFalso.hashSync(p, h.split('$')[2]) === h,
};

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwtFalso = {
  esFalso: true,
  sign(payload, secreto, { algorithm = 'HS256', expiresIn = 3600 } = {}) {
    const seg = Number(String(expiresIn).replace(/[^\d-]/g, '')) * (/h$/.test(String(expiresIn)) ? 3600 : 1);
    const cuerpo = { ...payload, exp: Math.floor(Date.now() / 1000) + seg };
    const firma = crypto.createHmac('sha256', secreto).update(`${b64({ alg: algorithm })}.${b64(cuerpo)}`).digest('base64url');
    return `${b64({ alg: algorithm })}.${b64(cuerpo)}.${firma}`;
  },
  verify(token, secreto, { algorithms = ['HS256'] } = {}) {
    const mal = () => Object.assign(new Error('invalid token'), { name: 'JsonWebTokenError' });
    const [h, c, f] = String(token).split('.');
    if (!h || !c || !f) throw mal();
    let cab; let cuerpo;
    try { cab = JSON.parse(Buffer.from(h, 'base64url')); cuerpo = JSON.parse(Buffer.from(c, 'base64url')); } catch (e) { throw mal(); }
    if (!algorithms.includes(cab.alg)) throw mal();
    const esperada = crypto.createHmac('sha256', secreto).update(`${h}.${c}`).digest('base64url');
    if (esperada !== f) throw mal();
    if (cuerpo.exp && cuerpo.exp < Date.now() / 1000) throw Object.assign(new Error('jwt expired'), { name: 'TokenExpiredError' });
    return cuerpo;
  },
};

function existe(nombre) { try { require.resolve(nombre); return true; } catch (e) { return false; } }

let instalado = false;
function instalarDobles() {
  if (instalado) return fake;
  instalado = true;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-pruebas-con-al-menos-32-caracteres';
  process.env.BCRYPT_ROUNDS = process.env.BCRYPT_ROUNDS || '4';
  process.env.HORAS_MIN_ANTELACION = '24';
  process.env.SLOT_MINUTOS = '30';
  const original = Module._load;
  const realBcrypt = existe('bcrypt');
  const realJwt = existe('jsonwebtoken');
  Module._load = function (peticion, ...resto) {
    if (peticion === 'pg') return { Pool: PoolFalso };
    if (peticion === 'dotenv') return { config() {} };
    if (peticion === 'bcrypt' && !realBcrypt) return bcryptFalso;
    if (peticion === 'jsonwebtoken' && !realJwt) return jwtFalso;
    return original.call(this, peticion, ...resto);
  };
  return fake;
}

module.exports = { instalarDobles, fake };
