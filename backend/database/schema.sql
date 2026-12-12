-- =====================================================================
-- Chronostur v1.0 - Esquema PostgreSQL
-- Aprendiz: David Hernández Viloria | Ficha: 3186635 | SENA - ADSO
-- Ejecución: psql -U postgres -d chronostur -f schema.sql
-- =====================================================================

BEGIN;

-- Necesaria para la restricción de exclusión (anti-solapamiento de citas)
CREATE EXTENSION IF NOT EXISTS btree_gist;

DROP TABLE IF EXISTS notificaciones CASCADE;
DROP TABLE IF EXISTS citas CASCADE;
DROP TABLE IF EXISTS horarios CASCADE;
DROP TABLE IF EXISTS servicios CASCADE;
DROP TABLE IF EXISTS usuarios CASCADE;
DROP TYPE IF EXISTS rol_usuario CASCADE;
DROP TYPE IF EXISTS estado_cita CASCADE;
DROP TYPE IF EXISTS tipo_notificacion CASCADE;

CREATE TYPE rol_usuario AS ENUM ('cliente', 'profesional', 'administrador');
CREATE TYPE estado_cita AS ENUM ('pendiente', 'confirmada', 'atendida', 'cancelada');
CREATE TYPE tipo_notificacion AS ENUM ('confirmacion', 'reprogramacion', 'cancelacion', 'recordatorio', 'cambio_estado');

-- ---------------------------------------------------------------------
-- USUARIOS
-- ---------------------------------------------------------------------
CREATE TABLE usuarios (
  id_usuario     SERIAL PRIMARY KEY,
  nombre         VARCHAR(100) NOT NULL,
  correo         VARCHAR(150) NOT NULL UNIQUE,
  telefono       VARCHAR(20),
  password_hash  VARCHAR(255) NOT NULL,
  rol            rol_usuario NOT NULL DEFAULT 'cliente',
  especialidad   VARCHAR(100),
  activo         BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_correo_formato CHECK (correo ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$')
);

CREATE INDEX idx_usuarios_rol ON usuarios(rol);

-- ---------------------------------------------------------------------
-- SERVICIOS
-- ---------------------------------------------------------------------
CREATE TABLE servicios (
  id_servicio       SERIAL PRIMARY KEY,
  nombre            VARCHAR(120) NOT NULL UNIQUE,
  descripcion       TEXT,
  duracion_minutos  INTEGER NOT NULL CHECK (duracion_minutos BETWEEN 5 AND 480),
  tarifa            NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tarifa >= 0),
  activo            BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- HORARIOS DE ATENCIÓN (por profesional y día de la semana: 0=domingo ... 6=sábado)
-- ---------------------------------------------------------------------
CREATE TABLE horarios (
  id_horario       SERIAL PRIMARY KEY,
  id_profesional   INTEGER NOT NULL REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
  dia_semana       SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  hora_inicio      TIME NOT NULL,
  hora_fin         TIME NOT NULL,
  activo           BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT chk_horas CHECK (hora_fin > hora_inicio),
  CONSTRAINT uq_horario UNIQUE (id_profesional, dia_semana, hora_inicio)
);

-- ---------------------------------------------------------------------
-- CITAS
-- ---------------------------------------------------------------------
CREATE TABLE citas (
  id_cita          SERIAL PRIMARY KEY,
  id_cliente       INTEGER NOT NULL REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
  id_profesional   INTEGER NOT NULL REFERENCES usuarios(id_usuario) ON DELETE RESTRICT,
  id_servicio      INTEGER NOT NULL REFERENCES servicios(id_servicio) ON DELETE RESTRICT,
  fecha_inicio     TIMESTAMPTZ NOT NULL,
  fecha_fin        TIMESTAMPTZ NOT NULL,
  estado           estado_cita NOT NULL DEFAULT 'pendiente',
  observaciones    TEXT,
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actualizado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_fechas CHECK (fecha_fin > fecha_inicio),
  -- Defensa en profundidad: la BD impide solapar citas activas del mismo profesional
  CONSTRAINT excl_citas_sin_solape EXCLUDE USING gist (
    id_profesional WITH =,
    tstzrange(fecha_inicio, fecha_fin) WITH &&
  ) WHERE (estado IN ('pendiente', 'confirmada'))
);

CREATE INDEX idx_citas_profesional_fecha ON citas(id_profesional, fecha_inicio);
CREATE INDEX idx_citas_cliente ON citas(id_cliente);
CREATE INDEX idx_citas_estado ON citas(estado);

-- ---------------------------------------------------------------------
-- NOTIFICACIONES
-- ---------------------------------------------------------------------
CREATE TABLE notificaciones (
  id_notificacion  SERIAL PRIMARY KEY,
  id_usuario       INTEGER NOT NULL REFERENCES usuarios(id_usuario) ON DELETE CASCADE,
  id_cita          INTEGER REFERENCES citas(id_cita) ON DELETE SET NULL,
  tipo             tipo_notificacion NOT NULL,
  mensaje          TEXT NOT NULL,
  canal            VARCHAR(20) NOT NULL DEFAULT 'correo',
  enviada          BOOLEAN NOT NULL DEFAULT FALSE,
  leida            BOOLEAN NOT NULL DEFAULT FALSE,
  creado_en        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notif_usuario ON notificaciones(id_usuario, leida);

-- ---------------------------------------------------------------------
-- DATOS SEMILLA
-- Contraseña de todos los usuarios semilla: Chronostur2026*
-- (hash bcrypt, 10 rondas, se regenera con: npm run seed:hash)
-- ---------------------------------------------------------------------
INSERT INTO usuarios (nombre, correo, telefono, password_hash, rol, especialidad) VALUES
('Administrador Chronostur', 'admin@chronostur.com',   '3000000001', '$2b$10$REEMPLAZAR_CON_HASH_GENERADO_POR_SEED', 'administrador', NULL),
('Dra. Marcela Ríos',        'marcela@chronostur.com', '3000000002', '$2b$10$REEMPLAZAR_CON_HASH_GENERADO_POR_SEED', 'profesional',   'Asesoría general'),
('Ing. Carlos Mejía',        'carlos@chronostur.com',  '3000000003', '$2b$10$REEMPLAZAR_CON_HASH_GENERADO_POR_SEED', 'profesional',   'Consultoría técnica'),
('Laura Gómez',              'laura@correo.com',       '3000000004', '$2b$10$REEMPLAZAR_CON_HASH_GENERADO_POR_SEED', 'cliente',       NULL);

INSERT INTO servicios (nombre, descripcion, duracion_minutos, tarifa) VALUES
('Consulta general',        'Primera atención y valoración de la necesidad del usuario.', 30, 50000),
('Asesoría especializada',  'Sesión de asesoría profunda con el especialista.',            60, 120000),
('Seguimiento',             'Sesión corta de control y seguimiento.',                      20, 35000),
('Revisión técnica',        'Diagnóstico técnico y recomendaciones.',                      45, 90000);

-- Horario lunes a viernes 08:00-12:00 y 14:00-18:00 para ambos profesionales
INSERT INTO horarios (id_profesional, dia_semana, hora_inicio, hora_fin)
SELECT p.id_usuario, d.dia, h.ini, h.fin
FROM usuarios p
CROSS JOIN (VALUES (1),(2),(3),(4),(5)) AS d(dia)
CROSS JOIN (VALUES ('08:00'::time,'12:00'::time), ('14:00'::time,'18:00'::time)) AS h(ini, fin)
WHERE p.rol = 'profesional';

COMMIT;
