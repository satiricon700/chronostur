'use strict';

/**
 * Pruebas de integración de extremo a extremo contra un servidor Chronostur REAL
 * (API + PostgreSQL con datos semilla). No importan código de la aplicación: solo usan HTTP.
 *
 * Preparación:   npm run db:init && npm start         (en otra terminal)
 * Ejecución:     npm run test:integration
 * Variables:     BASE_URL (def. http://localhost:3000), TEST_ADMIN_EMAIL, TEST_ADMIN_PASSWORD
 *
 * Las pruebas crean datos con sufijo único y los desactivan/cancelan al final.
 * Nota: el login tiene límite de 10 intentos/15 min por IP; esta suite usa menos de 10.
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const ADMIN = {
  correo: process.env.TEST_ADMIN_EMAIL || 'admin@chronostur.com',
  password: process.env.TEST_ADMIN_PASSWORD || 'Chronostur2026*',
};
const SUFIJO = Date.now().toString(36);
const CLAVE = 'Prueba2026x';

async function http(metodo, ruta, { token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE}/api${ruta}`, { method: metodo, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await r.json(); } catch (e) { /* sin cuerpo */ }
  return { status: r.status, json, headers: r.headers };
}

const ymdBogota = (diasAdelante) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() + diasAdelante * 86400000));

const ctx = {
  tokens: {}, ids: {}, citas: [],
  servicio: null, profesional: null, fecha: null, slots: [],
};

describe('Chronostur API (integración)', () => {
  before(async () => {
    try {
      const r = await http('GET', '/health');
      assert.equal(r.status, 200);
    } catch (e) {
      throw new Error(`No hay servidor Chronostur en ${BASE}. Inicie la API (npm start) o defina BASE_URL. Detalle: ${e.message}`);
    }
  });

  after(async () => {
    // Limpieza: cancelar citas creadas, desactivar profesional y servicio de prueba.
    const adm = ctx.tokens.admin;
    if (!adm) return;
    for (const id of ctx.citas) await http('PATCH', `/citas/${id}/cancelar`, { token: adm }).catch(() => {});
    if (ctx.profesional) await http('PATCH', `/usuarios/${ctx.profesional.id_usuario}`, { token: adm, body: { activo: false } }).catch(() => {});
    if (ctx.servicio) await http('PUT', `/servicios/${ctx.servicio.id_servicio}`, { token: adm, body: { activo: false } }).catch(() => {});
  });

  describe('1. Salud y cabeceras de seguridad', () => {
    it('GET /api/health responde ok y no revela la tecnología (x-powered-by)', async () => {
      const r = await http('GET', '/health');
      assert.equal(r.json.estado, 'ok');
      assert.equal(r.headers.get('x-powered-by'), null);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    });

    it('ruta inexistente -> 404 JSON', async () => {
      const r = await http('GET', '/no-existe');
      assert.equal(r.status, 404);
      assert.ok(r.json.error);
    });
  });

  describe('2. Registro', () => {
    it('rechaza datos inválidos con 400 y lista de errores por campo', async () => {
      const r = await http('POST', '/auth/register', { body: { nombre: 'A', correo: 'mal', password: '123' } });
      assert.equal(r.status, 400);
      assert.ok(r.json.detalles.length >= 3);
    });

    it('crea cliente (201), devuelve token y NUNCA expone el hash de la contraseña', async () => {
      const r = await http('POST', '/auth/register', { body: { nombre: 'Cliente Uno', correo: `uno.${SUFIJO}@prueba.com`, telefono: '3001112233', password: CLAVE } });
      assert.equal(r.status, 201);
      assert.equal(r.json.usuario.rol, 'cliente');
      assert.ok(r.json.token);
      assert.ok(!JSON.stringify(r.json).includes('password'));
      ctx.tokens.c1 = r.json.token;
      ctx.ids.c1 = r.json.usuario.id_usuario;
    });

    it('un correo repetido devuelve 409', async () => {
      const r = await http('POST', '/auth/register', { body: { nombre: 'Cliente Uno', correo: `UNO.${SUFIJO}@prueba.com`, password: CLAVE } });
      assert.equal(r.status, 409);
    });

    it('enviar rol=administrador en el registro NO escala privilegios', async () => {
      const r = await http('POST', '/auth/register', { body: { nombre: 'Cliente Dos', correo: `dos.${SUFIJO}@prueba.com`, password: CLAVE, rol: 'administrador' } });
      assert.equal(r.status, 201);
      assert.equal(r.json.usuario.rol, 'cliente');
      ctx.tokens.c2 = r.json.token;
    });
  });

  describe('3. Inicio de sesión y token', () => {
    it('contraseña incorrecta y correo inexistente devuelven el MISMO 401', async () => {
      const a = await http('POST', '/auth/login', { body: { correo: `uno.${SUFIJO}@prueba.com`, password: 'Incorrecta1' } });
      const b = await http('POST', '/auth/login', { body: { correo: `nadie.${SUFIJO}@prueba.com`, password: 'Incorrecta1' } });
      assert.equal(a.status, 401);
      assert.equal(b.status, 401);
      assert.equal(a.json.error, b.json.error);
    });

    it('un intento de inyección SQL en el login no autentica ni provoca error 500', async () => {
      const r = await http('POST', '/auth/login', { body: { correo: "' OR '1'='1' --", password: "' OR '1'='1" } });
      assert.ok([400, 401].includes(r.status), `status inesperado: ${r.status}`);
    });

    it('login correcto del administrador devuelve token', async () => {
      const r = await http('POST', '/auth/login', { body: ADMIN });
      assert.equal(r.status, 200);
      assert.equal(r.json.usuario.rol, 'administrador');
      ctx.tokens.admin = r.json.token;
    });

    it('GET /auth/me funciona con token y falla sin token o con token basura (401)', async () => {
      assert.equal((await http('GET', '/auth/me', { token: ctx.tokens.c1 })).json.usuario.correo, `uno.${SUFIJO}@prueba.com`);
      assert.equal((await http('GET', '/auth/me')).status, 401);
      assert.equal((await http('GET', '/auth/me', { token: 'abc.def.ghi' })).status, 401);
    });
  });

  describe('4. Control de acceso por rol', () => {
    it('un cliente recibe 403 en endpoints de administración', async () => {
      for (const [m, ruta] of [['GET', '/usuarios'], ['GET', '/metricas/ocupacion'], ['GET', '/servicios/todos'],
        ['POST', '/servicios'], ['POST', '/notificaciones/recordatorios']]) {
        const r = await http(m, ruta, { token: ctx.tokens.c1, body: m === 'POST' ? {} : undefined });
        assert.equal(r.status, 403, `${m} ${ruta} debió ser 403 y fue ${r.status}`);
      }
    });

    it('sin token, los endpoints protegidos devuelven 401', async () => {
      for (const ruta of ['/citas', '/notificaciones', '/usuarios/profesionales', '/horarios?id_profesional=1']) {
        assert.equal((await http('GET', ruta)).status, 401, ruta);
      }
    });

    it('el catálogo de servicios es público y solo lista servicios activos', async () => {
      const r = await http('GET', '/servicios');
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.json.servicios));
      assert.ok(r.json.servicios.every((s) => s.activo !== false));
    });
  });

  describe('5. Administración: servicios, profesional y horarios', () => {
    it('el administrador crea un servicio; el nombre duplicado da 409; datos inválidos dan 400', async () => {
      const nombre = `Servicio de prueba ${SUFIJO}`;
      const r = await http('POST', '/servicios', { token: ctx.tokens.admin, body: { nombre, descripcion: 'Creado por pruebas', duracion_minutos: 30, tarifa: 45500 } });
      assert.equal(r.status, 201);
      ctx.servicio = r.json.servicio;
      assert.equal((await http('POST', '/servicios', { token: ctx.tokens.admin, body: { nombre, duracion_minutos: 30, tarifa: 1 } })).status, 409);
      assert.equal((await http('POST', '/servicios', { token: ctx.tokens.admin, body: { nombre: 'ok ok', duracion_minutos: 1, tarifa: -1 } })).status, 400);
    });

    it('el administrador crea un profesional que puede iniciar sesión', async () => {
      const correo = `prof.${SUFIJO}@prueba.com`;
      const r = await http('POST', '/usuarios', { token: ctx.tokens.admin, body: { nombre: 'Profesional Prueba', correo, password: CLAVE, rol: 'profesional', especialidad: 'Pruebas' } });
      assert.equal(r.status, 201);
      ctx.profesional = r.json.usuario;
      const l = await http('POST', '/auth/login', { body: { correo, password: CLAVE } });
      assert.equal(l.status, 200);
      assert.equal(l.json.usuario.rol, 'profesional');
      ctx.tokens.prof = l.json.token;
    });

    it('el profesional define su horario (lun-vie 08:00-12:00); un bloque solapado da 409', async () => {
      for (let dia = 1; dia <= 5; dia++) {
        const r = await http('POST', '/horarios', { token: ctx.tokens.prof, body: { dia_semana: dia, hora_inicio: '08:00', hora_fin: '12:00' } });
        assert.equal(r.status, 201, `día ${dia}: ${JSON.stringify(r.json)}`);
      }
      const solapado = await http('POST', '/horarios', { token: ctx.tokens.prof, body: { dia_semana: 1, hora_inicio: '11:00', hora_fin: '13:00' } });
      assert.equal(solapado.status, 409);
      const horas = await http('POST', '/horarios', { token: ctx.tokens.prof, body: { dia_semana: 1, hora_inicio: '12:00', hora_fin: '10:00' } });
      assert.equal(horas.status, 400);
    });

    it('un cliente no puede crear horarios (403)', async () => {
      assert.equal((await http('POST', '/horarios', { token: ctx.tokens.c1, body: { id_profesional: ctx.profesional.id_usuario, dia_semana: 1, hora_inicio: '08:00', hora_fin: '09:00' } })).status, 403);
    });

    it('el profesional aparece en la lista pública de profesionales', async () => {
      const r = await http('GET', '/usuarios/profesionales', { token: ctx.tokens.c1 });
      assert.ok(r.json.profesionales.some((p) => p.id_usuario === ctx.profesional.id_usuario));
    });
  });

  describe('6. Disponibilidad y reservas', () => {
    it('encuentra un día próximo con franjas libres (8 de 30 min entre 08:00 y 12:00)', async () => {
      for (let d = 2; d <= 14 && !ctx.fecha; d++) {
        const ymd = ymdBogota(d);
        const r = await http('GET', `/citas/disponibilidad?id_profesional=${ctx.profesional.id_usuario}&id_servicio=${ctx.servicio.id_servicio}&fecha=${ymd}`, { token: ctx.tokens.c1 });
        assert.equal(r.status, 200);
        if (r.json.disponibles.length) { ctx.fecha = ymd; ctx.slots = r.json.disponibles; }
      }
      assert.ok(ctx.fecha, 'no se encontró un día con disponibilidad');
      assert.equal(ctx.slots.length, 8);
    });

    it('valida parámetros de disponibilidad (400)', async () => {
      assert.equal((await http('GET', `/citas/disponibilidad?id_profesional=${ctx.profesional.id_usuario}&id_servicio=${ctx.servicio.id_servicio}&fecha=2026-02-30`, { token: ctx.tokens.c1 })).status, 400);
    });

    it('el cliente reserva la primera franja (201, estado pendiente)', async () => {
      const r = await http('POST', '/citas', { token: ctx.tokens.c1, body: { id_profesional: ctx.profesional.id_usuario, id_servicio: ctx.servicio.id_servicio, fecha_inicio: ctx.slots[0].inicio, observaciones: 'Prueba <b>1</b>' } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      assert.equal(r.json.citas[0].estado, 'pendiente');
      ctx.citas.push(r.json.citas[0].id_cita);
      ctx.cita1 = r.json.citas[0];
    });

    it('la franja reservada desaparece de la disponibilidad', async () => {
      const r = await http('GET', `/citas/disponibilidad?id_profesional=${ctx.profesional.id_usuario}&id_servicio=${ctx.servicio.id_servicio}&fecha=${ctx.fecha}`, { token: ctx.tokens.c2 });
      assert.equal(r.json.disponibles.length, 7);
      assert.ok(!r.json.disponibles.some((s) => s.inicio === ctx.slots[0].inicio));
    });

    it('reservar la misma franja da 409, también con solapamiento parcial', async () => {
      const base = { id_profesional: ctx.profesional.id_usuario, id_servicio: ctx.servicio.id_servicio };
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: ctx.slots[0].inicio } })).status, 409);
      const parcial = new Date(new Date(ctx.slots[0].inicio).getTime() + 15 * 60000).toISOString();
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: parcial } })).status, 409);
    });

    it('rechaza horas fuera del horario de atención (409) y fechas pasadas o sin zona (400)', async () => {
      const base = { id_profesional: ctx.profesional.id_usuario, id_servicio: ctx.servicio.id_servicio };
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: `${ctx.fecha}T07:00:00-05:00` } })).status, 409);
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: `${ctx.fecha}T11:45:00-05:00` } })).status, 409);
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: '2020-01-06T09:00:00-05:00' } })).status, 400);
      assert.equal((await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: `${ctx.fecha}T09:00:00` } })).status, 400);
    });

    it('CONCURRENCIA: 6 reservas simultáneas de la misma franja -> exactamente una 201 y cinco 409', async () => {
      const cuerpo = { id_profesional: ctx.profesional.id_usuario, id_servicio: ctx.servicio.id_servicio, fecha_inicio: ctx.slots[3].inicio };
      const resultados = await Promise.all(Array.from({ length: 6 }, (_, i) =>
        http('POST', '/citas', { token: i % 2 ? ctx.tokens.c1 : ctx.tokens.c2, body: cuerpo })));
      const estados = resultados.map((r) => r.status).sort();
      assert.deepEqual(estados, [201, 409, 409, 409, 409, 409], `resultado: ${estados}`);
      const ganadora = resultados.find((r) => r.status === 201);
      ctx.citas.push(ganadora.json.citas[0].id_cita);
    });

    it('cita recurrente: 3 semanas con 7 días de diferencia; si una semana choca no se crea ninguna', async () => {
      const base = { id_profesional: ctx.profesional.id_usuario, id_servicio: ctx.servicio.id_servicio };
      const r = await http('POST', '/citas', { token: ctx.tokens.c2, body: { ...base, fecha_inicio: ctx.slots[5].inicio, repetir_semanas: 3 } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      assert.equal(r.json.citas.length, 3);
      assert.equal(new Date(r.json.citas[1].fecha_inicio) - new Date(r.json.citas[0].fecha_inicio), 7 * 86400000);
      r.json.citas.forEach((c) => ctx.citas.push(c.id_cita));

      // Choca la 2.ª semana (ya ocupada) -> toda la operación debe fallar
      const antes = (await http('GET', '/citas?limite=100', { token: ctx.tokens.c1 })).json.total;
      const choque = await http('POST', '/citas', { token: ctx.tokens.c1, body: { ...base, fecha_inicio: ctx.slots[5].inicio, repetir_semanas: 2 } });
      assert.equal(choque.status, 409);
      assert.equal((await http('GET', '/citas?limite=100', { token: ctx.tokens.c1 })).json.total, antes, 'no debe quedar ninguna cita parcial');
    });
  });

  describe('7. Consulta, permisos y ciclo de vida', () => {
    it('cada cliente solo ve sus propias citas; el profesional ve su agenda; el admin ve todas', async () => {
      const c1 = await http('GET', '/citas?limite=100', { token: ctx.tokens.c1 });
      assert.ok(c1.json.citas.every((c) => c.id_cliente === ctx.ids.c1));
      const prof = await http('GET', '/citas?limite=100', { token: ctx.tokens.prof });
      assert.ok(prof.json.citas.every((c) => c.id_profesional === ctx.profesional.id_usuario));
      assert.ok(prof.json.total >= 3);
      const adm = await http('GET', '/citas?limite=100', { token: ctx.tokens.admin });
      assert.ok(adm.json.total >= prof.json.total);
    });

    it('un cliente ajeno no puede ver, cancelar ni reprogramar la cita de otro (403)', async () => {
      const id = ctx.cita1.id_cita;
      assert.equal((await http('GET', `/citas/${id}`, { token: ctx.tokens.c2 })).status, 403);
      assert.equal((await http('PATCH', `/citas/${id}/cancelar`, { token: ctx.tokens.c2 })).status, 403);
      assert.equal((await http('PATCH', `/citas/${id}/reprogramar`, { token: ctx.tokens.c2, body: { fecha_inicio: ctx.slots[7].inicio } })).status, 403);
    });

    it('el cliente no puede cambiar estados (403); el profesional sí: pendiente -> confirmada -> atendida', async () => {
      const id = ctx.cita1.id_cita;
      assert.equal((await http('PATCH', `/citas/${id}/estado`, { token: ctx.tokens.c1, body: { estado: 'confirmada' } })).status, 403);
      assert.equal((await http('PATCH', `/citas/${id}/estado`, { token: ctx.tokens.prof, body: { estado: 'atendida' } })).status, 409, 'no se puede saltar de pendiente a atendida');
      assert.equal((await http('PATCH', `/citas/${id}/estado`, { token: ctx.tokens.prof, body: { estado: 'confirmada' } })).json.cita.estado, 'confirmada');
      assert.equal((await http('PATCH', `/citas/${id}/estado`, { token: ctx.tokens.prof, body: { estado: 'atendida' } })).json.cita.estado, 'atendida');
      assert.equal((await http('PATCH', `/citas/${id}/estado`, { token: ctx.tokens.prof, body: { estado: 'cancelada' } })).status, 409, 'atendida es un estado final');
    });

    it('con más de 24 h de antelación el cliente puede reprogramar (vuelve a pendiente) y luego cancelar', async () => {
      const id = ctx.citas[ctx.citas.length - 3];   // primera de la recurrente (c2)
      const r = await http('PATCH', `/citas/${id}/reprogramar`, { token: ctx.tokens.c2, body: { fecha_inicio: ctx.slots[7].inicio } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.cita.estado, 'pendiente');
      assert.equal(new Date(r.json.cita.fecha_inicio).toISOString(), new Date(ctx.slots[7].inicio).toISOString());
      const c = await http('PATCH', `/citas/${id}/cancelar`, { token: ctx.tokens.c2 });
      assert.equal(c.status, 200);
      assert.equal(c.json.cita.estado, 'cancelada');
      assert.equal((await http('PATCH', `/citas/${id}/cancelar`, { token: ctx.tokens.c2 })).status, 409, 'no se puede cancelar dos veces');
    });

    it('el filtro por estado y la paginación funcionan', async () => {
      const r = await http('GET', '/citas?estado=cancelada&limite=1', { token: ctx.tokens.admin });
      assert.equal(r.status, 200);
      assert.ok(r.json.citas.length <= 1);
      assert.ok(r.json.citas.every((c) => c.estado === 'cancelada'));
      assert.equal((await http('GET', '/citas?estado=inventado', { token: ctx.tokens.admin })).status, 400);
    });
  });

  describe('8. Notificaciones y métricas', () => {
    it('el cliente recibe avisos de confirmación; "marcar todas" deja el contador en 0', async () => {
      const r = await http('GET', '/notificaciones', { token: ctx.tokens.c1 });
      assert.ok(r.json.no_leidas >= 1);
      assert.ok(r.json.notificaciones.some((n) => n.tipo === 'confirmacion'));
      assert.equal((await http('PATCH', '/notificaciones/leidas', { token: ctx.tokens.c1 })).status, 200);
      assert.equal((await http('GET', '/notificaciones', { token: ctx.tokens.c1 })).json.no_leidas, 0);
    });

    it('el profesional también es notificado de las nuevas citas', async () => {
      const r = await http('GET', '/notificaciones', { token: ctx.tokens.prof });
      assert.ok(r.json.notificaciones.length >= 1);
    });

    it('el administrador genera recordatorios (200); el cliente no puede (403)', async () => {
      assert.equal((await http('POST', '/notificaciones/recordatorios', { token: ctx.tokens.admin })).status, 200);
      assert.equal((await http('POST', '/notificaciones/recordatorios', { token: ctx.tokens.c1 })).status, 403);
    });

    it('las métricas de ocupación tienen la estructura esperada', async () => {
      const r = await http('GET', '/metricas/ocupacion', { token: ctx.tokens.admin });
      assert.equal(r.status, 200);
      for (const campo of ['total_citas', 'tasa_cancelacion_pct', 'por_estado', 'ocupacion_por_profesional', 'servicios_mas_solicitados', 'citas_por_dia']) {
        assert.ok(campo in r.json, `falta ${campo}`);
      }
      assert.ok(r.json.total_citas >= 0);
      assert.equal((await http('GET', '/metricas/ocupacion?desde=2026-02-30', { token: ctx.tokens.admin })).status, 400);
    });
  });
});
