#!/bin/sh
# Chronostur · respaldo automático diario de PostgreSQL (se ejecuta dentro del contenedor "backup").
# - Hace un respaldo al iniciar y luego uno cada día a BACKUP_HORA (UTC).
# - Conserva BACKUP_RETENTION_DAYS días; escribe en un archivo temporal y lo renombra al terminar,
#   de modo que nunca queda un respaldo a medias con nombre válido.
# - Variables de conexión estándar de PostgreSQL: PGHOST, PGUSER, PGPASSWORD, PGDATABASE.
# - "sh backup-loop.sh --una-vez" hace un único respaldo y termina (útil para pruebas).
set -eu

DIR="${BACKUP_DIR:-/backups}"
HORA="${BACKUP_HORA:-07:00}"
RETENCION="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$DIR"

registrar() { echo "[backup $(date '+%Y-%m-%d %H:%M:%S')] $*"; }

hacer_respaldo() {
  archivo="$DIR/chronostur_$(date +%Y%m%d_%H%M%S).sql.gz"
  tmp="$archivo.tmp"
  if pg_dump --no-owner --clean --if-exists -f "$tmp.sql" && gzip -9 -c "$tmp.sql" > "$tmp"; then
    mv "$tmp" "$archivo"
    registrar "OK  $archivo ($(wc -c < "$archivo") bytes)"
  else
    registrar "ERROR al generar el respaldo" >&2
    rm -f "$tmp"
  fi
  rm -f "$tmp.sql"
  # Retención: elimina respaldos con más de RETENCION días
  find "$DIR" -name 'chronostur_*.sql.gz' -mtime +"$RETENCION" -print -delete 2>/dev/null \
    | while read -r viejo; do registrar "Eliminado por retención: $viejo"; done
}

segundos_hasta_hora() {
  hoy="$(date +%F)"
  objetivo="$(date -d "$hoy $HORA:00" +%s)"
  ahora="$(date +%s)"
  [ "$objetivo" -le "$ahora" ] && objetivo=$((objetivo + 86400))
  echo $((objetivo - ahora))
}

if [ "${1:-}" = "--una-vez" ]; then
  hacer_respaldo
  exit 0
fi

registrar "Servicio de respaldos iniciado (diario a las $HORA UTC, retención $RETENCION días)"
hacer_respaldo
while true; do
  espera="$(segundos_hasta_hora)"
  registrar "Próximo respaldo en ${espera}s"
  sleep "$espera"
  hacer_respaldo
done
