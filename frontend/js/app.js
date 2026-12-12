'use strict';

/**
 * Chronostur v1.0 · Frontend (SPA sin dependencias)
 * - Consume la API REST real con fetch() y token JWT (cabecera Authorization).
 * - Todo el contenido dinámico se construye con DOM + textContent (sin innerHTML): previene XSS.
 * - La sesión (token) vive en sessionStorage solo para sobrevivir a recargas; los datos viven en PostgreSQL.
 */
(() => {
  /* =============================== CONFIGURACIÓN =============================== */
  const loc = window.location;
  const esLocalOtroPuerto =
    (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') && loc.port && loc.port !== '3000';
  const API = window.CHRONOSTUR_API_URL || (esLocalOtroPuerto ? `${loc.protocol}//${loc.hostname}:3000/api` : '/api');
  const ZONA = 'America/Bogota';

  const ESTADOS = { pendiente: 'Pendiente', confirmada: 'Confirmada', atendida: 'Atendida', cancelada: 'Cancelada' };
  const TIPOS_AVISO = {
    confirmacion: 'Cita registrada', reprogramacion: 'Reprogramación', cancelacion: 'Cancelación',
    recordatorio: 'Recordatorio', cambio_estado: 'Cambio de estado',
  };
  const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0];
  const MENU = {
    cliente: [['reservar', 'Reservar cita'], ['mis-citas', 'Mis citas'], ['avisos', 'Avisos']],
    profesional: [['agenda', 'Mi agenda'], ['disponibilidad', 'Mi horario'], ['avisos', 'Avisos']],
    administrador: [['panel', 'Panel'], ['citas', 'Citas'], ['servicios', 'Servicios'],
      ['usuarios', 'Usuarios'], ['horarios', 'Horarios'], ['avisos', 'Avisos']],
  };

  /* ================================== UTILIDADES ================================== */
  const $ = (sel) => document.querySelector(sel);

  /** Crea un elemento. Hijos: nodos, textos o arrays; null/false se ignoran. */
  function el(tag, props, ...hijos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, '');
      else n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) {
      if (h === null || h === undefined || h === false) continue;
      n.append(h.nodeType ? h : document.createTextNode(String(h)));
    }
    return n;
  }

  let contadorIds = 0;
  /** Etiqueta + control + ayuda opcional. */
  function campo(etiqueta, control, ayuda) {
    if (!control.id) control.id = `c${++contadorIds}`;
    return el('div', { class: 'campo' },
      el('label', { for: control.id }, etiqueta), control, ayuda ? el('p', { class: 'ayuda' }, ayuda) : null);
  }
  const opcion = (valor, texto, seleccionada) => el('option', { value: valor, selected: seleccionada === true }, texto);

  const fmtFechaHora = (d) => new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: ZONA }).format(new Date(d));
  const fmtHora = (d) => new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA }).format(new Date(d));
  const fmtFechaLarga = (d) => new Intl.DateTimeFormat('es-CO', { dateStyle: 'full', timeZone: ZONA }).format(new Date(d));
  const dinero = (n) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n);
  const hoyYMD = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());
  const hace = (dias) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date(Date.now() - dias * 86400000));
  const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);

  const almacen = {
    leer(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    escribir(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
    borrar(k) { try { sessionStorage.removeItem(k); } catch (e) { /* sin almacenamiento */ } },
  };

  /* ================================== SESIÓN ================================== */
  const sesion = { token: almacen.leer('chronostur_token'), usuario: null, noLeidas: 0 };
  try { sesion.usuario = JSON.parse(almacen.leer('chronostur_usuario')); } catch (e) { sesion.usuario = null; }
  if (!sesion.usuario || !MENU[sesion.usuario.rol]) { sesion.token = null; sesion.usuario = null; }

  function guardarSesion(r) {
    sesion.token = r.token;
    sesion.usuario = r.usuario;
    almacen.escribir('chronostur_token', r.token);
    almacen.escribir('chronostur_usuario', JSON.stringify(r.usuario));
  }

  function cerrarSesion(mensaje) {
    sesion.token = null; sesion.usuario = null; sesion.noLeidas = 0;
    almacen.borrar('chronostur_token'); almacen.borrar('chronostur_usuario');
    history.replaceState(null, '', '#/');
    navegar();
    if (mensaje) toast(mensaje, 'error');
  }

  /* ==================================== API ==================================== */
  class ErrorApi extends Error {
    constructor(mensaje, estado, detalles) { super(mensaje); this.estado = estado; this.detalles = detalles || null; }
  }

  async function api(ruta, { method = 'GET', body, params } = {}) {
    const qs = params
      ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString()
      : '';
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (sesion.token) headers.Authorization = `Bearer ${sesion.token}`;

    let resp;
    try {
      resp = await fetch(`${API}${ruta}${qs}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new ErrorApi('No fue posible conectar con el servidor. Verifique su conexión.', 0);
    }
    let datos = null;
    try { datos = await resp.json(); } catch (e) { /* respuesta sin cuerpo */ }

    if (!resp.ok) {
      if (resp.status === 401 && sesion.token && !ruta.startsWith('/auth/')) {
        cerrarSesion((datos && datos.error) || 'Su sesión expiró. Inicie sesión nuevamente.');
      }
      throw new ErrorApi((datos && datos.error) || `Error ${resp.status}`, resp.status, datos && datos.detalles);
    }
    return datos;
  }

  /* ============================ COMPONENTES GENERALES ============================ */
  function toast(mensaje, tipo = '') {
    const t = el('div', { class: `toast ${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, mensaje);
    t.addEventListener('click', () => t.remove());
    $('#toasts').append(t);
    setTimeout(() => t.remove(), tipo === 'error' ? 6000 : 3500);
  }

  function mostrarError(contenedor, e) {
    contenedor.replaceChildren();
    if (!e) return;
    contenedor.append(e.message || 'Ocurrió un error inesperado.');
    if (Array.isArray(e.detalles) && e.detalles.length) {
      contenedor.append(el('ul', {}, e.detalles.map((d) => el('li', {}, d.mensaje || String(d)))));
    }
  }

  async function conCarga(boton, fn) {
    const texto = boton.textContent;
    boton.disabled = true;
    boton.textContent = 'Procesando…';
    try { return await fn(); } finally { boton.disabled = false; boton.textContent = texto; }
  }

  function titulo(texto, sub) {
    return el('header', { class: 'vista-cab' }, el('h1', { tabindex: '-1' }, texto), sub ? el('p', { class: 'sub' }, sub) : null);
  }

  function abrirModal(tituloModal, cuerpo, { alCerrar } = {}) {
    const previo = document.activeElement;
    const fondo = el('div', { class: 'modal-fondo' });
    const caja = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': tituloModal, tabindex: '-1' },
      el('div', { class: 'modal-cab' }, el('h2', {}, tituloModal),
        el('button', { type: 'button', class: 'btn icono', 'aria-label': 'Cerrar', onclick: () => cerrar() }, '×')),
      cuerpo);
    function tecla(e) { if (e.key === 'Escape') cerrar(); }
    function cerrar() {
      document.removeEventListener('keydown', tecla);
      fondo.remove();
      if (previo && previo.focus) previo.focus();
      if (alCerrar) alCerrar();
    }
    fondo.addEventListener('mousedown', (e) => { if (e.target === fondo) cerrar(); });
    document.addEventListener('keydown', tecla);
    fondo.append(caja);
    $('#modal-root').append(fondo);
    caja.focus();
    return cerrar;
  }

  function confirmar(mensaje, etiqueta = 'Confirmar') {
    return new Promise((resolver) => {
      let decidido = false;
      const fin = (v) => { if (!decidido) { decidido = true; resolver(v); } };
      const cuerpo = el('div', {}, el('p', {}, mensaje),
        el('div', { class: 'acciones' },
          el('button', { type: 'button', class: 'btn', onclick: () => cerrar() }, 'Volver'),
          el('button', { type: 'button', class: 'btn peligro', onclick: () => { fin(true); cerrar(); } }, etiqueta)));
      const cerrar = abrirModal('Confirmación', cuerpo, { alCerrar: () => fin(false) });
    });
  }

  const badge = (estado) => el('span', { class: `badge ${estado}` }, ESTADOS[estado] || estado);

  /** Selector de fecha + franjas libres (consulta /citas/disponibilidad). */
  function selectorFranjas({ obtenerIds, alElegir }) {
    const fecha = el('input', { type: 'date', min: hoyYMD() });
    const caja = el('div', { class: 'franjas', 'aria-live': 'polite' });
    let version = 0;

    async function cargar() {
      const miVersion = ++version;
      alElegir(null);
      const { idProfesional, idServicio } = obtenerIds();
      if (!idProfesional || !idServicio || !fecha.value) {
        caja.replaceChildren(el('p', { class: 'ayuda' }, 'Seleccione servicio, profesional y fecha para ver la disponibilidad.'));
        return;
      }
      caja.replaceChildren(el('p', { class: 'ayuda' }, 'Consultando disponibilidad…'));
      try {
        const r = await api('/citas/disponibilidad', {
          params: { id_profesional: idProfesional, id_servicio: idServicio, fecha: fecha.value },
        });
        if (miVersion !== version) return;
        if (!r.disponibles.length) {
          caja.replaceChildren(el('p', { class: 'vacio' }, 'No hay franjas libres para esa fecha. Pruebe con otro día o profesional.'));
          return;
        }
        caja.replaceChildren(...r.disponibles.map((s) => el('button', {
          type: 'button', class: 'franja', 'aria-pressed': 'false',
          onclick: (ev) => {
            caja.querySelectorAll('.franja').forEach((b) => { b.classList.remove('activa'); b.setAttribute('aria-pressed', 'false'); });
            ev.currentTarget.classList.add('activa');
            ev.currentTarget.setAttribute('aria-pressed', 'true');
            alElegir(s.inicio);
          },
        }, fmtHora(s.inicio))));
      } catch (e) {
        if (miVersion === version) caja.replaceChildren(el('p', { class: 'error', role: 'alert' }, e.message));
      }
    }
    fecha.addEventListener('change', cargar);
    caja.append(el('p', { class: 'ayuda' }, 'Seleccione servicio, profesional y fecha para ver la disponibilidad.'));
    return { nodo: el('div', {}, campo('Fecha', fecha), caja), cargar };
  }

  /* ================================ CABECERA / ROUTER ================================ */
  function logoSVG() {
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag, attrs) => {
      const n = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
      return n;
    };
    const svg = mk('svg', { class: 'marca-logo', viewBox: '0 0 32 32', 'aria-hidden': 'true' });
    svg.append(
      mk('rect', { width: 32, height: 32, rx: 7, fill: '#0f766e' }),
      mk('circle', { cx: 16, cy: 16, r: 8, fill: 'none', stroke: '#fff', 'stroke-width': 2.5 }),
      mk('path', { d: 'M16 11v5l3 2', fill: 'none', stroke: '#fff', 'stroke-width': 2.5, 'stroke-linecap': 'round' }));
    return svg;
  }

  function pintarCabecera(rutaActiva) {
    const cab = $('#cabecera');
    const logo = el('a', { class: 'marca', href: '#/' }, logoSVG(), 'Chronostur');

    const hijos = [logo];
    if (sesion.token) {
      const menu = MENU[sesion.usuario.rol];
      hijos.push(el('nav', { class: 'nav', 'aria-label': 'Principal' },
        menu.map(([ruta, texto]) => el('a', { href: `#/${ruta}`, 'aria-current': ruta === rutaActiva ? 'page' : null }, texto))));
      hijos.push(el('div', { class: 'usuario' },
        el('a', { class: 'campana', href: '#/avisos', 'aria-label': `Avisos${sesion.noLeidas ? `, ${sesion.noLeidas} sin leer` : ''}` },
          '🔔', sesion.noLeidas ? el('span', { class: 'contador' }, sesion.noLeidas > 99 ? '99+' : sesion.noLeidas) : null),
        el('span', {}, el('span', { class: 'usuario-nombre' }, sesion.usuario.nombre), ' · ',
          el('span', { class: 'usuario-rol' }, sesion.usuario.rol)),
        el('button', { type: 'button', class: 'btn chico', onclick: () => cerrarSesion() }, 'Salir')));
    }
    cab.replaceChildren(el('div', { class: 'cabecera-in' }, hijos));
  }

  async function actualizarAvisos() {
    if (!sesion.token) return;
    try {
      const r = await api('/notificaciones', { params: { no_leidas: 'true', limite: 1 } });
      if (r.no_leidas !== sesion.noLeidas) {
        sesion.noLeidas = r.no_leidas;
        pintarCabecera(rutaActual());
      }
    } catch (e) { /* silencioso: el contador no es crítico */ }
  }

  const rutaActual = () => {
    const n = (loc.hash.replace(/^#\/?/, '') || '').split('?')[0];
    return sesion.token && MENU[sesion.usuario.rol].some((m) => m[0] === n) ? n : null;
  };

  function irA(ruta) {
    if (loc.hash === `#/${ruta}`) navegar(); else loc.hash = `#/${ruta}`;
  }

  async function navegar() {
    const main = $('#vista');
    const cont = el('section', { class: 'vista' });
    if (!sesion.token) {
      pintarCabecera(null);
      main.replaceChildren(cont);
      document.title = 'Chronostur · Citas y turnos';
      vistaAuth(cont);
      return;
    }
    const menu = MENU[sesion.usuario.rol];
    const ruta = rutaActual() || menu[0][0];
    if (loc.hash !== `#/${ruta}`) history.replaceState(null, '', `#/${ruta}`);
    pintarCabecera(ruta);
    document.title = `${menu.find((m) => m[0] === ruta)[1]} · Chronostur`;
    cont.append(el('p', { class: 'cargando' }, 'Cargando…'));
    main.replaceChildren(cont);
    try {
      cont.replaceChildren();
      await VISTAS[ruta](cont);
    } catch (e) {
      if (sesion.token) cont.replaceChildren(titulo('Algo salió mal'), el('div', { class: 'tarjeta' }, el('p', { class: 'error', role: 'alert' }, e.message)));
    }
    const h1 = cont.querySelector('h1');
    if (h1) h1.focus({ preventScroll: true });
    if (ruta !== 'avisos') actualizarAvisos();
  }

  /* ================================ AUTENTICACIÓN ================================ */
  function vistaAuth(cont) {
    let modo = 'login';
    const panel = el('div', { class: 'tarjeta' });
    const catalogo = el('ul', { class: 'catalogo', 'aria-live': 'polite' }, el('li', {}, 'Cargando servicios…'));

    function pintar() {
      const pestanas = el('div', { class: 'pestanas' },
        el('button', { type: 'button', 'aria-pressed': modo === 'login', onclick: () => { modo = 'login'; pintar(); } }, 'Iniciar sesión'),
        el('button', { type: 'button', 'aria-pressed': modo === 'registro', onclick: () => { modo = 'registro'; pintar(); } }, 'Crear cuenta'));
      panel.replaceChildren(pestanas, modo === 'login' ? formLogin() : formRegistro());
      const primero = panel.querySelector('input');
      if (primero) primero.focus();
    }

    function terminar(r) {
      guardarSesion(r);
      toast(`Bienvenido, ${r.usuario.nombre}.`, 'ok');
      irA(MENU[r.usuario.rol][0][0]);
    }

    function formLogin() {
      const err = el('div', { class: 'form-error', role: 'alert' });
      const correo = el('input', { type: 'email', required: true, autocomplete: 'username', maxlength: '150' });
      const pass = el('input', { type: 'password', required: true, autocomplete: 'current-password' });
      const btn = el('button', { type: 'submit', class: 'btn primario bloque' }, 'Ingresar');
      const f = el('form', {}, err, campo('Correo electrónico', correo), campo('Contraseña', pass), btn);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        mostrarError(err, null);
        try {
          const r = await conCarga(btn, () => api('/auth/login', { method: 'POST', body: { correo: correo.value, password: pass.value } }));
          terminar(r);
        } catch (e) { mostrarError(err, e); }
      });
      return f;
    }

    function formRegistro() {
      const err = el('div', { class: 'form-error', role: 'alert' });
      const nombre = el('input', { type: 'text', required: true, minlength: '3', maxlength: '100', autocomplete: 'name' });
      const correo = el('input', { type: 'email', required: true, maxlength: '150', autocomplete: 'email' });
      const tel = el('input', { type: 'tel', maxlength: '20', autocomplete: 'tel' });
      const pass = el('input', { type: 'password', required: true, minlength: '8', maxlength: '72', autocomplete: 'new-password' });
      const btn = el('button', { type: 'submit', class: 'btn primario bloque' }, 'Crear mi cuenta');
      const f = el('form', {}, err,
        campo('Nombre completo', nombre), campo('Correo electrónico', correo),
        campo('Teléfono (opcional)', tel),
        campo('Contraseña', pass, 'Mínimo 8 caracteres, con mayúscula, minúscula y número.'), btn);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        mostrarError(err, null);
        try {
          const r = await conCarga(btn, () => api('/auth/register', {
            method: 'POST', body: { nombre: nombre.value, correo: correo.value, telefono: tel.value, password: pass.value },
          }));
          terminar(r);
        } catch (e) { mostrarError(err, e); }
      });
      return f;
    }

    cont.append(el('div', { class: 'cuadricula dos-col' },
      el('div', { class: 'hero' },
        el('h1', { tabindex: '-1' }, 'Citas y turnos sin cruces ni esperas'),
        el('p', { class: 'sub' }, 'Reserve en línea, consulte la disponibilidad en tiempo real y reciba recordatorios automáticos.'),
        el('ul', {}, el('li', {}, 'Calendario con franjas libres al instante.'),
          el('li', {}, 'Reprogramación y cancelación hasta 24 horas antes.'),
          el('li', {}, 'Avisos de confirmación, cambios y recordatorios.')),
        el('h2', {}, 'Servicios disponibles'), catalogo),
      panel));
    pintar();

    api('/servicios').then((r) => {
      catalogo.replaceChildren(...(r.servicios.length
        ? r.servicios.map((s) => el('li', {}, el('span', {}, s.nombre, el('small', {}, `${fmtMin(s.duracion_minutos)}${s.descripcion ? ' · ' + s.descripcion : ''}`)), el('strong', {}, dinero(s.tarifa))))
        : [el('li', {}, 'Aún no hay servicios publicados.')]));
    }).catch(() => catalogo.replaceChildren(el('li', {}, 'No se pudo cargar el catálogo.')));
  }

  /* ============================== LISTA Y ACCIONES DE CITAS ============================== */
  function modalReprogramar(c, alTerminar) {
    let elegido = null;
    const err = el('div', { class: 'form-error', role: 'alert' });
    const btn = el('button', { type: 'button', class: 'btn primario', disabled: true }, 'Confirmar nuevo horario');
    const sel = selectorFranjas({
      obtenerIds: () => ({ idProfesional: c.id_profesional, idServicio: c.id_servicio }),
      alElegir: (v) => { elegido = v; btn.disabled = !v; },
    });
    btn.addEventListener('click', async () => {
      mostrarError(err, null);
      try {
        await conCarga(btn, () => api(`/citas/${c.id_cita}/reprogramar`, { method: 'PATCH', body: { fecha_inicio: elegido } }));
        cerrar();
        toast('Cita reprogramada.', 'ok');
        alTerminar();
      } catch (e) { mostrarError(err, e); btn.disabled = !elegido; }
    });
    const cerrar = abrirModal('Reprogramar cita', el('div', {},
      el('p', {}, `${c.servicio_nombre} con ${c.profesional_nombre}. Horario actual: `, el('strong', {}, fmtFechaHora(c.fecha_inicio)), '.'),
      sel.nodo, err, el('div', { class: 'acciones' }, btn)));
  }

  function tarjetaCita(c, rol, alCambiar) {
    const activa = c.estado === 'pendiente' || c.estado === 'confirmada';
    const horas = (new Date(c.fecha_inicio).getTime() - Date.now()) / 3600000;
    const bloqueada = rol === 'cliente' && horas < 24;

    const accion = async (btn, fn, ok) => {
      try { await conCarga(btn, fn); toast(ok, 'ok'); alCambiar(); } catch (e) { toast(e.message, 'error'); }
    };

    const acciones = el('div', { class: 'acciones' });
    if (rol !== 'cliente' && c.estado === 'pendiente') {
      acciones.append(el('button', { type: 'button', class: 'btn primario chico', onclick: (ev) =>
        accion(ev.currentTarget, () => api(`/citas/${c.id_cita}/estado`, { method: 'PATCH', body: { estado: 'confirmada' } }), 'Cita confirmada.') }, 'Confirmar'));
    }
    if (rol !== 'cliente' && c.estado === 'confirmada') {
      acciones.append(el('button', { type: 'button', class: 'btn primario chico', onclick: (ev) =>
        accion(ev.currentTarget, () => api(`/citas/${c.id_cita}/estado`, { method: 'PATCH', body: { estado: 'atendida' } }), 'Cita marcada como atendida.') }, 'Marcar atendida'));
    }
    if (activa) {
      acciones.append(
        el('button', { type: 'button', class: 'btn chico', disabled: bloqueada, title: bloqueada ? 'Faltan menos de 24 horas' : null,
          onclick: () => modalReprogramar(c, alCambiar) }, 'Reprogramar'),
        el('button', { type: 'button', class: 'btn chico suave-peligro', disabled: bloqueada, title: bloqueada ? 'Faltan menos de 24 horas' : null,
          onclick: async (ev) => {
            const btn = ev.currentTarget;
            if (await confirmar(`¿Cancelar la cita de ${c.servicio_nombre} del ${fmtFechaHora(c.fecha_inicio)}?`, 'Sí, cancelar')) {
              accion(btn, () => api(`/citas/${c.id_cita}/cancelar`, { method: 'PATCH' }), 'Cita cancelada.');
            }
          } }, 'Cancelar'));
    }

    const quien = rol === 'cliente' ? `Con ${c.profesional_nombre}`
      : rol === 'profesional' ? `Cliente: ${c.cliente_nombre}`
        : `Cliente: ${c.cliente_nombre} · Profesional: ${c.profesional_nombre}`;

    return el('article', { class: `cita ${c.estado}` },
      el('div', { class: 'cita-cab' }, el('h3', {}, c.servicio_nombre), badge(c.estado)),
      el('p', { class: 'fecha' }, `${fmtFechaHora(c.fecha_inicio)} – ${fmtHora(c.fecha_fin)}`),
      el('p', { class: 'meta' }, quien),
      el('p', { class: 'meta' }, `${fmtMin(c.duracion_minutos)} · ${dinero(c.tarifa)}`),
      c.observaciones ? el('p', { class: 'meta' }, `Nota: ${c.observaciones}`) : null,
      activa && bloqueada ? el('p', { class: 'ayuda' }, 'Faltan menos de 24 horas: ya no puede reprogramar ni cancelar. Contacte al profesional.') : null,
      acciones.childElementCount ? acciones : null);
  }

  async function listaCitas(cont, { rol, filtroProfesional = false, desdeHoy = false }) {
    let profesionales = [];
    if (filtroProfesional) profesionales = (await api('/usuarios/profesionales')).profesionales;

    const fEstado = el('select', {}, opcion('', 'Todos'), Object.entries(ESTADOS).map(([v, t]) => opcion(v, t)));
    const fDesde = el('input', { type: 'date' });
    const fHasta = el('input', { type: 'date' });
    const fOrden = el('select', {}, opcion('asc', 'Más próximas primero'), opcion('desc', 'Más recientes primero'));
    const fProf = filtroProfesional ? el('select', {}, opcion('', 'Todos'), profesionales.map((p) => opcion(p.id_usuario, p.nombre))) : null;
    if (desdeHoy) fDesde.value = hoyYMD();

    const lista = el('div', { class: 'lista-citas' });
    const pie = el('div', { class: 'pie-lista' });
    const err = el('div', { class: 'form-error', role: 'alert' });
    const LIMITE = 20;
    let offset = 0;
    let version = 0;

    async function cargar(reiniciar) {
      const miVersion = ++version;
      if (reiniciar) { offset = 0; lista.replaceChildren(); pie.replaceChildren(); }
      mostrarError(err, null);
      try {
        const r = await api('/citas', { params: {
          estado: fEstado.value, desde: fDesde.value, hasta: fHasta.value, orden: fOrden.value,
          id_profesional: fProf ? fProf.value : '', limite: LIMITE, offset,
        } });
        if (miVersion !== version) return;
        r.citas.forEach((c) => lista.append(tarjetaCita(c, rol, () => cargar(true))));
        offset += r.citas.length;
        pie.replaceChildren();
        if (!r.total) pie.append(el('p', { class: 'vacio' }, 'No hay citas con esos filtros.'));
        else {
          pie.append(el('p', {}, `Mostrando ${offset} de ${r.total}`));
          if (offset < r.total) pie.append(el('button', { type: 'button', class: 'btn', onclick: () => cargar(false) }, 'Cargar más'));
        }
      } catch (e) { if (miVersion === version) mostrarError(err, e); }
    }

    const form = el('form', { class: 'tarjeta' },
      el('div', { class: 'fila-form' },
        campo('Estado', fEstado), campo('Desde', fDesde), campo('Hasta', fHasta),
        fProf ? campo('Profesional', fProf) : null, campo('Orden', fOrden),
        el('div', { class: 'campo' }, el('button', { type: 'submit', class: 'btn primario' }, 'Filtrar'))));
    form.addEventListener('submit', (ev) => { ev.preventDefault(); cargar(true); });

    cont.append(form, err, lista, pie);
    await cargar(true);
  }

  /* ================================== VISTAS: CLIENTE ================================== */
  async function vistaReservar(cont) {
    const [rs, rp] = await Promise.all([api('/servicios'), api('/usuarios/profesionales')]);
    const servicios = rs.servicios;
    const profesionales = rp.profesionales;

    cont.append(titulo('Reservar una cita', 'Elija el servicio, el profesional y una franja disponible.'));
    if (!servicios.length || !profesionales.length) {
      cont.append(el('div', { class: 'tarjeta vacio' }, 'Aún no hay servicios o profesionales disponibles. Intente más tarde.'));
      return;
    }

    let franja = null;
    const err = el('div', { class: 'form-error', role: 'alert' });
    const selServ = el('select', {}, opcion('', 'Seleccione…'),
      servicios.map((s) => opcion(s.id_servicio, `${s.nombre} · ${fmtMin(s.duracion_minutos)} · ${dinero(s.tarifa)}`)));
    const selProf = el('select', {}, opcion('', 'Seleccione…'),
      profesionales.map((p) => opcion(p.id_usuario, p.especialidad ? `${p.nombre} · ${p.especialidad}` : p.nombre)));
    const obs = el('textarea', { maxlength: '500', placeholder: 'Información adicional para el profesional (opcional)' });
    const rep = el('select', {}, opcion('', 'No repetir'),
      Array.from({ length: 11 }, (_, i) => opcion(i + 2, `Cada semana, ${i + 2} citas en total`)));
    const btn = el('button', { type: 'submit', class: 'btn primario', disabled: true }, 'Confirmar reserva');
    const resumen = el('p', { class: 'ayuda', 'aria-live': 'polite' });

    const sel = selectorFranjas({
      obtenerIds: () => ({ idProfesional: selProf.value, idServicio: selServ.value }),
      alElegir: (v) => {
        franja = v;
        btn.disabled = !v;
        resumen.textContent = v ? `Reservará el ${fmtFechaLarga(v)} a las ${fmtHora(v)}` : '';
      },
    });
    selServ.addEventListener('change', sel.cargar);
    selProf.addEventListener('change', sel.cargar);

    const form = el('form', { class: 'tarjeta' }, err,
      el('div', { class: 'fila-form' }, campo('Servicio', selServ), campo('Profesional', selProf)),
      sel.nodo, resumen,
      campo('Observaciones', obs), campo('Repetición', rep, 'Opcional: agenda la misma franja las semanas siguientes.'),
      el('p', { class: 'ayuda' }, 'Podrá reprogramar o cancelar hasta 24 horas antes de la cita.'),
      el('div', { class: 'acciones' }, btn));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      mostrarError(err, null);
      const body = {
        id_profesional: Number(selProf.value), id_servicio: Number(selServ.value),
        fecha_inicio: franja, observaciones: obs.value,
      };
      if (rep.value) body.repetir_semanas = Number(rep.value);
      try {
        const r = await conCarga(btn, () => api('/citas', { method: 'POST', body }));
        toast(r.mensaje, 'ok');
        irA('mis-citas');
      } catch (e) { mostrarError(err, e); btn.disabled = !franja; sel.cargar(); }
    });
    cont.append(form);
  }

  const vistaMisCitas = async (cont) => {
    cont.append(titulo('Mis citas', 'Consulte, reprograme o cancele sus citas.'));
    await listaCitas(cont, { rol: 'cliente' });
  };

  /* ============================== VISTAS: PROFESIONAL ============================== */
  const vistaAgenda = async (cont) => {
    cont.append(titulo('Mi agenda', 'Citas asignadas a usted. Confirme, atienda o reprograme.'));
    await listaCitas(cont, { rol: 'profesional', desdeHoy: true });
  };

  /** Gestor semanal de horarios de un profesional. */
  async function gestorHorarios(idProfesional) {
    const raiz = el('div', {});
    const err = el('div', { class: 'form-error', role: 'alert' });

    async function pintar() {
      const { horarios } = await api('/horarios', { params: { id_profesional: idProfesional } });
      const filas = ORDEN_DIAS.map((d) => {
        const bloques = horarios.filter((h) => h.dia_semana === d);
        return el('tr', {}, el('th', { scope: 'row' }, DIAS[d]), el('td', {},
          bloques.length ? bloques.map((h) => el('span', { class: 'chip' }, `${h.hora_inicio} – ${h.hora_fin}`,
            el('button', { type: 'button', 'aria-label': `Eliminar bloque ${h.hora_inicio} a ${h.hora_fin} del ${DIAS[d]}`, onclick: async () => {
              if (!(await confirmar(`¿Eliminar el bloque ${h.hora_inicio} – ${h.hora_fin} del ${DIAS[d]}?`, 'Eliminar'))) return;
              try { await api(`/horarios/${h.id_horario}`, { method: 'DELETE' }); toast('Bloque eliminado.', 'ok'); pintar(); } catch (e) { toast(e.message, 'error'); }
            } }, '×')))
            : el('span', { class: 'ayuda' }, 'Sin atención')));
      });

      const dia = el('select', {}, ORDEN_DIAS.map((d) => opcion(d, DIAS[d])));
      const ini = el('input', { type: 'time', required: true, value: '08:00' });
      const fin = el('input', { type: 'time', required: true, value: '12:00' });
      const btn = el('button', { type: 'submit', class: 'btn primario' }, 'Agregar bloque');
      const form = el('form', { class: 'fila-form' }, campo('Día', dia), campo('Desde', ini), campo('Hasta', fin),
        el('div', { class: 'campo' }, btn));
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        mostrarError(err, null);
        try {
          await conCarga(btn, () => api('/horarios', { method: 'POST', body: {
            id_profesional: idProfesional, dia_semana: Number(dia.value), hora_inicio: ini.value, hora_fin: fin.value,
          } }));
          toast('Bloque agregado.', 'ok');
          pintar();
        } catch (e) { mostrarError(err, e); }
      });

      raiz.replaceChildren(
        el('div', { class: 'tabla-wrap' }, el('table', {}, el('tbody', {}, filas))),
        el('div', { class: 'tarjeta' }, el('h2', {}, 'Agregar bloque de atención'), err, form));
    }
    await pintar();
    return raiz;
  }

  const vistaDisponibilidad = async (cont) => {
    cont.append(titulo('Mi horario de atención', 'Defina los bloques en los que recibe citas. Los clientes solo verán franjas dentro de estos bloques.'));
    cont.append(await gestorHorarios(sesion.usuario.id_usuario));
  };

  /* =============================== VISTAS: ADMINISTRADOR =============================== */
  function barra(etiqueta, valor, maximo, texto, alta) {
    const pct = maximo ? Math.min(100, Math.round((valor / maximo) * 100)) : 0;
    const relleno = el('div', { class: `barra-relleno${alta ? ' alta' : ''}` });
    relleno.style.width = `${pct}%`;
    return el('div', { class: 'barra' },
      el('div', { class: 'barra-cab' }, el('span', {}, etiqueta), el('strong', {}, texto)),
      el('div', { class: 'barra-pista', role: 'img', 'aria-label': `${etiqueta}: ${texto}` }, relleno));
  }

  async function vistaPanel(cont) {
    cont.append(titulo('Panel de ocupación', 'Indicadores de uso de la agenda en el rango seleccionado.'));
    const desde = el('input', { type: 'date', value: hace(30) });
    const hasta = el('input', { type: 'date', value: hoyYMD() });
    const salida = el('div', {});
    const err = el('div', { class: 'form-error', role: 'alert' });

    async function cargar() {
      mostrarError(err, null);
      salida.replaceChildren(el('p', { class: 'cargando' }, 'Calculando…'));
      try {
        const m = await api('/metricas/ocupacion', { params: { desde: desde.value, hasta: hasta.value } });
        const maxEstado = Math.max(1, ...m.por_estado.map((x) => x.total));
        const maxServ = Math.max(1, ...m.servicios_mas_solicitados.map((x) => x.total));
        const maxDia = Math.max(1, ...m.citas_por_dia.map((x) => x.total));
        const barrasDias = el('div', { class: 'dias', role: 'img', 'aria-label': 'Citas por día' });
        m.citas_por_dia.forEach((d) => {
          const b = el('div', { title: `${d.fecha}: ${d.total} cita(s)` });
          b.style.height = `${Math.round((d.total / maxDia) * 100)}%`;
          barrasDias.append(b);
        });
        salida.replaceChildren(
          el('div', { class: 'cuadricula tres-col' },
            el('div', { class: 'tarjeta dato' }, el('strong', {}, m.total_citas), el('span', {}, 'Citas en el rango')),
            el('div', { class: 'tarjeta dato' }, el('strong', {}, `${m.tasa_cancelacion_pct}%`), el('span', {}, 'Tasa de cancelación')),
            el('div', { class: 'tarjeta dato' }, el('strong', {}, m.ocupacion_por_profesional.length), el('span', {}, 'Profesionales con horario'))),
          el('div', { class: 'cuadricula dos-col' },
            el('div', { class: 'tarjeta' }, el('h2', {}, 'Ocupación por profesional'),
              m.ocupacion_por_profesional.length
                ? m.ocupacion_por_profesional.map((p) => barra(p.nombre, p.ocupacion_pct, 100,
                  `${p.ocupacion_pct}% · ${fmtMin(p.minutos_reservados)} de ${fmtMin(p.minutos_disponibles)}`, p.ocupacion_pct >= 85))
                : el('p', { class: 'vacio' }, 'Sin profesionales con horario configurado.')),
            el('div', { class: 'tarjeta' }, el('h2', {}, 'Citas por estado'),
              m.por_estado.length ? m.por_estado.map((x) => barra(ESTADOS[x.estado] || x.estado, x.total, maxEstado, String(x.total)))
                : el('p', { class: 'vacio' }, 'Sin citas en el rango.')),
            el('div', { class: 'tarjeta' }, el('h2', {}, 'Servicios más solicitados'),
              m.servicios_mas_solicitados.length ? m.servicios_mas_solicitados.map((x) => barra(x.nombre, x.total, maxServ, String(x.total)))
                : el('p', { class: 'vacio' }, 'Sin datos.')),
            el('div', { class: 'tarjeta' }, el('h2', {}, 'Citas por día'),
              m.citas_por_dia.length ? barrasDias : el('p', { class: 'vacio' }, 'Sin datos.'))));
      } catch (e) { salida.replaceChildren(); mostrarError(err, e); }
    }

    const form = el('form', { class: 'tarjeta' }, el('div', { class: 'fila-form' }, campo('Desde', desde), campo('Hasta', hasta),
      el('div', { class: 'campo' }, el('button', { type: 'submit', class: 'btn primario' }, 'Actualizar'))));
    form.addEventListener('submit', (ev) => { ev.preventDefault(); cargar(); });
    cont.append(form, err, salida);
    await cargar();
  }

  const vistaCitasAdmin = async (cont) => {
    cont.append(titulo('Todas las citas', 'Supervise y gestione las citas de toda la plataforma.'));
    await listaCitas(cont, { rol: 'administrador', filtroProfesional: true });
  };

  async function vistaServicios(cont) {
    cont.append(titulo('Catálogo de servicios', 'Cree, edite y active o desactive los servicios que se pueden reservar.'));
    const err = el('div', { class: 'form-error', role: 'alert' });
    const cuerpo = el('div', {});
    let editando = null;

    const nombre = el('input', { type: 'text', required: true, minlength: '3', maxlength: '120' });
    const desc = el('textarea', { maxlength: '500' });
    const dur = el('input', { type: 'number', required: true, min: '5', max: '480', step: '1', value: '30' });
    const tarifa = el('input', { type: 'number', required: true, min: '0', step: 'any', value: '0' });
    const btn = el('button', { type: 'submit', class: 'btn primario' }, 'Crear servicio');
    const btnCancelar = el('button', { type: 'button', class: 'btn', hidden: true }, 'Cancelar edición');
    const tituloForm = el('h2', {}, 'Nuevo servicio');

    function resetForm() {
      editando = null;
      nombre.value = ''; desc.value = ''; dur.value = '30'; tarifa.value = '0';
      btn.textContent = 'Crear servicio'; tituloForm.textContent = 'Nuevo servicio'; btnCancelar.hidden = true;
    }
    btnCancelar.addEventListener('click', resetForm);

    const form = el('form', { class: 'tarjeta' }, tituloForm, err,
      el('div', { class: 'fila-form' }, campo('Nombre', nombre), campo('Duración (minutos)', dur), campo('Tarifa (COP)', tarifa)),
      campo('Descripción', desc), el('div', { class: 'acciones' }, btn, btnCancelar));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      mostrarError(err, null);
      const body = { nombre: nombre.value, descripcion: desc.value, duracion_minutos: Number(dur.value), tarifa: Number(tarifa.value) };
      try {
        await conCarga(btn, () => (editando
          ? api(`/servicios/${editando}`, { method: 'PUT', body })
          : api('/servicios', { method: 'POST', body })));
        toast(editando ? 'Servicio actualizado.' : 'Servicio creado.', 'ok');
        resetForm();
        await pintar();
      } catch (e) { mostrarError(err, e); }
    });

    async function pintar() {
      const { servicios } = await api('/servicios/todos');
      cuerpo.replaceChildren(el('div', { class: 'tabla-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Servicio', 'Duración', 'Tarifa', 'Estado', 'Acciones'].map((t) => el('th', { scope: 'col' }, t)))),
        el('tbody', {}, servicios.length ? servicios.map((s) => el('tr', {},
          el('td', {}, el('strong', {}, s.nombre), s.descripcion ? el('div', { class: 'ayuda' }, s.descripcion) : null),
          el('td', {}, fmtMin(s.duracion_minutos)), el('td', {}, dinero(s.tarifa)),
          el('td', {}, el('span', { class: `badge ${s.activo ? 'activo' : 'inactivo'}` }, s.activo ? 'Activo' : 'Inactivo')),
          el('td', {}, el('div', { class: 'celda-acciones' },
            el('button', { type: 'button', class: 'btn chico', onclick: () => {
              editando = s.id_servicio; nombre.value = s.nombre; desc.value = s.descripcion || '';
              dur.value = s.duracion_minutos; tarifa.value = s.tarifa;
              btn.textContent = 'Guardar cambios'; tituloForm.textContent = `Editar: ${s.nombre}`; btnCancelar.hidden = false;
              nombre.focus(); form.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } }, 'Editar'),
            el('button', { type: 'button', class: 'btn chico', onclick: async () => {
              try { await api(`/servicios/${s.id_servicio}`, { method: 'PUT', body: { activo: !s.activo } }); toast(s.activo ? 'Servicio desactivado.' : 'Servicio activado.', 'ok'); pintar(); }
              catch (e) { toast(e.message, 'error'); }
            } }, s.activo ? 'Desactivar' : 'Activar')))))
          : [el('tr', {}, el('td', { colspan: '5', class: 'vacio' }, 'No hay servicios registrados.'))]))));
    }
    cont.append(form, cuerpo);
    await pintar();
  }

  async function vistaUsuarios(cont) {
    cont.append(titulo('Usuarios y roles', 'Dé de alta profesionales o administradores y gestione el acceso de cada cuenta.'));
    const errCrear = el('div', { class: 'form-error', role: 'alert' });
    const tabla = el('div', {});
    const fRol = el('select', {}, opcion('', 'Todos'), opcion('cliente', 'Cliente'), opcion('profesional', 'Profesional'), opcion('administrador', 'Administrador'));
    const fQ = el('input', { type: 'search', placeholder: 'Nombre o correo', maxlength: '60' });

    const nombre = el('input', { type: 'text', required: true, minlength: '3', maxlength: '100' });
    const correo = el('input', { type: 'email', required: true, maxlength: '150' });
    const tel = el('input', { type: 'tel', maxlength: '20' });
    const pass = el('input', { type: 'password', required: true, minlength: '8', maxlength: '72', autocomplete: 'new-password' });
    const rol = el('select', {}, opcion('profesional', 'Profesional'), opcion('administrador', 'Administrador'), opcion('cliente', 'Cliente'));
    const esp = el('input', { type: 'text', maxlength: '100', placeholder: 'Ej. Consultoría técnica' });
    const btn = el('button', { type: 'submit', class: 'btn primario' }, 'Crear usuario');
    const formCrear = el('form', { class: 'tarjeta' }, errCrear,
      el('div', { class: 'fila-form' }, campo('Nombre completo', nombre), campo('Correo', correo), campo('Teléfono', tel)),
      el('div', { class: 'fila-form' }, campo('Contraseña inicial', pass, 'Mayúscula, minúscula y número (mín. 8).'), campo('Rol', rol), campo('Especialidad', esp)),
      el('div', { class: 'acciones' }, btn));
    formCrear.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      mostrarError(errCrear, null);
      try {
        await conCarga(btn, () => api('/usuarios', { method: 'POST', body: {
          nombre: nombre.value, correo: correo.value, telefono: tel.value, password: pass.value, rol: rol.value, especialidad: esp.value,
        } }));
        toast('Usuario creado.', 'ok');
        formCrear.reset();
        await pintar();
      } catch (e) { mostrarError(errCrear, e); }
    });

    async function pintar() {
      const { usuarios } = await api('/usuarios', { params: { rol: fRol.value, q: fQ.value.trim() } });
      const yo = sesion.usuario.id_usuario;
      const cambiar = async (u, body, ok) => {
        try { await api(`/usuarios/${u.id_usuario}`, { method: 'PATCH', body }); toast(ok, 'ok'); } catch (e) { toast(e.message, 'error'); }
        pintar();
      };
      tabla.replaceChildren(el('div', { class: 'tabla-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Nombre', 'Contacto', 'Rol', 'Estado', 'Acciones'].map((t) => el('th', { scope: 'col' }, t)))),
        el('tbody', {}, usuarios.length ? usuarios.map((u) => {
          const selRol = el('select', { 'aria-label': `Rol de ${u.nombre}`, disabled: u.id_usuario === yo },
            ['cliente', 'profesional', 'administrador'].map((r) => opcion(r, r[0].toUpperCase() + r.slice(1), r === u.rol)));
          selRol.addEventListener('change', async () => {
            if (await confirmar(`¿Cambiar el rol de ${u.nombre} a «${selRol.value}»?`, 'Cambiar rol')) cambiar(u, { rol: selRol.value }, 'Rol actualizado.');
            else selRol.value = u.rol;
          });
          return el('tr', {},
            el('td', {}, el('strong', {}, u.nombre), u.especialidad ? el('div', { class: 'ayuda' }, u.especialidad) : null),
            el('td', {}, u.correo, u.telefono ? el('div', { class: 'ayuda' }, u.telefono) : null),
            el('td', {}, selRol),
            el('td', {}, el('span', { class: `badge ${u.activo ? 'activo' : 'inactivo'}` }, u.activo ? 'Activo' : 'Inactivo')),
            el('td', {}, el('button', { type: 'button', class: 'btn chico', disabled: u.id_usuario === yo,
              onclick: () => cambiar(u, { activo: !u.activo }, u.activo ? 'Cuenta desactivada.' : 'Cuenta activada.') }, u.activo ? 'Desactivar' : 'Activar')));
        }) : [el('tr', {}, el('td', { colspan: '5', class: 'vacio' }, 'Sin resultados.'))]))));
    }

    const filtros = el('form', { class: 'tarjeta' }, el('div', { class: 'fila-form' }, campo('Rol', fRol), campo('Buscar', fQ),
      el('div', { class: 'campo' }, el('button', { type: 'submit', class: 'btn primario' }, 'Filtrar'))));
    filtros.addEventListener('submit', (ev) => { ev.preventDefault(); pintar().catch((e) => toast(e.message, 'error')); });

    cont.append(el('details', { class: 'tarjeta' }, el('summary', {}, 'Crear nuevo usuario'), formCrear), filtros, tabla);
    await pintar();
  }

  async function vistaHorariosAdmin(cont) {
    cont.append(titulo('Horarios de atención', 'Configure los bloques de atención de cada profesional.'));
    const { profesionales } = await api('/usuarios/profesionales');
    if (!profesionales.length) {
      cont.append(el('div', { class: 'tarjeta vacio' }, 'Aún no hay profesionales. Créelos en la sección «Usuarios».'));
      return;
    }
    const sel = el('select', {}, profesionales.map((p) => opcion(p.id_usuario, p.nombre)));
    const zona = el('div', {});
    async function cargar() {
      zona.replaceChildren(el('p', { class: 'cargando' }, 'Cargando…'));
      try { zona.replaceChildren(await gestorHorarios(Number(sel.value))); } catch (e) { zona.replaceChildren(el('p', { class: 'error', role: 'alert' }, e.message)); }
    }
    sel.addEventListener('change', cargar);
    cont.append(el('div', { class: 'tarjeta' }, campo('Profesional', sel)), zona);
    await cargar();
  }

  /* ================================== AVISOS ================================== */
  async function vistaAvisos(cont) {
    cont.append(titulo('Avisos', 'Confirmaciones, cambios y recordatorios de sus citas.'));
    const lista = el('div', {});
    const acciones = el('div', { class: 'acciones' });

    async function pintar() {
      const r = await api('/notificaciones', { params: { limite: 50 } });
      sesion.noLeidas = r.no_leidas;
      pintarCabecera('avisos');
      lista.replaceChildren(...(r.notificaciones.length ? r.notificaciones.map((n) => el('button', {
        type: 'button', class: `aviso${n.leida ? '' : ' nuevo'}`,
        title: n.leida ? null : 'Marcar como leído',
        onclick: async () => {
          if (n.leida) return;
          try { await api(`/notificaciones/${n.id_notificacion}/leida`, { method: 'PATCH' }); pintar(); } catch (e) { toast(e.message, 'error'); }
        },
      }, el('div', {}, el('div', { class: 'aviso-tipo' }, TIPOS_AVISO[n.tipo] || n.tipo, n.leida ? '' : ' · nuevo'),
        el('div', {}, n.mensaje), el('small', {}, fmtFechaHora(n.creado_en))))) : [el('p', { class: 'vacio' }, 'No tiene avisos por ahora.')]));
    }

    acciones.append(el('button', { type: 'button', class: 'btn', onclick: async () => {
      try { await api('/notificaciones/leidas', { method: 'PATCH' }); toast('Avisos marcados como leídos.', 'ok'); pintar(); } catch (e) { toast(e.message, 'error'); }
    } }, 'Marcar todos como leídos'));
    if (sesion.usuario.rol === 'administrador') {
      acciones.append(el('button', { type: 'button', class: 'btn', onclick: async (ev) => {
        try { const r = await conCarga(ev.currentTarget, () => api('/notificaciones/recordatorios', { method: 'POST' })); toast(r.mensaje, 'ok'); pintar(); }
        catch (e) { toast(e.message, 'error'); }
      } }, 'Generar recordatorios ahora'));
    }
    cont.append(acciones, lista);
    await pintar();
  }

  /* ================================== ARRANQUE ================================== */
  const VISTAS = {
    reservar: vistaReservar, 'mis-citas': vistaMisCitas,
    agenda: vistaAgenda, disponibilidad: vistaDisponibilidad,
    panel: vistaPanel, citas: vistaCitasAdmin, servicios: vistaServicios, usuarios: vistaUsuarios, horarios: vistaHorariosAdmin,
    avisos: vistaAvisos,
  };

  window.addEventListener('hashchange', navegar);
  setInterval(actualizarAvisos, 60000);
  navegar();
})();
