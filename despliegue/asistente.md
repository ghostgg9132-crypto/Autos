# Evolución del asistente de Control de Flota

La guía usa ejemplos de español informal, equivalencias locales, frases en inglés, tolerancia a un error de escritura y continuidad dentro de la conversación. Consulta solo datos que el portal ya muestra al público. El texto de la conversación no se envía a un servicio externo ni se conserva después de cerrar o recargar la pestaña. No modifica cuentas, pedidos, tarifas ni reservas.

## Opciones de modelo

- [Gemini Flash-Lite](https://ai.google.dev/gemini-api/docs/pricing) es un candidato para interpretar consultas ambiguas y traducir respuestas. Para uso con visitantes, evaluar la modalidad de pago y verificar los términos de datos antes de habilitarla. La documentación distingue los tratamientos de datos del plan gratuito y del plan de pago.
- [Qwen3 en Ollama](https://ollama.com/library/qwen3) permite más control sobre el procesamiento y admite varios idiomas. Antes de elegirlo, medir respuesta y uso de memoria bajo tráfico simultáneo y verificar el costo total de operación.

## Piloto recomendado

Conservar primero la respuesta directa para procesos del portal. Enviar al modelo solo las consultas públicas ambiguas, previa explicación al visitante, con unos pocos extractos verificados del catálogo y las ayudas. Pedir al modelo que elija fragmentos o enlaces permitidos y redacte la respuesta con esa información. El modelo no debe confirmar stock, cobros, condiciones ni políticas que no estén publicadas. Cuando no pueda responder con certeza, debe ofrecer el contacto del portal.

Evaluar aparte si interesa habilitar preguntas generales. Si se ofrecen, distinguirlas de las respuestas oficiales del portal y mantener fuera de esa modalidad acciones sobre cuentas, cobros o reservas. Antes del piloto, reunir consultas voluntarias y anonimizadas, medir respuestas correctas y fallos de comprensión, y probar costos, límites y caída del proveedor. La guía actual funciona sin credenciales de IA.
