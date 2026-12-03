# Control de Flota · Arriendo y venta de vehículos

El catálogo muestra vehículos publicados para arriendo, venta o ambas opciones. El cliente elige fechas, revisa el precio en pesos chilenos y abre la pasarela desde el pedido. El vendedor administra sus propias publicaciones y revisa las operaciones asociadas. El administrador supervisa el catálogo, las cuentas y los pedidos, y puede abrir el módulo histórico de flota.

Las referencias locales para el diseño fueron el catálogo por tipo de vehículo, el retiro en sucursales y la presentación de tarifas, kilometraje y garantías. Cada publicación de arriendo tiene sus propios valores y condiciones. [Chilean Rent-A-Car](https://www.chileanrentacar.cl/) · [Políticas de arriendo](https://www.chileanrentacar.cl/politica-de-renta/) · [Econorent](https://www.econorent.cl/)

## Ejecutar la demostración en Windows

Abra PowerShell en la carpeta del proyecto. Use la misma consola para cargar las cuentas y arrancar el servidor. Necesita Node.js 24 o superior. La carga inicial exige un archivo `DB_PATH` nuevo. Para iniciar nuevamente con los datos que ya cargó, repita las variables de entorno y ejecute `npm start`.

```powershell
npm ci
$env:NODE_ENV = 'development'
$env:PAYMENT_MODE = 'demo'
$env:EMAIL_ENABLED = '0'
$env:HOST = '127.0.0.1'
$env:PORT = '3004'
$env:APP_URL = 'http://localhost:3004'
$env:DB_PATH = Join-Path $env:LOCALAPPDATA 'ControlDeFlota\Rentacar\prueba.db'
node src/market-seed.js
npm start
```

Abra [http://localhost:3004](http://localhost:3004). La carga inicial imprime las contraseñas de `admin-demo`, `vendedor-demo`, `cliente-demo`, `vendedor-sur` y `cliente-sur`. El modo de demostración funciona únicamente en un origen local de desarrollo. Los datos y comprobantes representan operaciones ficticias.

1. Explore el catálogo, filtre por destino o categoría y elija fechas para un arriendo.
2. Inicie sesión como cliente. Cree un pedido, pruebe Mercado Pago y Flow en pedidos separados y compruebe el resultado en **Mis pedidos**.
3. Tras confirmar un pago simulado, abra su comprobante. Vuelva al catálogo y pruebe una cotización para el mismo vehículo y fechas.
4. Compare los pedidos y las publicaciones de vendedor y administrador. Use la segunda cuenta de vendedor para comprobar que cada uno ve su propia actividad.

## Activar pagos con los proveedores

El entorno local simula el checkout y la confirmación. Para probar las pasarelas externas, use un entorno de pruebas con HTTPS público y base separada. En el VPS, siga el procedimiento de despliegue para `APP_URL`, Docker y el dominio. [Guía del VPS](HOSTINGER.md)

| Variable | Uso |
| --- | --- |
| `PAYMENT_MODE=disabled` | Modo predeterminado. Permite explorar el catálogo con los cobros deshabilitados. |
| `PAYMENT_MODE=demo` | Simulación local de Mercado Pago y Flow. |
| `PAYMENT_MODE=sandbox` | Pasarelas externas con las credenciales de prueba y callbacks públicos HTTPS. |
| `PAYMENT_MODE=live` | Pasarelas externas con credenciales de producción y callbacks públicos HTTPS. Puede procesar cobros reales. |
| `MERCADOPAGO_ACCESS_TOKEN` | Credencial privada del entorno seleccionado en el panel de Mercado Pago. |
| `MERCADOPAGO_WEBHOOK_SECRET` | Secreto de firma para verificar notificaciones de la aplicación correspondiente. |
| `FLOW_API_KEY` y `FLOW_SECRET_KEY` | Credenciales del ambiente correspondiente de Flow. |

Configure las credenciales como variables privadas del servidor. Use aplicaciones y bases independientes para sandbox y producción. Verifique el ambiente desde el panel de cada pasarela al copiar las credenciales.

- **Mercado Pago Checkout Pro**, API de preferencias. Cree la aplicación y active las credenciales del ambiente correspondiente. En **Webhooks**, configure `https://su-dominio.cl/pagos/mercadopago` para el evento **Pagos (Payments)**. El usuario retorna a `/mi-cuenta`. El servidor contrasta el estado consultado en la API, la referencia local, el importe, la moneda y el entorno. Pruebe el checkout con la cuenta compradora de prueba y use el simulador del panel para comprobar la recepción y autenticación de webhooks. [Integración Checkout Pro](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/overview) · [Cuentas de prueba](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/test-accounts) · [Notificaciones de pago](https://www.mercadopago.cl/developers/en/docs/checkout-pro-preferences/payment-notifications)
- **Flow**. Obtenga API Key y Secret Key en **Mis datos → Integraciones** del ambiente elegido. La creación del pago envía `/pagos/flow` como destino de confirmación y `/pagos/flow/retorno` como destino de retorno. Flow entrega un token y el servidor consulta `payment/getStatus` con firma antes de determinar el estado. Use un correo válido de prueba en el checkout que lo solicite. [Primeros pasos de Flow](https://developers.flow.cl/en/docs/intro) · [Referencia de la API de Flow](https://developers.flow.cl/api)

El comprador introduce los datos de pago en la página del proveedor. Pruebe el retorno y el aviso asíncrono en ambas pasarelas con escenarios de aprobación, rechazo, espera, pedido vencido y notificación repetida. Revise que aparezca el comprobante interno del pedido cuando quede aprobado. Coordine la documentación tributaria, las garantías, las devoluciones y la transferencia de vehículos antes de habilitar cobros reales.

### Cuenta que recibe los fondos

La configuración actual usa **una cuenta central por pasarela**. Las publicaciones y pedidos se atribuyen al vendedor dentro de Control de Flota. Los abonos se reciben en la cuenta que configuró la plataforma. Si cada vendedor debe cobrar en su propia cuenta, acuerde con las pasarelas el modelo de comercios asociados y liquidaciones. Mercado Pago documenta una integración 1:1 con alta de vendedores y autorización OAuth, que exige un nivel de identificación determinado. [Requisitos de Mercado Pago para marketplace](https://www.mercadopago.cl/developers/es/docs/split-payments/split-1-1/prerequisites) · [Comercios asociados en Flow](https://developers.flow.cl/api)

Confirme con Mercado Pago y Flow que la cuenta receptora esté habilitada para la actividad y los montos previstos. Flow presta servicios a personas y empresas y publica requisitos para actividades habituales. El SII tiene instrucciones específicas sobre la acreditación de inicio de actividades para proveedores de pago y plataformas de intermediación. [Ayuda para recibir pagos en Flow](https://web.flow.cl/es-cl/ayuda/) · [Circular del SII sobre inicio de actividades](https://www.sii.cl/noticias/2025/300425noti02srm.htm)

## VPS recomendado para el piloto

Conserve **Hostinger KVM 1** para un piloto con un único proceso de Node.js, Caddy, SQLite en un volumen persistente y checkout hospedado por las pasarelas. KVM 1 ofrece 1 vCPU, 4 GB de RAM y 50 GB de almacenamiento. KVM 2 amplía a 2 vCPU, 8 GB y 100 GB. Estas cifras describen los recursos contratados. La capacidad efectiva deberá medirse con la carga esperada del piloto. [Planes VPS de Hostinger](https://www.hostinger.com/es/servidor-vps)

Controle CPU, memoria libre, espacio de copias, latencia de catálogo y tiempos de confirmación de las pasarelas. Evalúe KVM 2 si la CPU o la RAM se sostienen cerca de su límite durante picos, o si agregará servicios dentro del VPS. Si crecen las escrituras simultáneas y aparecen esperas de SQLite, revise la base y la concurrencia antes de atribuir el problema al plan. Mantenga las copias cifradas en almacenamiento externo y pruebe la restauración. [Límites de los VPS](https://www.hostinger.com/br/support/parametros-e-limites-dos-planos-de-hospedagem-da-hostinger/) · [Guía de respaldos](HOSTINGER.md)
