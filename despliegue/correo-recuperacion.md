# Recuperación de acceso con correo

El usuario solicita un enlace en Acceso → Olvidé mi contraseña. El portal muestra la misma confirmación tanto si el correo está registrado como si no. Para una cuenta habilitada y con correo verificado, se envía un enlace privado que vence en 30 minutos. Al elegir una nueva contraseña se invalidan el enlace y las sesiones anteriores. La persona debe poder entrar con su contraseña nueva.

## Preparar el remitente

- Hostinger Email: cree un buzón del dominio, por ejemplo `acceso@rentacarmmv.tech`, y complete los registros de correo que indica el panel. Configure `smtp.hostinger.com`, puerto 465 y TLS, con el correo completo como usuario. [Datos oficiales de Hostinger](https://www.hostinger.com/support/1575756-how-to-get-email-account-configuration-details-for-hostinger-email/).
- Brevo: autentique el dominio y defina un remitente. Configure `smtp-relay.brevo.com`, puerto 587 y STARTTLS, con el usuario SMTP y la clave SMTP del proveedor. [Datos oficiales de Brevo](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP).

El registro web por correo también queda disponible al habilitar SMTP. Los usuarios nuevos deben verificar su correo y quedar aprobados. Una cuenta creada por enlace manual que todavía no tiene correo verificado sigue recuperando el acceso con ayuda del administrador.

## Ponerlo en servicio y comprobarlo

1. Ejecute `bash despliegue/configurar-smtp.sh` e ingrese la clave en el campo oculto. El asistente valida la autenticación antes de habilitar el servicio.
2. Use una cuenta de prueba aprobada con una bandeja que controle. Desde el sitio público, abra **Olvidé mi contraseña**, complete Turnstile y envíe la solicitud.
3. Compruebe que el correo llegue a la bandeja correcta y venga del remitente del portal. Revise el enlace HTTPS, el asunto y el aviso de 30 minutos.
4. Elija una contraseña nueva con el enlace. Compruebe que la clave anterior y la sesión previa fallen, que la nueva clave permita entrar y que el enlace no se pueda usar otra vez.

La prueba automática `node --test tests/smtp.test.js` ejecuta el flujo contra un receptor SMTP local. Esa prueba verifica el transporte y el cambio de contraseña; no valida la entrega del proveedor real.
