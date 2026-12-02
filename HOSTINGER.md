# Publicar Control de Flota en Hostinger

## Elección de servicios

| Opción | Ajuste a esta entrega |
| --- | --- |
| VPS de Hostinger con Docker | Recomendado. La aplicación, SQLite y Caddy funcionan en el mismo VPS. Un volumen conserva la base al actualizar los contenedores. Hay que mantener el VPS y las copias. |
| Alojamiento web o Cloud administrado con Node.js | Hostinger admite aplicaciones Node.js y ofrece MySQL administrado. Considérelo si prefiere que el proveedor gestione la infraestructura. Para usar su MySQL hay que migrar el esquema, consultas, transacciones y pruebas. El archivo SQLite incluido necesita una ruta cuya persistencia esté confirmada. |
| Dominio y correo | Registrar el dominio y habilitar un buzón en Hostinger permite administrar ambos en hPanel. También puede usar un proveedor de correo transaccional compatible con SMTP. |

Verifique en hPanel la oferta y renovación disponibles para su región antes de contratar. El dimensionamiento depende de usuarios simultáneos, retención de datos, copias y otros servicios en el VPS. Empiece con una instancia de aplicación y almacenamiento local persistente. SQLite no se debe compartir entre varias instancias mediante un volumen de red.

Fuentes de Hostinger: [Node.js](https://www.hostinger.com/support/node-js-hosting-options-at-hostinger/), [MySQL](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/), [Docker en VPS](https://www.hostinger.com/support/12040815-how-to-deploy-your-first-container-with-hostinger-docker-manager/), [SMTP](https://www.hostinger.com/support/1575756-how-to-get-email-account-configuration-details-for-hostinger-email/).

## Despliegue rápido desde GitHub (recomendado)

Requisitos: VPS con Ubuntu 22.04/24.04, acceso SSH como root, un dominio con registro A hacia la IP del VPS
y las dos claves de Cloudflare Turnstile (ver [SEGURIDAD.md](SEGURIDAD.md)).

```sh
apt-get update && apt-get install -y git
git clone https://github.com/ghostgg9132-crypto/Autos.git /opt/flota
cd /opt/flota && bash despliegue/instalar.sh
```

El instalador pregunta el dominio, las claves de Turnstile y el correo de contacto, genera `.env` (con
permisos 600) y la clave de respaldos, instala Docker si falta, levanta los contenedores con HTTPS,
programa un respaldo cifrado diario a las 03:30 (14 días en `/opt/flota/respaldos`) y crea el
administrador, mostrando su enlace privado para elegir la contraseña.

Para actualizar después de subir cambios a GitHub:

```sh
cd /opt/flota && bash despliegue/actualizar.sh
```

Hace un respaldo, descarga la última versión (`git pull`) y reconstruye. `.env` y la base no se tocan.

## Despliegue manual

1. Con Docker y Compose activos en el VPS, suba los archivos a una carpeta privada del servidor. Abra los puertos públicos 80 y 443 y restrinja el acceso SSH. Compose mantiene el puerto de Node dentro de la red interna.
2. Cree el registro A del dominio o subdominio hacia la IPv4 del VPS. Configure AAAA si usará la IPv6 del VPS. Preserve los registros de correo y verificación existentes.
3. Copie `.env.example` a `.env` y restrinja el acceso al archivo con `chmod 600 .env`. Complete `APP_DOMAIN` con el host público y `APP_URL` con ese mismo host precedido por `https://`, sin ruta ni parámetros. Configure ambas claves reales del widget **Gestionado (Managed)** de Turnstile según [SEGURIDAD.md](SEGURIDAD.md). Para publicar sin correo, mantenga `EMAIL_ENABLED=0`. El correo público de contacto es opcional en ese modo.
4. Ejecute `docker compose up -d --build` y revise `docker compose ps` y `docker compose logs flota caddy`. Caddy obtiene el certificado TLS cuando DNS y puertos están disponibles. Confirme la portada y `/salud` por HTTPS.
5. Desde una sesión SSH privada, cree el administrador con el comando siguiente. Abra el enlace de consola, elija la contraseña e ingrese al portal. Use un usuario distinto por administrador y trate el enlace como una credencial. Vence en 24 horas y es de un solo uso.

```sh
docker compose run --rm --no-deps -e ADMIN_USER=usuario-admin -e 'ADMIN_NAME=Nombre completo' flota npm run admin:crear
```

En **Usuarios → Enrolar usuario**, genere un enlace para un operador o usuario de consulta. Tras elegir su contraseña, la persona verá **Pendiente de aprobación del administrador**. Revise la solicitud, confirme el rol y apruebe el acceso. Verifique que la persona pueda entrar recién después de la aprobación. Un operador o usuario de consulta puede recibir un enlace nuevo desde el panel. Para restablecer a un administrador existente, ejecute el mismo comando con su `ADMIN_USER` y termine con `npm run admin:crear -- --restablecer`.

## Habilitar el correo más adelante

Configure `EMAIL_ENABLED=1`, `CONTACT_EMAIL` y las variables SMTP. Para Hostinger Email, use `SMTP_HOST=smtp.hostinger.com` y el puerto `465` con TLS o el `587` con STARTTLS. Use el correo completo del buzón como usuario y un remitente autorizado en `SMTP_FROM`. Configure MX, SPF, DKIM y DMARC según el proveedor. Pruebe la conexión con `docker compose run --rm --no-deps flota npm run correo:verificar` y recree el servicio con `docker compose up -d`.

Pruebe la invitación, el registro, la verificación y recuperación con una dirección de prueba. Las cuentas enroladas sin correo conservan el acceso por nombre de usuario. Pueden cambiar la clave desde su sesión y solicitar un enlace al administrador para recuperarla.

## Copia y restauración

El volumen `flota_data` conserva la base. Nunca ejecute `docker compose down -v` en producción si quiere conservar esos datos. Configure `BACKUP_ENCRYPTION_KEY` antes de hacer respaldos. La utilidad produce archivos `.db.enc` en producción. Haga un respaldo verificado antes de actualizar y programe copias periódicas. Por ejemplo, en el VPS:

```sh
docker compose exec -T flota npm run respaldo -- /var/lib/flota/backups
docker compose cp flota:/var/lib/flota/backups ./respaldos
```

Guarde las copias cifradas fuera del VPS y la clave en un gestor de secretos separado. Para restaurar a un archivo nuevo, ejecute `npm run respaldo -- --restaurar archivo.db.enc flota-restaurada.db` en un entorno privado con la misma clave. El comando valida el cifrado y la integridad de SQLite antes de publicar el archivo. Para verificar una restauración, use primero un entorno separado y una base restaurada en un volumen distinto. Para un reemplazo de producción, detenga la aplicación, conserve una copia del volumen actual y restaure un respaldo SQLite verificado como `flota.db` en un volumen nuevo, con permisos de escritura para el usuario del contenedor. No mezcle archivos WAL/SHM de versiones distintas. Tras arrancar, compruebe `/salud`, los registros, los permisos y el correo.

Para actualizar conserve `.env` y el mismo nombre del proyecto y volumen, copie el código actualizado y ejecute `docker compose up -d --build`. Revise logs y verifique los flujos de alta y acceso tras el cambio.
