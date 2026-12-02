#!/usr/bin/env bash
# Actualiza Control de Flota con la última versión del repositorio de GitHub.
# Uso (como root, dentro de la carpeta del proyecto):  bash despliegue/actualizar.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(id -u)" -ne 0 ]; then echo "Ejecute este script como root: sudo bash despliegue/actualizar.sh"; exit 1; fi
[ -f .env ] || { echo "No hay .env: use primero bash despliegue/instalar.sh"; exit 1; }

echo "-> Respaldo previo a la actualización..."
if docker compose ps --status running --services 2>/dev/null | grep -qx flota; then
  /usr/local/bin/flota-respaldo
else
  echo "   La app no está corriendo; se omite el respaldo."
fi

echo "-> Descargando la última versión desde GitHub..."
ANTES="$(git rev-parse --short HEAD)"
git pull --ff-only
DESPUES="$(git rev-parse --short HEAD)"
if [ "$ANTES" = "$DESPUES" ]; then echo "   Ya estaba en la última versión ($DESPUES)."; fi

echo "-> Reconstruyendo y reiniciando..."
docker compose up -d --build --wait --wait-timeout 180
docker compose ps
docker image prune -f >/dev/null
echo "OK: versión $DESPUES en funcionamiento."
