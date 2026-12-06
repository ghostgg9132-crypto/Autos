# QA y continuidad de Rental MVV

## Pauta antes de entregar un cambio

1. Revisa `git status --short`, el diff y el caso que debe funcionar. Respeta los cambios locales existentes.
2. Ejecuta `npm ci`, `npm test` y, para cambios de cliente, `npm run test:e2e`. Instala el navegador de pruebas una vez con `npx playwright install chromium`. Para usar un Chromium ya instalado, define `PLAYWRIGHT_CHROMIUM_PATH` con su ruta.
3. Revisa el flujo afectado en escritorio y móvil si cambiaste la interfaz. Si falla E2E, revisa la captura o traza local en `test-results/`; no la subas junto con los cambios.
4. Cierra con cuatro datos: qué cambió, qué probaste, qué quedó pendiente y cuál es el siguiente paso. Separa simulación, entorno oficial de prueba y producción.

Las pruebas E2E levantan el portal en loopback, con base temporal, correo SMTP capturado localmente y pagos demo. No requieren ni deben usar el archivo .env del negocio. No apuntan a producción.

## Traspaso para un chat nuevo

- **Base de trabajo:** `e8d1f17` en `codex/rental-mvv-qa-visual`, más los cambios locales de QA. Verifica el HEAD actual antes de reutilizar resultados.
- **Reglas vigentes:** precios oficiales en CLP; una cotización vigente conserva su monto; solo Admin publica; retiro gratis en Vitacura y entrega a domicilio de $50.000 una vez. No asumir cambios de cobertura ni de devolución.
- **Pruebas de navegador:** respuesta de envío perdida y reintento con el mismo folio; cambio de unidad sin perder fecha y domicilio; pago simulado y recuperación del mismo comprobante en una sesión nueva.
- **Siguiente paso:** probar Mercado Pago y Flow en sus entornos oficiales y aislados; las simulaciones locales no los reemplazan. Acordar preparación después de una devolución tardía antes de cambiar esa lógica.
- **Límites:** no hay despliegue ni cobros reales incluidos en esta entrega.
