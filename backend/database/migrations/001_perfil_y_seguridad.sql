-- =====================================================================
-- Migración 001 · Perfil por rol y soporte de seguridad de contraseñas
-- Chronostur v1.0 · NO borra ni modifica datos existentes. Es idempotente
-- (puede ejecutarse más de una vez sin efectos secundarios).
--
-- Aplicar (local):   psql -U postgres -d chronostur -f database/migrations/001_perfil_y_seguridad.sql
-- Aplicar (Docker):  docker compose exec -T db psql -U chronostur -d chronostur < backend/database/migrations/001_perfil_y_seguridad.sql
-- Aplicar ANTES de desplegar el código que usa estas columnas. Haga un respaldo previo.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) Campos de perfil (todas las columnas nuevas admiten NULL o tienen valor por defecto)
--    cliente:       direccion, ciudad, fecha_nacimiento
--    profesional:   especialidad (ya existía), titulo_profesional, biografia
--    administrador: cargo
--    todos:         acepta_correos (preferencia de recibir avisos por correo)
-- ---------------------------------------------------------------------
ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS direccion            VARCHAR(200),
  ADD COLUMN IF NOT EXISTS ciudad               VARCHAR(80),
  ADD COLUMN IF NOT EXISTS fecha_nacimiento     DATE,
  ADD COLUMN IF NOT EXISTS biografia            VARCHAR(500),
  ADD COLUMN IF NOT EXISTS titulo_profesional   VARCHAR(120),
  ADD COLUMN IF NOT EXISTS cargo                VARCHAR(80),
  ADD COLUMN IF NOT EXISTS acepta_correos       BOOLEAN     NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS actualizado_en       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Momento del último cambio/restablecimiento de contraseña: los JWT emitidos antes de esta
  -- fecha dejan de ser válidos (cierra las sesiones robadas tras un cambio de contraseña).
  ADD COLUMN IF NOT EXISTS password_cambiada_en TIMESTAMPTZ NOT NULL DEFAULT to_timestamp(0);

-- Restricciones de integridad (defensa en profundidad; la API ya valida lo mismo)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_usuarios_fecha_nacimiento') THEN
    ALTER TABLE usuarios ADD CONSTRAINT chk_usuarios_fecha_nacimiento
      CHECK (fecha_nacimiento IS NULL OR fecha_nacimiento >= DATE '1900-01-01');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_usuarios_sin_marcado') THEN
    ALTER TABLE usuarios ADD CONSTRAINT chk_usuarios_sin_marcado CHECK (
      COALESCE(direccion, '')          !~ '[<>]' AND
      COALESCE(ciudad, '')             !~ '[<>]' AND
      COALESCE(biografia, '')          !~ '[<>]' AND
      COALESCE(titulo_profesional, '') !~ '[<>]' AND
      COALESCE(cargo, '')              !~ '[<>]'
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2) Recuperación de contraseña
--    Se guarda SOLO el hash SHA-256 del secreto; el secreto viaja únicamente en el correo.
--    Un solo uso (usado_en), expiración corta (la fija la API: 20 minutos).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tokens_recuperacion (
  id_token    BIGSERIAL PRIMARY KEY,
  id_usuario  INTEGER     NOT NULL,
  token_hash  CHAR(64)    NOT NULL,
  expira_en   TIMESTAMPTZ NOT NULL,
  usado_en    TIMESTAMPTZ,
  creado_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_token_hash_hex CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT chk_token_expira   CHECK (expira_en > creado_en)
);

-- La clave foránea se agrega aparte para que la migración también repare una tabla
-- que haya quedado sin ella (p. ej. tras `npm run db:init -- --force` en desarrollo).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tokens_usuario') THEN
    ALTER TABLE tokens_recuperacion ADD CONSTRAINT fk_tokens_usuario
      FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario) ON DELETE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tokens_recuperacion_hash ON tokens_recuperacion (token_hash);
CREATE INDEX IF NOT EXISTS idx_tokens_recuperacion_usuario    ON tokens_recuperacion (id_usuario, creado_en DESC);

COMMIT;
