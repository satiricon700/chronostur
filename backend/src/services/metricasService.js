'use strict';

const db = require('../config/PostgreSQLConnectionManager').getInstance();
const A = require('../utils/agenda');

/** Métricas de ocupación del rango [desde, hasta] (fechas locales AAAA-MM-DD, inclusivas). */
async function ocupacion(q = {}) {
  const hoy = A.parteLocal(new Date()).fecha;
  const haceTreinta = A.parteLocal(new Date(Date.now() - 30 * A.MS_DIA)).fecha;
  const desdeYmd = q.desde ? A.validarYMD(q.desde, 'desde') : haceTreinta;
  const hastaYmd = q.hasta ? A.validarYMD(q.hasta, 'hasta') : hoy;
  const desde = A.desdeLocal(desdeYmd, 0);
  const hasta = new Date(A.desdeLocal(hastaYmd, 0).getTime() + A.MS_DIA);

  const { rows: porEstado } = await db.query(
    `SELECT estado, COUNT(*)::int AS total FROM citas
      WHERE fecha_inicio >= $1 AND fecha_inicio < $2 GROUP BY estado`, [desde, hasta]
  );

  const { rows: disp } = await db.query(
    `SELECT p.id_usuario, p.nombre,
            COALESCE(SUM(EXTRACT(EPOCH FROM (h.hora_fin - h.hora_inicio)) / 60), 0)::int AS minutos_disponibles
       FROM usuarios p
       JOIN horarios h ON h.id_profesional = p.id_usuario AND h.activo
       JOIN generate_series($1::date, $2::date, INTERVAL '1 day') d ON EXTRACT(DOW FROM d) = h.dia_semana
      WHERE p.rol = 'profesional' AND p.activo
      GROUP BY p.id_usuario, p.nombre`, [desdeYmd, hastaYmd]
  );
  const { rows: res } = await db.query(
    `SELECT id_profesional,
            COALESCE(SUM(EXTRACT(EPOCH FROM (fecha_fin - fecha_inicio)) / 60), 0)::int AS minutos_reservados
       FROM citas
      WHERE estado IN ('pendiente', 'confirmada', 'atendida')
        AND fecha_inicio >= $1 AND fecha_inicio < $2
      GROUP BY id_profesional`, [desde, hasta]
  );
  const mapaRes = new Map(res.map((r) => [r.id_profesional, r.minutos_reservados]));
  const profesionales = disp.map((p) => {
    const reservados = mapaRes.get(p.id_usuario) || 0;
    return {
      id_profesional: p.id_usuario,
      nombre: p.nombre,
      minutos_disponibles: p.minutos_disponibles,
      minutos_reservados: reservados,
      ocupacion_pct: p.minutos_disponibles
        ? Math.round((reservados / p.minutos_disponibles) * 1000) / 10 : 0,
    };
  });

  const { rows: servicios } = await db.query(
    `SELECT s.nombre, COUNT(*)::int AS total
       FROM citas c JOIN servicios s ON s.id_servicio = c.id_servicio
      WHERE c.estado <> 'cancelada' AND c.fecha_inicio >= $1 AND c.fecha_inicio < $2
      GROUP BY s.nombre ORDER BY total DESC LIMIT 5`, [desde, hasta]
  );
  const { rows: porDia } = await db.query(
    `SELECT to_char(fecha_inicio AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD') AS fecha, COUNT(*)::int AS total
       FROM citas WHERE estado <> 'cancelada' AND fecha_inicio >= $1 AND fecha_inicio < $2
      GROUP BY 1 ORDER BY 1`, [desde, hasta]
  );

  const total = porEstado.reduce((s, r) => s + r.total, 0);
  const canceladas = porEstado.find((r) => r.estado === 'cancelada');
  return {
    rango: { desde: desdeYmd, hasta: hastaYmd },
    total_citas: total,
    tasa_cancelacion_pct: total ? Math.round(((canceladas ? canceladas.total : 0) / total) * 1000) / 10 : 0,
    por_estado: porEstado,
    ocupacion_por_profesional: profesionales,
    servicios_mas_solicitados: servicios,
    citas_por_dia: porDia,
  };
}

module.exports = { ocupacion };
