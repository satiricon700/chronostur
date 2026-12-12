# Chronostur v1.0

Plataforma web para reservar, reprogramar, cancelar y gestionar citas y turnos en servicios profesionales y negocios.
Elimina cruces de horarios, esperas e inasistencias mediante agenda en línea, validación de disponibilidad en tiempo real y notificaciones.

**Autor:** David Hernández Viloria · SENA – Análisis y Desarrollo de Software (ficha 3186635) · Barbosa, Antioquia

| Capa | Tecnología |
|---|---|
| Frontend | HTML5, CSS3, JavaScript (SPA sin dependencias, consume la API con `fetch` y JWT) |
| Backend | Node.js 18.13+ (recomendado 20 LTS), Express (API REST, arquitectura MVC por capas) |
| Base de datos | PostgreSQL 15 · conexión única con patrón **Singleton** (`PostgreSQLConnectionManager`) |
| Seguridad | `bcrypt`, JWT (HS256), `helmet`, CORS, límites de intentos, consultas parametrizadas, HTTPS |
| Despliegue | Docker Compose · Nginx (proxy inverso) · Let's Encrypt · respaldos diarios |
| Calidad | Pruebas con `node:test` (unitarias + integración) · GitHub Actions |

## Estructura

```
chronostur/
├── backend/
│   ├── database/        schema.sql (esquema + datos semilla) · init.js
│   ├── src/             config/ (Singleton) · routes/ · controllers/ · services/ · middlewares/ · utils/
│   └── tests/           unit/ · integration/ · helpers/ · run.js
├── frontend/            index.html · css/ · js/app.js
├── deploy/              nginx/ · init-ssl.sh · renovar-ssl.sh · backup-loop.sh · restore.sh
├── Dockerfile · docker-compose.yml · .env.example
└── .github/workflows/ci.yml
```

---

## 1. Ejecución local (sin Docker)

**Requisitos:** Node.js 18.13 o superior, PostgreSQL 13 o superior (con la extensión `btree_gist`, incluida en el paquete estándar).

```bash
# 1) Crear la base de datos
createdb -U postgres chronostur

# 2) Configurar el backend
cd backend
cp .env.example .env          # editar DB_PASSWORD y JWT_SECRET (mínimo 32 caracteres)
npm install

# 3) Crear tablas y datos semilla (ATENCIÓN: borra y recrea las tablas)
npm run db:init

# 4) Iniciar
npm start                     # http://localhost:3000  (API + frontend)
```

`npm run db:init` se **niega a ejecutarse si la base ya tiene usuarios**, para no borrar datos por accidente. Para reiniciarla a propósito: `npm run db:init -- --force` (haga un respaldo antes).

**Cuentas semilla** (contraseña definida en `SEED_PASSWORD`, por defecto `Chronostur2026*`):

| Rol | Correo |
|---|---|
| Administrador | `admin@chronostur.com` |
| Profesional | `marcela@chronostur.com`, `carlos@chronostur.com` |
| Cliente | `laura@correo.com` |

Verificación rápida: `curl http://localhost:3000/api/health` → `{"estado":"ok", ...}`

> **Desarrollo con Live Server (puerto 5500):** el frontend detecta que no está en el puerto 3000 y apunta a `http://localhost:3000/api`. Añada su origen a `CORS_ORIGIN` en `backend/.env`.

---

## 2. Pruebas

```bash
cd backend
npm test                      # unitarias: 119 pruebas, sin base de datos ni red
npm run test:integration      # integración: 35 pruebas contra un servidor en marcha
```

**Unitarias** (`tests/unit`): validadores, zona horaria y generación de franjas, Singleton (incluye commit/rollback de transacciones), autenticación (bcrypt, JWT, rol vigente tomado de la BD, token vencido/manipulado/`alg:none`), control de acceso por rol y todas las reglas de negocio de citas (solapamiento, horario de atención, regla de 24 h, citas recurrentes, máquina de estados, permisos). Usan un `pg` simulado en memoria: validan la **lógica**, no el SQL.

**Integración** (`tests/integration`): usan HTTP contra la API real y PostgreSQL. Verifican lo que los dobles no pueden: el SQL real, la restricción `EXCLUDE` anti-solapamiento, permisos por rol, escalada de privilegios en el registro, inyección SQL en el login y **concurrencia** (6 reservas simultáneas de la misma franja → exactamente 1 éxito).

```bash
# Terminal 1                       # Terminal 2
npm run db:init && npm start       BASE_URL=http://localhost:3000 npm run test:integration
```

Las pruebas de integración crean datos con sufijo único y los cancelan o desactivan al terminar. Si repite la suite muchas veces seguidas puede alcanzar el límite de intentos de login; defina `LOGIN_MAX_INTENTOS=1000` y `REGISTRO_MAX_POR_HORA=1000` solo en el entorno de pruebas.

**Integración continua:** `.github/workflows/ci.yml` ejecuta las unitarias en Node 20 y 22 y las de integración con un PostgreSQL de servicio en cada *push* y *pull request*.

---

## 3. Despliegue en un servidor (Docker + Nginx + SSL)

**Servidor mínimo recomendado:** Ubuntu Server 22.04 LTS, 4 vCPU, 8 GB de RAM, 200 GB SSD, IP pública y un dominio.

### 3.1 Preparar el servidor

```bash
# Docker y Compose
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # cerrar sesión y volver a entrar

# Firewall: solo SSH, HTTP y HTTPS (la API y la BD NO se exponen)
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

Cree en su proveedor de DNS un registro **A** que apunte su dominio (p. ej. `citas.midominio.com`) a la IP del servidor.

### 3.2 Configurar y construir

```bash
sudo mkdir -p /opt/chronostur && sudo chown $USER /opt/chronostur
git clone https://github.com/<usuario>/<repositorio>.git /opt/chronostur && cd /opt/chronostur

cp .env.example .env
nano .env     # DOMINIO, EMAIL_SSL, DB_PASSWORD, JWT_SECRET, SEED_PASSWORD (todos obligatorios)
#   openssl rand -base64 24   → DB_PASSWORD
#   openssl rand -hex 48      → JWT_SECRET

docker compose build api
docker compose up -d db
docker compose run --rm api node database/init.js     # crea tablas y cuentas semilla (solo la primera vez)
```

### 3.3 Certificado SSL (Let's Encrypt)

```bash
./deploy/init-ssl.sh
```

El script crea un certificado temporal, inicia Nginx, solicita el real por el método *webroot* y recarga Nginx. Con `SSL_STAGING=1` (valor por defecto) emite un certificado **de prueba**: úselo primero para no agotar los límites de Let's Encrypt; cuando todo funcione, ponga `SSL_STAGING=0`, borre `deploy/certbot/conf` y repita el script.

Renovación automática (los certificados duran 90 días):

```bash
crontab -e
0 3 * * * cd /opt/chronostur && ./deploy/renovar-ssl.sh >> /var/log/chronostur-ssl.log 2>&1
```

### 3.4 Iniciar todo y verificar

```bash
docker compose up -d
docker compose ps                                  # db, api, nginx, backup → "healthy"/"running"
curl -fsS https://TU_DOMINIO/api/health
curl -sI http://TU_DOMINIO | head -1               # debe redirigir (301) a HTTPS
```

Ingrese a `https://TU_DOMINIO` con `admin@chronostur.com` y la `SEED_PASSWORD` configurada.

> **Seguridad antes de abrir al público:** las cuentas semilla son de demostración y comparten una misma contraseña. Use una `SEED_PASSWORD` fuerte y, tras crear sus profesionales reales desde *Usuarios*, **desactive** las cuentas de demostración (`marcela`, `carlos`, `laura`).

---

## 4. Respaldos y restauración

El servicio `backup` genera un respaldo comprimido **al iniciar y todos los días** a `BACKUP_HORA` (UTC; 07:00 UTC = 02:00 en Colombia), guarda `BACKUP_RETENTION_DAYS` días (14 por defecto) en `./backups/` y escribe en un archivo temporal que renombra al terminar (nunca queda un respaldo a medias).

```bash
ls -lh backups/
docker compose logs backup --tail 20

# Verificar que un respaldo SÍ se puede restaurar (no toca la base real) — hágalo periódicamente
./deploy/restore.sh --prueba backups/chronostur_YYYYMMDD_HHMMSS.sql.gz

# Restaurar sobre la base real (pide confirmación, hace un respaldo previo y detiene la API mientras restaura)
./deploy/restore.sh --real backups/chronostur_YYYYMMDD_HHMMSS.sql.gz
```

Recomendación: copie `./backups/` a otro equipo o almacenamiento externo (por ejemplo `rclone` o `rsync` por cron); un respaldo en el mismo disco no protege contra la pérdida del servidor.

---

## 5. Actualizar la aplicación

```bash
cd /opt/chronostur
git pull
docker compose build api
docker compose up -d --no-deps api      # recrea solo la API; la base de datos y Nginx no se tocan
docker compose ps && curl -fsS https://TU_DOMINIO/api/health
```

La actualización deja la API fuera de servicio unos pocos segundos (Nginx responde 502 mientras arranca el nuevo contenedor). Una actualización sin ningún corte requeriría al menos dos réplicas de la API detrás de Nginx; con una sola instancia el corte es breve pero existe.

**Cambios de esquema:** `schema.sql` recrea las tablas y **no sirve para actualizar** una base con datos. Los cambios posteriores a la primera instalación deben aplicarse con scripts de migración (`ALTER TABLE ...`) previo respaldo.

## 6. Operación diaria

```bash
docker compose logs -f api            # registros de la API
docker compose logs -f nginx          # accesos y errores del proxy
docker compose restart api            # reiniciar solo la API
docker compose exec db psql -U chronostur chronostur     # consola SQL
docker stats                          # CPU/RAM por contenedor
```

## 7. Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `JWT_SECRET es obligatorio...` al iniciar | Variable vacía o de menos de 32 caracteres | Defina `JWT_SECRET` (`openssl rand -hex 48`) |
| `No fue posible conectar a PostgreSQL` | Credenciales distintas o BD no lista | Revise `DB_*` en `.env` · `docker compose logs db` |
| `init.js`: «La base ya contiene N usuarios» | Protección contra borrado | Es intencional. Use `-- --force` solo tras un respaldo |
| Nginx se reinicia en bucle | Falta el certificado | Ejecute `./deploy/init-ssl.sh` |
| Certbot: *Timeout during connect* / *unauthorized* | DNS sin propagar o puerto 80 cerrado | Verifique el registro A y `ufw status` |
| 502 Bad Gateway | La API no está lista o cayó | `docker compose ps` · `docker compose logs api` |
| 429 Too Many Requests | Límite de intentos (Nginx o API) | Espere unos minutos; ajuste los límites si procede |
| En local la página carga sin estilos | Se abrió el HTML con `file://` | Abra `http://localhost:3000` |

## 8. Limitaciones conocidas

- **Las notificaciones se registran pero no se envían:** se guardan con `enviada = FALSE`. Falta conectar un proveedor (Nodemailer/Mailgun o WhatsApp) en `notificacionService.registrar`.
- **No hay cambio ni recuperación de contraseña** desde la interfaz.
- **Una sola instancia de la API:** no hay alta disponibilidad real; el RNF de 24/7 depende de la fiabilidad del servidor y de los respaldos.
- **Las migraciones de esquema son manuales** (ver sección 5).
- Zona horaria fija de Colombia (UTC-5, sin horario de verano).
# chronostur
# chronostur
