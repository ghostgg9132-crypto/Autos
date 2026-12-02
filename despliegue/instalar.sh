#!/usr/bin/env bash
# Primera instalación de Control de Flota en un VPS Ubuntu/Debian.
# Uso (como root, dentro de la carpeta del proyecto):  bash despliegue/instalar.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="$(pwd)"

if [ "$(id -u)" -ne 0 ]; then echo "Ejecute este script como root: sudo bash despliegue/instalar.sh"; exit 1; fi

echo
echo "== Control de Flota: instalación en $DIR =="

# 1. Docker y Compose
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "-> Instalando Docker y Docker Compose desde los repositorios del sistema..."
  apt-get update -y
  apt-get install -y docker.io docker-compose-v2 || apt-get install -y docker.io docker-compose-plugin
  systemctl enable --now docker
fi
docker compose version

# 2. Configuración (.env). Si ya existe, se conserva.
if [ ! -f .env ]; then
  echo
  echo "-> Configuración inicial. El dominio ya debe apuntar (registro A) a la IP de este VPS."
  while :; do
    read -rp "Dominio o subdominio del portal (ej: flota.miempresa.cl): " DOMINIO
    DOMINIO="$(echo "$DOMINIO" | tr 'A-Z' 'a-z' | sed -e 's#^https\?://##' -e 's#/.*$##')"
    [[ "$DOMINIO" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] && break
    echo "   Dominio no válido. Escríbalo sin https:// ni rutas."
  done
  read -rp "Cloudflare Turnstile - clave del sitio (Site Key): " TS_SITE
  read -rsp "Cloudflare Turnstile - clave secreta (Secret Key, no se muestra): " TS_SECRET; echo
  read -rp "Correo público de contacto (opcional, Enter para omitir): " CONTACTO
  CLAVE_RESPALDO="$(openssl rand -base64 32)"
  umask 077
  cat > .env <<EOF
NODE_ENV=production
APP_URL=https://${DOMINIO}
APP_DOMAIN=${DOMINIO}
CONTACT_EMAIL=${CONTACTO}
EMAIL_ENABLED=0
TURNSTILE_SITE_KEY=${TS_SITE}
TURNSTILE_SECRET_KEY=${TS_SECRET}
BACKUP_ENCRYPTION_KEY=${CLAVE_RESPALDO}
EOF
  chmod 600 .env
  umask 022
  echo
  echo "   ****************************************************************"
  echo "   Clave para descifrar los respaldos. Cópiela AHORA a un gestor de"
  echo "   contraseñas, fuera de este servidor. Sin ella no se puede restaurar:"
  echo "   ${CLAVE_RESPALDO}"
  echo "   ****************************************************************"
  read -rp "   Presione Enter cuando la haya guardado... " _
else
  echo "-> Se conserva el archivo .env existente."
  chmod 600 .env
fi
DOMINIO="$(grep '^APP_DOMAIN=' .env | cut -d= -f2-)"

# 3. Firewall: solo agrega reglas si UFW ya está activo (no lo activa, para no cortar el SSH).
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ufw allow 443/udp >/dev/null
  echo "-> UFW: puertos 80 y 443 abiertos."
fi

# 4. Construir y arrancar
echo "-> Construyendo y arrancando contenedores (puede tardar unos minutos)..."
docker compose up -d --build --wait --wait-timeout 180
docker compose ps

# 5. Respaldo diario cifrado (03:30, conserva 14 días en $DIR/respaldos)
cat > /usr/local/bin/flota-respaldo <<EOF
#!/bin/sh
set -e
cd "$DIR"
docker compose exec -T flota node src/backup.js /var/lib/flota/backups
mkdir -p respaldos && chmod 700 respaldos
docker compose cp flota:/var/lib/flota/backups/. respaldos/
docker compose exec -T flota find /var/lib/flota/backups -name '*.db.enc' -mtime +2 -delete
find respaldos -name '*.db.enc' -mtime +14 -delete
EOF
chmod 700 /usr/local/bin/flota-respaldo
echo "30 3 * * * root /usr/local/bin/flota-respaldo >> /var/log/flota-respaldo.log 2>&1" > /etc/cron.d/flota-respaldo
chmod 644 /etc/cron.d/flota-respaldo
echo "-> Respaldo diario programado (03:30). Probando uno ahora..."
/usr/local/bin/flota-respaldo && ls -1 respaldos | tail -n 1

# 6. Administrador
echo
read -rp "¿Crear el usuario administrador ahora? [S/n]: " CREAR
if [[ ! "$CREAR" =~ ^[nN] ]]; then
  read -rp "Nombre de usuario del administrador (ej: gtorres): " ADMIN_USER
  read -rp "Nombre completo del administrador: " ADMIN_NAME
  docker compose exec -T -e ADMIN_USER="$ADMIN_USER" -e ADMIN_NAME="$ADMIN_NAME" flota node src/bootstrap-admin.js
  echo "   Abra ese enlace en su navegador para elegir la contraseña. Es de un solo uso y vence en 24 h."
fi

# 7. Comprobación por HTTPS
echo
echo "-> Comprobando https://${DOMINIO}/salud (el certificado puede tardar 1-2 minutos)..."
for i in $(seq 1 12); do
  if curl -fsS --max-time 10 "https://${DOMINIO}/salud" >/dev/null 2>&1; then echo "   OK: el portal responde en https://${DOMINIO}"; exit 0; fi
  sleep 10
done
echo "   Aún no responde por HTTPS. Revise que el dominio apunte a este VPS y los registros con:"
echo "   docker compose logs --tail 50 caddy flota"
