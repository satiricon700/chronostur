#!/usr/bin/env bash
# Chronostur · renovación de certificados (Let's Encrypt los emite por 90 días; se renuevan si faltan <30).
# Programar en el cron del servidor (una vez al día):
#   0 3 * * * cd /opt/chronostur && ./deploy/renovar-ssl.sh >> /var/log/chronostur-ssl.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose --profile ssl run --rm certbot renew --quiet
docker compose exec -T nginx nginx -s reload
echo "[$(date '+%F %T')] Renovación revisada."
