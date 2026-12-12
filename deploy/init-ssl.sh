#!/usr/bin/env bash
# Chronostur · primera emisión del certificado SSL de Let's Encrypt (ejecutar UNA vez, desde la raíz del proyecto).
#
# Problema: Nginx no arranca sin certificado y Let's Encrypt necesita que Nginx responda en el puerto 80.
# Solución: se crea un certificado temporal autofirmado, se inicia Nginx, se solicita el certificado real
#           por el método webroot y se recarga Nginx.
#
# Requisitos: el dominio (DOMINIO en .env) debe apuntar por DNS a este servidor y los puertos 80/443 abiertos.
set -euo pipefail

[[ -f .env ]] || { echo "No se encontró .env (copie .env.example y complételo)."; exit 1; }
set -a; source .env; set +a
: "${DOMINIO:?Defina DOMINIO en .env}"
: "${EMAIL_SSL:?Defina EMAIL_SSL en .env}"
command -v openssl >/dev/null || { echo "Se requiere openssl instalado en el servidor."; exit 1; }

RUTA="deploy/certbot/conf/live/$DOMINIO"
mkdir -p deploy/certbot/www "$RUTA"

if [[ -f "$RUTA/fullchain.pem" && ! -f "$RUTA/.temporal" ]]; then
  echo "Ya existe un certificado para $DOMINIO. Para renovarlo use ./deploy/renovar-ssl.sh"
  exit 0
fi

echo ">> 1/4 Creando certificado temporal para poder iniciar Nginx"
openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
  -keyout "$RUTA/privkey.pem" -out "$RUTA/fullchain.pem" -subj "/CN=$DOMINIO" 2>/dev/null
touch "$RUTA/.temporal"

echo ">> 2/4 Iniciando Nginx (y servicios requeridos)"
docker compose up -d nginx
sleep 5

echo ">> 3/4 Solicitando el certificado real a Let's Encrypt"
rm -rf "deploy/certbot/conf/live/$DOMINIO" "deploy/certbot/conf/archive/$DOMINIO" "deploy/certbot/conf/renewal/$DOMINIO.conf"
STAGING=()
[[ "${SSL_STAGING:-1}" == "1" ]] && STAGING=(--staging) && echo "   (modo PRUEBA: SSL_STAGING=1; el navegador mostrará advertencia hasta usar certificados reales)"
docker compose --profile ssl run --rm certbot certonly --webroot -w /var/www/certbot \
  -d "$DOMINIO" --email "$EMAIL_SSL" --agree-tos --no-eff-email --non-interactive "${STAGING[@]}"

echo ">> 4/4 Recargando Nginx"
docker compose exec nginx nginx -s reload
echo ">> Listo. Verifique: curl -I https://$DOMINIO"
[[ "${SSL_STAGING:-1}" == "1" ]] && echo "   Cuando todo funcione, ponga SSL_STAGING=0 en .env, borre deploy/certbot/conf y repita este script."
