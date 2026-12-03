# Tarifas del catálogo y puesta en marcha de pagos

Las tarifas de arriendo se editan desde Mi cuenta → Publicaciones. El campo CLP define el monto por día. El campo USD es informativo y se puede editar por separado. Mientras una tarifa esté marcada como referencial, el cliente puede calcular un estimado y cotizar, y el servidor bloquea la reserva con ese valor. Quite la marca al confirmar el valor definitivo en CLP.

Las tarifas originales del folleto se usan en RAV4, Seltos, ML 350, Cayenne y Explorer. Para el resto se usan estimaciones de mercado por categoría, no cotizaciones para cada patente. Se contrastaron las clases ofrecidas por [Mitta](https://mitta.cl/rent-a-car-personas/), los [furgones de Chilean Rent-A-Car](https://www.chileanrentacar.cl/arriendo-de-furgones/), las [flotas premium](https://premiumrental.cl/) y las [motos de Motorent Chile](https://motorentchile.cl/flota). Las equivalencias iniciales emplean el [dólar observado del Banco Central](https://si3.bcentral.cl/Bdemovil/bde/indicadoresdiarios), CLP 1.024,61 por US$ 1 al 03/12/2026. Se almacenan por separado y no cambian automáticamente.

Los archivos de imágenes llevan créditos en el catálogo y en `src/fleet-reference/fuentes-imagenes.json`. Las patentes y los datos de motores permanecen en el ámbito de administración.

## Integración de pagos

1. Mantenga los pagos públicos desactivados mientras prepara un entorno HTTPS de prueba y una cuenta de cliente con correo válido.
2. Configure `PAYMENT_MODE=sandbox` y las credenciales de prueba privadas de cada pasarela. Para Mercado Pago use `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET`. Para Flow use `FLOW_API_KEY` y `FLOW_SECRET_KEY`.
3. Mercado Pago Checkout Pro recibe notificaciones en `/pagos/mercadopago`. Use el evento Pagos. Flow recibe la URL de confirmación `/pagos/flow` y la de retorno `/pagos/flow/retorno` al solicitar el pago. El monto enviado a los dos proveedores se expresa en CLP.
4. Pruebe un pago aprobado y uno rechazado por proveedor, la recepción de la notificación firmada, la actualización del estado en Mis pedidos y el comprobante. Después cambie al entorno productivo y guarde sus credenciales únicamente en el servidor.

Documentación de [Mercado Pago Checkout Pro](https://www.mercadopago.cl/developers/es/docs/checkout-pro-preferences/overview) y [Flow](https://developers.flow.cl/api).
