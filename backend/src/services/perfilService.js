'use strict';

/**
 * Perfil propio ("Mi perfil"). La identidad SIEMPRE proviene del usuario autenticado en el
 * servidor (req.usuario, cargado por el middleware authenticate desde la BD); nunca del body.
 *
 * Seguridad aplicada:
 *  - Whitelist estricta de campos editables POR ROL. Cualquier otro campo (rol, id_usuario, activo,
 *    correo, password_hash, ...) se rechaza con 400 en lugar de ignorarse silenciosamente.
 *  - SQL 100 % parametrizado. Los nombres de columna del UPDATE salen de una lista constante
 *    (nunca de las claves del body) y se revalidan contra un Set antes de concatenarse.
 *  - Columnas devueltas: lista fija. Jamás SELECT * ni password_hash / tokens.
 */

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const AppError = require('../utils/AppError');
const { limpiar } = require('../utils/validators');
const { validarYMD, parteLocal } = require('../utils/agenda');

const SELECT_PERFIL = `id_usuario, nombre, correo, telefono, rol, especialidad, direccion, ciudad,
  to_char(fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento, biografia, titulo_profesional, cargo,
  acepta_correos, creado_en, actualizado_en`;

const COMUNES_VISIBLES = ['id_usuario', 'nombre', 'correo', 'telefono', 'rol', 'acepta_correos', 'creado_en', 'actualizado_en'];

const VISIBLES = Object.freeze({
  cliente: Object.freeze([...COMUNES_VISIBLES, 'direccion', 'ciudad', 'fecha_nacimiento']),
  profesional: Object.freeze([...COMUNES_VISIBLES, 'especialidad', 'titulo_profesional', 'biografia']),
  administrador: Object.freeze([...COMUNES_VISIBLES, 'cargo']),
});

const EDITABLES = Object.freeze({
  cliente: Object.freeze(['nombre', 'telefono', 'direccion', 'ciudad', 'fecha_nacimiento', 'acepta_correos']),
  profesional: Object.freeze(['nombre', 'telefono', 'especialidad', 'titulo_profesional', 'biografia', 'acepta_correos']),
  administrador: Object.freeze(['nombre', 'telefono', 'cargo', 'acepta_correos']),
});

// Lista maestra de columnas que pueden aparecer en un SET (revalidación antes de concatenar)
const COLUMNAS_PERMITIDAS = new Set(Object.values(EDITABLES).flat());

const REGEX_TELEFONO = /^[0-9+\-\s]{7,20}$/;
const SIN_MARCADO = /[<>]/;

const error = (campo, mensaje) => ({ campo, mensaje });

/** Validadores por campo: devuelven el valor limpio (o null) y lanzan { campo, mensaje } si es inválido. */
function textoPlano({ min = 0, max, requerido = false, etiqueta }) {
  return (valor, campo) => {
    if (valor !== null && typeof valor !== 'string') throw error(campo, `${etiqueta} debe ser texto.`);
    const t = limpiar(valor === null ? '' : valor);
    if (!t) {
      if (requerido) throw error(campo, `${etiqueta} es obligatorio.`);
      return null;
    }
    if (t.length < min || t.length > max) {
      throw error(campo, `${etiqueta} debe tener entre ${min || 1} y ${max} caracteres.`);
    }
    if (SIN_MARCADO.test(t)) throw error(campo, `${etiqueta} no puede contener los caracteres < o >.`);
    return t;
  };
}

const VALIDADORES = Object.freeze({
  nombre: textoPlano({ min: 3, max: 100, requerido: true, etiqueta: 'El nombre' }),
  telefono: (valor, campo) => {
    if (valor !== null && typeof valor !== 'string') throw error(campo, 'El teléfono debe ser texto.');
    const t = limpiar(valor === null ? '' : valor);
    if (!t) return null;
    if (!REGEX_TELEFONO.test(t)) throw error(campo, 'El teléfono no es válido (7 a 20 dígitos).');
    return t;
  },
  direccion: textoPlano({ max: 200, etiqueta: 'La dirección' }),
  ciudad: textoPlano({ max: 80, etiqueta: 'La ciudad' }),
  especialidad: textoPlano({ max: 100, etiqueta: 'La especialidad' }),
  titulo_profesional: textoPlano({ max: 120, etiqueta: 'El título profesional' }),
  biografia: textoPlano({ max: 500, etiqueta: 'La biografía' }),
  cargo: textoPlano({ max: 80, etiqueta: 'El cargo' }),
  fecha_nacimiento: (valor, campo) => {
    if (valor === null || valor === '') return null;
    if (typeof valor !== 'string') throw error(campo, 'La fecha de nacimiento debe tener formato AAAA-MM-DD.');
    try { validarYMD(valor, campo); } catch (e) { throw error(campo, 'La fecha de nacimiento no es una fecha válida (AAAA-MM-DD).'); }
    if (valor < '1900-01-01' || valor > parteLocal(new Date()).fecha) {
      throw error(campo, 'La fecha de nacimiento está fuera del rango permitido.');
    }
    return valor;
  },
  acepta_correos: (valor, campo) => {
    if (typeof valor !== 'boolean') throw error(campo, 'Este campo debe ser verdadero o falso.');
    return valor;
  },
});

/** Deja solo los campos visibles para el rol. */
function proyectar(fila, rol) {
  const permitidos = VISIBLES[rol];
  const salida = {};
  for (const campo of permitidos) salida[campo] = fila[campo] === undefined ? null : fila[campo];
  return salida;
}

async function obtener(actor) {
  if (!VISIBLES[actor.rol]) throw new AppError('No tiene permisos para esta acción.', 403);
  const { rows } = await db.query(
    `SELECT ${SELECT_PERFIL} FROM usuarios WHERE id_usuario = $1 AND activo = TRUE`,
    [actor.id]
  );
  if (!rows[0]) throw new AppError('Usuario no encontrado.', 404);
  return proyectar(rows[0], actor.rol);
}

async function actualizar(actor, body) {
  const permitidos = EDITABLES[actor.rol];
  if (!permitidos) throw new AppError('No tiene permisos para esta acción.', 403);

  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('El cuerpo de la petición debe ser un objeto JSON.', 400);
  }
  const claves = Object.keys(body);
  if (!claves.length) throw new AppError('No se enviaron campos para actualizar.', 400);

  // 1) Rechazo explícito de cualquier campo fuera de la whitelist del rol (incluye rol, id_usuario, activo, ...)
  const prohibidos = claves.filter((c) => !permitidos.includes(c));
  if (prohibidos.length) {
    throw new AppError(
      'La solicitud contiene campos que no se pueden modificar.', 400,
      prohibidos.map((c) => error(c, 'Este campo no puede modificarse desde el perfil.'))
    );
  }

  // 2) Validación de cada campo. Se itera la whitelist (constante), no las claves del body.
  const errores = [];
  const valores = {};
  for (const campo of permitidos) {
    if (!Object.prototype.hasOwnProperty.call(body, campo)) continue;
    try {
      const crudo = body[campo];
      valores[campo] = VALIDADORES[campo](crudo === undefined ? null : crudo, campo);
    } catch (e) {
      if (e && e.campo) errores.push(e); else throw e;
    }
  }
  if (errores.length) throw new AppError('Datos de perfil inválidos.', 400, errores);

  // 3) UPDATE parametrizado: identificadores de la lista constante (revalidados), valores como $n
  const campos = Object.keys(valores);
  for (const c of campos) {
    if (!COLUMNAS_PERMITIDAS.has(c)) throw new AppError('Operación no permitida.', 400);
  }
  const sets = campos.map((c, i) => `${c} = $${i + 2}`);
  const { rows } = await db.query(
    `UPDATE usuarios SET ${sets.join(', ')}, actualizado_en = NOW()
      WHERE id_usuario = $1 AND activo = TRUE
      RETURNING ${SELECT_PERFIL}`,
    [actor.id, ...campos.map((c) => valores[c])]
  );
  if (!rows[0]) throw new AppError('Usuario no encontrado.', 404);
  return proyectar(rows[0], actor.rol);
}

module.exports = { obtener, actualizar, EDITABLES, VISIBLES };
