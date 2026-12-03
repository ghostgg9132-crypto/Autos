#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

[[ "$(id -u)" == 0 && -f .env ]] || {
  echo 'Ejecute el asistente con la sesión de administración del portal.' >&2
  exit 1
}

read -rp 'Proveedor SMTP [1 Hostinger, 2 Brevo]: ' provider
case "$provider" in
  1) server=smtp.hostinger.com; port=465 ;;
  2) server=smtp-relay.brevo.com; port=587 ;;
  *) echo 'Elija 1 o 2.' >&2; exit 1 ;;
esac
read -rp 'Remitente verificado (correo completo): ' sender
read -rp 'Usuario SMTP (Enter para usar el remitente): ' username
username="${username:-$sender}"
read -rp 'Correo de contacto público (Enter para usar el remitente): ' contact
contact="${contact:-$sender}"
read -rsp 'Contraseña o clave SMTP (oculta): ' password
printf '\n'

if [[ -z "$sender" || -z "$password" || "$password" =~ [[:cntrl:]] || "$username" =~ [[:cntrl:]] ]]; then
  echo 'Ingrese un remitente, un usuario y una clave SMTP válidos.' >&2
  exit 1
fi

stage="$(mktemp -d .smtp-configuracion.XXXXXX)"
candidate="$stage/env"
original="$stage/original"
trap 'rm -f -- "$candidate" "$original"; rmdir -- "$stage"' EXIT
cp -p -- .env "$original"

setting() {
  local key="$1" value="$2"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//\$/\$\$}"
  printf '%s="%s"\n' "$key" "$value"
}
{
  sed -E '/^[[:space:]]*(export[[:space:]]+)?(EMAIL_ENABLED|CONTACT_EMAIL|SMTP_HOST|SMTP_PORT|SMTP_USER|SMTP_PASS|SMTP_FROM)[[:space:]]*=/d' .env
  printf '\nEMAIL_ENABLED=1\n'
  setting CONTACT_EMAIL "$contact"
  setting SMTP_HOST "$server"
  setting SMTP_PORT "$port"
  setting SMTP_USER "$username"
  setting SMTP_PASS "$password"
  setting SMTP_FROM "$sender"
} >"$candidate"
unset password

echo 'Comprobando la autenticación SMTP antes de activar el correo.'
docker compose run --rm --no-deps -T --env-from-file "$candidate" flota npm run correo:verificar

mv -T -- "$candidate" .env
if ! docker compose up -d --no-deps --wait --wait-timeout 90 flota; then
  echo 'El portal no arrancó con el cambio. Restaurando la configuración anterior.' >&2
  mv -T -- "$original" .env
  docker compose up -d --no-deps --wait --wait-timeout 90 flota
  exit 1
fi
echo 'SMTP configurado. Falta verificar la entrega y la recuperación desde el sitio público.'
