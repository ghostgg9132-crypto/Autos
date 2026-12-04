# Tarifas del catálogo y puesta en marcha de pagos

Las tarifas de arriendo se editan desde Mi cuenta → Publicaciones. El campo CLP define el monto estimado por día. El campo USD es informativo y se puede editar por separado. El cliente solicita una cotización desde la ficha. El vendedor o administrador emite la oferta final y el cliente debe confirmarla desde su cuenta antes de iniciar el pago.

Las tarifas originales del folleto se usan en RAV4, Seltos, ML 350, Cayenne y Explorer. Para el resto se usan estimaciones de mercado por categoría, no cotizaciones para cada patente. Se contrastaron las clases ofrecidas por [Mitta](https://mitta.cl/rent-a-car-personas/), los [furgones de Chilean Rent-A-Car](https://www.chileanrentacar.cl/arriendo-de-furgones/), las [flotas premium](https://premiumrental.cl/) y las [motos de Motorent Chile](https://motorentchile.cl/flota). Las equivalencias iniciales emplean el [dólar observado del Banco Central](https://si3.bcentral.cl/Bdemovil/bde/indicadoresdiarios), CLP 1.024,61 por US$ 1 al 03/12/2026. Se almacenan por separado y no cambian automáticamente.

Los archivos de imágenes llevan créditos en el catálogo y en `src/fleet-reference/fuentes-imagenes.json`. Las patentes y los datos de motores permanecen en el ámbito de administración.

## Configurar las credenciales

En Hostinger, abra la VPS → **Consola web**. Para `rentacarmmv.tech`, las claves quedan en `/opt/flota/.env`. El asistente solicita cada dato sin mostrarlo en pantalla y aplica la configuración al servicio.

```bash
cd /opt/flota
bash despliegue/configurar-pagos.sh sandbox
```

Haga la prueba en un portal piloto HTTPS con base, usuarios y bandejas de prueba. Deje el portal público en `disabled` mientras completa el piloto. Al ejecutar el asistente en el piloto, use las claves de prueba de cada cuenta.

| Servicio | Campo solicitado | Dónde obtenerlo |
| --- | --- | --- |
| Mercado Pago | Access Token | **Tus integraciones** → aplicación Checkout Pro → **Credenciales de prueba** |
| Mercado Pago | Clave secreta de Webhooks | En la misma aplicación, **Webhooks** → **Configurar notificación** → entorno correspondiente → **Clave secreta** |
| Flow | ApiKey y SecretKey | **Mis datos** en la cuenta de Flow del entorno correspondiente |

Las credenciales de pruebas se guardan como `MERCADOPAGO_TEST_ACCESS_TOKEN`, `MERCADOPAGO_TEST_WEBHOOK_SECRET`, `FLOW_SANDBOX_API_KEY` y `FLOW_SANDBOX_SECRET_KEY`. En producción se usan `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET`, `FLOW_API_KEY` y `FLOW_SECRET_KEY`. Tanto el Access Token de prueba actual como el productivo de Mercado Pago pueden comenzar con `APP_USR`. Confirme el entorno **Prueba** o **Producción** en el panel antes de copiarlo. [Credenciales de Mercado Pago](https://www.mercadopago.cl/developers/es/docs/checkout-bricks/additional-content/your-integrations/credentials).

Configure el evento **Pagos** de Mercado Pago con `https://<dominio-del-entorno>/pagos/mercadopago`. El portal indica a Flow las rutas `/pagos/flow` para confirmación y `/pagos/flow/retorno` para volver al sitio. Use el dominio público del entorno probado. Pegue las claves solo en la consola. [Credenciales y medios de prueba de Mercado Pago](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/integration-test/test-purchases) · [Webhooks de Mercado Pago](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/payment-notifications) · [Credenciales de Flow Sandbox](https://developers.flow.cl/docs/intro).

## Prueba desde el correo hasta el comprobante

1. En una ventana sin sesión, elija la comuna, las fechas y un vehículo. Solicite la cotización con un correo de prueba y abra su enlace. Compare el total en CLP, la modalidad y la garantía separada con la ficha. Para continuar al pago, complete nombre y teléfono.
2. Compruebe que la oferta conserva el precio publicado en el momento de cotizar, que el enlace vence en 48 horas y que otro cliente no puede abrir el pedido. Para arriendo, el retiro está disponible en Vitacura sin cargo. La entrega a domicilio exige comuna de la Región Metropolitana, calle y número, y agrega $50.000 CLP una vez al total. Una cotización sin confirmar no bloquea la unidad. La reserva temporal se crea al confirmar los datos, siempre que la unidad aún esté disponible.
3. Acepte la oferta y compruebe que se muestre el mismo importe en la pasarela. Con usuarios y medios de prueba, complete un pago aprobado y otro rechazado en cada pasarela. Compruebe la notificación del proveedor, el estado en **Mis pedidos** y el comprobante del pago aprobado. Registre los folios y el estado recibido, sin guardar credenciales, enlaces de activación ni datos de pago.
4. En Flow, elija el medio de pago y deje vencer la reserva antes de completar la operación. Verifique que expire la orden aunque el medio ya se haya elegido. En Mercado Pago repita el caso con la preferencia vencida. Si el proveedor reporta una aprobación posterior, el cliente debe ver el pedido en revisión y soporte debe poder identificarlo. Verifique que una segunda reserva, tomada después del vencimiento de la primera, siga intacta. Repita la notificación y compruebe que no duplique el pedido ni el comprobante. [Vigencia de preferencias de Mercado Pago](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/additional-settings/term-of-preference) · [Vigencia de órdenes de Flow](https://developers.flow.cl/docs/tutorial-basics/create-order).
5. Restaure el SMTP tras simular una caída del destinatario de empresa. Verifique el reintento del aviso faltante y que se mantenga el mismo folio, sin reenviar el correo ya entregado al cliente. La cola intenta de nuevo a los 30 segundos, dos minutos y diez minutos tras cada fallo. Cuando se agotan los intentos, el administrador puede reenviar solo el aviso fallido hasta dos veces.
6. Revise una notificación y un enlace de un solo uso en cuentas de prueba de Gmail y Outlook. Compruebe la versión HTML, el respaldo de texto y que el dominio del remitente autentique con DKIM y DMARC. Abra **Mostrar original** en Gmail o **Ver → Detalles del mensaje** en Outlook. Compruebe que el enlace abre el dominio esperado y se invalida tras utilizarlo. [Gmail](https://support.google.com/mail/answer/29436?hl=es) · [Outlook](https://support.microsoft.com/es-es/outlook/view-internet-message-headers-in-outlook) · [Autenticación de dominios en Brevo](https://help.brevo.com/hc/es/articles/12163873383186-Autenticar-el-dominio-con-Brevo-c%C3%B3digo-Brevo-DKIM-DMARC).

El administrador de Rental MVV se encarga de revisar alertas por aprobación vencida, doble pago, reembolso y correo fallido. Debe contrastar el folio del pedido y la referencia de la pasarela con los movimientos del proveedor antes de cerrar la alerta. Para un reembolso, use la cuenta de comercio del proveedor y concilie el resultado con el pedido. Revise movimientos pendientes antes de cambiar de ambiente o desactivar las pasarelas. [Ayuda de Flow](https://developers.flow.cl/api) · [Consulta de pagos de Mercado Pago](https://www.mercadopago.cl/developers/es/reference/online-payments/checkout-pro/search-payments/get).

## Activar en rentacarmmv.tech después del piloto

Tras validar los casos anteriores con las cuentas de prueba reales de ambas pasarelas, ejecute el asistente en la VPS del sitio público con las claves de producción y confirme el cambio en la consola.

```bash
cd /opt/flota
bash despliegue/configurar-pagos.sh live
```

El comando `bash despliegue/configurar-pagos.sh disabled` deja de abrir cobros desde el portal y conserva los datos de configuración de ambas pasarelas. Revise en el panel del proveedor las transacciones iniciadas antes de deshabilitarlo.
