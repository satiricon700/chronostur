'use strict';

/**
 * Utilidades de fecha/hora de la agenda. Zona horaria fija America/Bogota
 * (UTC-5, Colombia no usa horario de verano). Lógica pura, sin dependencias.
 */

const AppError = require('./AppError');

const OFFSET_MIN = -300;
const MS_MIN = 60000;
const MS_DIA = 24 * 60 * MS_MIN;
const ZONA = 'America/Bogota';

const pad = (n) => String(n).padStart(2, '0');

/** Fecha UTC -> { fecha: 'YYYY-MM-DD', dia: 0-6 (0=domingo), minutos: desde 00:00 local } */
function parteLocal(fecha) {
  const l = new Date(fecha.getTime() + OFFSET_MIN * MS_MIN);
  return {
    fecha: l.toISOString().slice(0, 10),
    dia: l.getUTCDay(),
    minutos: l.getUTCHours() * 60 + l.getUTCMinutes(),
  };
}

/** 'YYYY-MM-DD' + minutos locales -> Date (instante UTC correcto). */
function desdeLocal(ymd, minutos = 0) {
  return new Date(`${ymd}T${pad(Math.floor(minutos / 60))}:${pad(minutos % 60)}:00-05:00`);
}

function validarYMD(valor, campo = 'fecha') {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    throw new AppError(`'${campo}' debe tener formato AAAA-MM-DD.`, 400);
  }
  const d = desdeLocal(valor, 0);
  if (Number.isNaN(d.getTime()) || parteLocal(d).fecha !== valor) {
    throw new AppError(`'${campo}' no es una fecha válida.`, 400);
  }
  return valor;
}

function diaSemana(ymd) {
  return parteLocal(desdeLocal(ymd, 720)).dia;
}

/** Exige fecha-hora ISO 8601 con zona (Z o ±hh:mm) para evitar ambigüedades. */
function parseFechaHora(valor, campo = 'fecha_inicio') {
  const re = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof valor !== 'string' || !re.test(valor)) {
    throw new AppError(
      `'${campo}' debe ser ISO 8601 con zona horaria, p. ej. 2026-12-03T09:00:00-05:00.`, 400
    );
  }
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) throw new AppError(`'${campo}' no es una fecha válida.`, 400);
  d.setUTCSeconds(0, 0);
  return d;
}

/** 'HH:MM' o 'HH:MM:SS' -> minutos. */
function hhmmAMinutos(t) {
  const [h, m] = String(t).split(':');
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}

function minutosAHHMM(min) {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

function solapa(aIni, aFin, bIni, bFin) {
  return aIni < bFin && aFin > bIni;
}

/**
 * Genera franjas disponibles de un día.
 * @param {{ymd:string,bloques:{ini:number,fin:number}[],duracion:number,paso:number,
 *          ocupadas:{inicio:Date,fin:Date}[],ahora?:Date}} p
 */
function generarSlots({ ymd, bloques, duracion, paso, ocupadas, ahora = new Date() }) {
  const slots = [];
  for (const b of bloques) {
    for (let m = b.ini; m + duracion <= b.fin; m += paso) {
      const inicio = desdeLocal(ymd, m);
      const fin = new Date(inicio.getTime() + duracion * MS_MIN);
      if (inicio <= ahora) continue;
      if (ocupadas.some((o) => solapa(inicio, fin, o.inicio, o.fin))) continue;
      slots.push({ inicio: inicio.toISOString(), fin: fin.toISOString(), hora: minutosAHHMM(m) });
    }
  }
  return slots;
}

function formatoLocal(fecha) {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'full', timeStyle: 'short', timeZone: ZONA,
  }).format(fecha);
}

module.exports = {
  MS_MIN, MS_DIA, ZONA, parteLocal, desdeLocal, validarYMD, diaSemana,
  parseFechaHora, hhmmAMinutos, minutosAHHMM, solapa, generarSlots, formatoLocal,
};
