#!/usr/bin/env bash
set -euo pipefail
set +x
cd "$(dirname "$0")/.."
umask 077

mode="${1:-}"
if [[ $# -ne 1 || ! "$mode" =~ ^(disabled|sandbox|live)$ ]]; then
  echo 'Uso: bash despliegue/configurar-pagos.sh disabled|sandbox|live' >&2
  exit 1
fi
if [[ "$(id -u)" != 0 || ! -f .env || -L .env ]]; then
  echo 'Ejecute el comando como administrador del servidor donde está instalado el portal.' >&2
  exit 1
fi

read_key() {
  local variable="$1" label="$2" value
  IFS= read -rsp "$label (entrada oculta; Enter para omitir): " value
  printf '\n'
  if [[ -n "$value" && ! "$value" =~ ^[A-Za-z0-9._+:/=-]+$ ]]; then
    echo 'La clave contiene espacios o caracteres inesperados. Cópiela nuevamente desde el proveedor.' >&2
    exit 1
  fi
  printf -v "$variable" '%s' "$value"
}

if [[ "$mode" == live ]]; then
  echo 'Este modo habilita cobros reales. Complete antes las pruebas de las pasarelas con sus claves de sandbox.'
  read -rp 'Escriba COBROS REALES para aplicar este cambio: ' confirmation
  [[ "$confirmation" == 'COBROS REALES' ]] || exit 1
  keys=(MERCADOPAGO_ACCESS_TOKEN MERCADOPAGO_WEBHOOK_SECRET FLOW_API_KEY FLOW_SECRET_KEY)
elif [[ "$mode" == sandbox ]]; then
  echo 'Use las credenciales de prueba en un entorno HTTPS de pilotaje.'
  echo 'Compruebe el entorno Prueba en el panel de Mercado Pago. El prefijo del token también se usa en producción.'
  keys=(MERCADOPAGO_TEST_ACCESS_TOKEN MERCADOPAGO_TEST_WEBHOOK_SECRET FLOW_SANDBOX_API_KEY FLOW_SANDBOX_SECRET_KEY)
fi

if [[ "$mode" != disabled ]]; then
  read_key mp_token 'Access Token de Mercado Pago'
  read_key mp_hook 'Clave secreta de Webhooks de Mercado Pago'
  read_key flow_key 'ApiKey de Flow'
  read_key flow_secret 'SecretKey de Flow'
  if [[ ( -n "$mp_token" && -z "$mp_hook" ) || ( -z "$mp_token" && -n "$mp_hook" ) ||
        ( -n "$flow_key" && -z "$flow_secret" ) || ( -z "$flow_key" && -n "$flow_secret" ) ||
        ( -z "$mp_token" && -z "$flow_key" ) ]]; then
    echo 'Ingrese las dos credenciales de cada pasarela que quiera usar.' >&2
    exit 1
  fi
fi

stage="$(mktemp -d ./.env.pagos.XXXXXX)"
candidate="$stage/nuevo"
original="$stage/anterior"
installed=0
cleanup() {
  local status=$?
  trap - EXIT
  if (( installed )); then
    echo 'Restaurando la configuración anterior de pagos.' >&2
    if mv -T -- "$original" .env; then
      docker compose up -d --no-deps --wait --wait-timeout 90 flota || status=1
    else
      echo 'No se pudo restaurar la configuración. Se conservó la copia privada en el servidor.' >&2
      exit 1
    fi
  fi
  rm -f -- "$candidate" "$original"
  rmdir -- "$stage"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cp -- .env "$original"

if [[ "$mode" == disabled ]]; then
  sed -E '/^[[:space:]]*(export[[:space:]]+)?PAYMENT_MODE[[:space:]]*=/d' "$original" >"$candidate"
else
  key_pattern="$(IFS='|'; printf '%s' "${keys[*]}")"
  sed -E "/^[[:space:]]*(export[[:space:]]+)?(PAYMENT_MODE|$key_pattern)[[:space:]]*=/d" "$original" >"$candidate"
  printf '\n%s=%s\n%s=%s\n%s=%s\n%s=%s\n' \
    "${keys[0]}" "$mp_token" "${keys[1]}" "$mp_hook" "${keys[2]}" "$flow_key" "${keys[3]}" "$flow_secret" >>"$candidate"
  unset mp_token mp_hook flow_key flow_secret
fi
printf '\nPAYMENT_MODE=%s\n' "$mode" >>"$candidate"

docker compose run --rm --no-deps -T --env-from-file "$candidate" flota node -e '
  const payments = require("./src/market-payments");
  if (payments.mode !== process.argv[1] || (payments.mode !== "disabled" && !payments.available().length)) process.exit(1);
  console.log("Configuración local válida:", payments.mode, payments.available().join(", "));
' "$mode"

if ! cmp -s .env "$original"; then
  echo 'La configuración cambió durante la revisión. Ejecute el comando nuevamente.' >&2
  exit 1
fi
installed=1
mv -T -- "$candidate" .env
docker compose up -d --no-deps --wait --wait-timeout 90 flota
installed=0
echo "Modo de pagos aplicado: $mode."
