# Control de Flota

Catálogo chileno de arriendo y venta de vehículos con tres perfiles, reservas por fechas, pago por pasarela y comprobantes. Incluye el inventario interno de flota para el administrador. El primer inicio crea un esquema SQLite vacío. Consulte la [guía de la demo y las pasarelas](RENTACAR.md) para cargar vehículos ficticios y probar en localhost.

## Abrir en Visual Studio Code

Descomprima el ZIP, abra esta carpeta en VS Code e instale Node.js 24 LTS. En su terminal ejecute `npm ci` y `npm start`. La portada pública está en http://localhost:3000. La ruta `/acceso` abre el inicio de sesión y `/app` requiere una sesión.

Copie `.env.example` como `.env`, complete `ADMIN_NAME` y ejecute `npm run admin:crear`. Abra el enlace privado mostrado en la consola y elija su contraseña. El comando solo se ejecuta desde la consola. Puede repetirse para generar otro enlace antes de que el administrador defina su contraseña. Para una cuenta de administrador que ya tiene acceso, use `npm run admin:crear -- --restablecer`.

Con `EMAIL_ENABLED=0`, el administrador elige **Usuarios → Enrolar usuario** y entrega el enlace junto con el nombre de usuario por un canal privado. La persona elige su contraseña. Luego el administrador confirma el rol Vendedor o Cliente en **Usuarios → Solicitudes pendientes de aprobación**. Para recuperar el acceso, el usuario solicita un enlace al administrador.

Con `EMAIL_ENABLED=1`, el portal acepta solicitudes públicas e invitaciones por correo. La persona verifica el correo y elige una contraseña antes de que el administrador apruebe la cuenta. Las cuentas con correo verificado pueden recuperar y confirmar cambios de clave por correo. El capturador SMTP local requiere `NODE_ENV=development`, `SMTP_HOST=127.0.0.1` y `SMTP_LOCAL_CAPTURE=1`.

Vendedor publica vehículos y ve sus propios pedidos. Cliente puede arrendar, comprar y descargar sus comprobantes. El servidor comprueba los permisos de cada acción. Ejecute `npm test` para probar los flujos.

## Estructura

- `server.js` concentra las rutas y reglas de flota.
- `src/` contiene el esquema de datos, autenticación, correo y comandos de operación.
- `public/` contiene portada, acceso e interfaz de gestión.
- `Dockerfile`, `compose.yaml` y `Caddyfile` preparan el despliegue con HTTPS y un volumen de datos.
- `despliegue/` contiene `instalar.sh` (primera instalación en el VPS) y `actualizar.sh` (actualizar desde GitHub).
- [HOSTINGER.md](HOSTINGER.md) contiene el procedimiento de despliegue, correo, copias y restauración.

Los formularios permiten mostrar u ocultar la contraseña. Los avisos distinguen los errores, la aprobación pendiente y las confirmaciones. En el panel, los avisos de permisos indican qué rol puede realizar la acción.

Los flujos de acceso, registro, invitación, activación, recuperación y confirmación de contraseña usan Turnstile cuando está configurado. En producción se exigen las claves reales. Consulte [SEGURIDAD.md](SEGURIDAD.md) para configurar y verificar estos controles. Ejecute `npm run test:seguridad` para probarlos localmente.

## Tema y paleta

El portal usa por defecto la preferencia del sistema. El selector de tema permite elegir Claro u Oscuro y conserva la elección entre la portada, el acceso y el panel, en el mismo navegador.

| Uso | Claro | Oscuro |
| --- | --- | --- |
| Fondo general | Marfil `#F3F3ED` | Grafito verde `#101B18` |
| Superficies | Blanco cálido `#FDFDF8` | Grafito medio `#192622` |
| Acciones principales | Verde petróleo `#045B4F` | Verde menta `#86D8BC` |
| Texto principal | Grafito `#152924` | Marfil claro `#EDF3EC` |

Ajuste la paleta compartida en `public/tema.css`. La portada y los elementos públicos comunes usan `public/portal.css`. El acceso, el registro y la recuperación se adaptan al ancho y alto disponibles mediante `public/acceso.css`. El panel conserva sus estilos de navegación, formularios y tablas en `public/styles.css`. Las alertas y los gráficos usan colores semánticos de la misma paleta.

Las fechas se muestran en español y se intercambian internamente con formato AAAA-MM-DD. El selector nativo sigue el idioma del navegador y del sistema operativo, por lo que conviene usar Español (Chile). Los importes se expresan en pesos chilenos enteros y los odómetros en kilómetros enteros. El RUT de conductor, cuando se registra, se verifica y se formatea.

La plantilla de importación CSV contiene solamente encabezados. Use CSV UTF-8. Una patente existente actualiza sus datos y las celdas vacías se omiten. Las filas rechazadas no se guardan. Archive un vehículo cambiándolo a **Inactivo** para conservar su historial.

No copie los datos o credenciales del antiguo entorno de prueba al publicar. Si existiesen registros reales en un archivo anterior, haga una copia, verifique qué datos se migrarán y actívelos con correos individuales antes de ponerlos en servicio.
