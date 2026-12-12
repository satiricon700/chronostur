-- =====================================================================
-- Migración 002 · Registro del envío de notificaciones por correo
-- Chronostur v1.0 · NO borra datos. Es idempotente: la limpieza de pendientes antiguos
-- solo se ejecuta la PRIMERA vez (cuando todavía no existe la columna `intentos`).
--
-- Aplicar (local):   psql -U postgres -d chronostur -f database/migrations/002_notificaciones_correo.sql
-- Aplicar (Docker):  docker compose exec -T db psql -U chronostur -d chronostur < backend/database/migrations/002_notificaciones_correo.sql
-- =====================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'notificaciones' AND column_name = 'intentos'
  ) THEN
    ALTER TABLE notificaciones
      ADD COLUMN enviada_en   TIMESTAMPTZ,             -- cuándo se envió con éxito
      ADD COLUMN error_envio  VARCHAR(60),             -- motivo clasificado del último fallo (nunca el mensaje del servidor SMTP)
      ADD COLUMN intentos     SMALLINT NOT NULL DEFAULT 0,
      ADD COLUMN reclamada_en TIMESTAMPTZ;             -- "alquiler" del envío (evita envíos duplicados entre procesos)

    -- Los avisos creados ANTES de esta migración no se envían por correo de golpe.
    UPDATE notificaciones
       SET intentos = 99, error_envio = 'omitida_previa_a_migracion'
     WHERE enviada = FALSE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_notif_pendientes_correo
  ON notificaciones (id_notificacion)
  WHERE enviada = FALSE AND canal = 'correo';

COMMIT;
