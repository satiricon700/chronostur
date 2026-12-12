#!/usr/bin/env bash
# Chronostur · restauración y verificación de respaldos (se ejecuta en el SERVIDOR, desde la raíz del proyecto).
#
#   ./deploy/restore.sh --prueba backups/chronostur_YYYYMMDD_HHMMSS.sql.gz
#        Restaura en una base TEMPORAL, cuenta registros y la elimina. No toca la base real.
#        Úselo periódicamente: un respaldo que nunca se probó no es un respaldo.
#
#   ./deploy/restore.sh --real backups/chronostur_YYYYMMDD_HHMMSS.sql.gz
#        REEMPLAZA la base de datos real. Detiene la API, restaura y la vuelve a iniciar.
set -euo pipefail

MODO="${1:-}"; ARCHIVO="${2:-}"
[[ "$MODO" == "--prueba" || "$MODO" == "--real" ]] && [[ -f "$ARCHIVO" ]] || {
  sed -n '2,11p' "$0"; exit 1; }

[[ -f .env ]] || { echo "No se encontró .env (ejecute el script desde la raíz del proyecto)."; exit 1; }
set -a; source .env; set +a
DB_USER="${DB_USER:-chronostur}"; DB_NAME="${DB_NAME:-chronostur}"
dc() { docker compose "$@"; }
psql_db() { dc exec -T db psql -U "$DB_USER" -v ON_ERROR_STOP=1 -q "$@"; }

if [[ "$MODO" == "--prueba" ]]; then
  TEMP="chronostur_restore_test"
  echo ">> Creando base temporal $TEMP"
  dc exec -T db dropdb -U "$DB_USER" --if-exists "$TEMP"
  dc exec -T db createdb -U "$DB_USER" "$TEMP"
  trap 'dc exec -T db dropdb -U "$DB_USER" --if-exists "$TEMP" >/dev/null 2>&1 || true' EXIT
  echo ">> Restaurando $ARCHIVO"
  gunzip -c "$ARCHIVO" | psql_db -d "$TEMP" -o /dev/null
  echo ">> Conteo de registros restaurados:"
  psql_db -d "$TEMP" -tA -c "SELECT 'usuarios='||COUNT(*) FROM usuarios UNION ALL SELECT 'servicios='||COUNT(*) FROM servicios UNION ALL SELECT 'horarios='||COUNT(*) FROM horarios UNION ALL SELECT 'citas='||COUNT(*) FROM citas UNION ALL SELECT 'notificaciones='||COUNT(*) FROM notificaciones"
  echo ">> VERIFICACIÓN OK: el respaldo se puede restaurar. Base temporal eliminada."
  exit 0
fi

echo "ATENCIÓN: se REEMPLAZARÁN los datos actuales de '$DB_NAME' con $ARCHIVO"
read -r -p "Escriba RESTAURAR para continuar: " CONF
[[ "$CONF" == "RESTAURAR" ]] || { echo "Cancelado."; exit 1; }

SEGURIDAD="backups/pre_restauracion_$(date +%Y%m%d_%H%M%S).sql.gz"
echo ">> Respaldo de seguridad del estado actual en $SEGURIDAD"
dc exec -T db pg_dump -U "$DB_USER" --no-owner --clean --if-exists "$DB_NAME" | gzip -9 > "$SEGURIDAD"

echo ">> Deteniendo la API"
dc stop api
echo ">> Restaurando"
gunzip -c "$ARCHIVO" | psql_db -d "$DB_NAME" -o /dev/null
echo ">> Iniciando la API"
dc start api
echo ">> Restauración completada. Verifique: curl -fsS https://$DOMINIO/api/health"
