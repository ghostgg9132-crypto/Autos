'use strict';

const marca = 'Rental MVV';

const plantillas = Object.freeze({
  registro: { grupo: 'REGISTRO', titulo: 'Verifique su correo', asunto: 'Verifique su correo para completar el registro', pre: 'Confirme su correo para habilitar su cuenta.', cuerpo: `Confirme su dirección de correo y cree su contraseña. Después podrá iniciar sesión en ${marca}.`, accion: 'Verificar mi correo', vence: '24 horas' },
  activar: { grupo: 'INVITACIÓN', titulo: 'Active su cuenta', asunto: 'Active su cuenta', pre: 'Su enlace de activación está listo.', cuerpo: `El administrador le invitó a ${marca}. Abra el enlace para verificar su correo y crear su contraseña. Si su cuenta requiere aprobación, el portal se lo indicará al terminar.`, accion: 'Activar mi cuenta', vence: '24 horas' },
  recuperar: { grupo: 'SEGURIDAD', titulo: 'Recupere su contraseña', asunto: 'Recupere su contraseña', pre: 'Use un enlace de un solo uso para elegir una nueva contraseña.', cuerpo: 'Recibimos una solicitud para restablecer la contraseña de su cuenta. Abra el enlace para elegir una nueva.', accion: 'Restablecer contraseña', vence: '30 minutos' },
  cambiar: { grupo: 'SEGURIDAD', titulo: 'Confirme el cambio de contraseña', asunto: 'Confirme el cambio de contraseña', pre: 'Su contraseña no cambia hasta que complete el proceso.', cuerpo: 'Se solicitó cambiar la contraseña de su cuenta. Abra el enlace para confirmar la solicitud y elegir la nueva contraseña.', accion: 'Confirmar cambio', vence: '30 minutos' },
  bienvenida: { grupo:'BIENVENIDA', titulo:`Bienvenido a ${marca}`, asunto:'Su cuenta ya está lista', pre:'Su primer inicio de sesión fue exitoso.', cuerpo:`Su cuenta está lista. Gracias por registrarse en ${marca}.`, accion:'Ingresar al portal', ruta:'/acceso' },
  actualizada: { grupo: 'AVISO DE SEGURIDAD', titulo: 'Su contraseña se actualizó', asunto: 'Su contraseña se actualizó', pre: 'Las sesiones anteriores de su cuenta se cerraron.', cuerpo: 'La contraseña de su cuenta se actualizó y las sesiones anteriores se cerraron. No necesita hacer nada si usted realizó el cambio.' },
  solicitud_cliente: { grupo:'COTIZACIÓN', titulo:'Recibimos su solicitud', asunto:'Recibimos su solicitud de cotización', pre:'Su solicitud quedó registrada.', cuerpo:'Nuestro equipo revisará la disponibilidad y le enviará el valor final por correo.', accion:'Ver mi solicitud' },
  solicitud_empresa: { grupo:'COTIZACIÓN', titulo:'Nueva solicitud de cotización', asunto:'Nueva solicitud de cotización', pre:'Un cliente solicitó un vehículo.', cuerpo:'Revise la solicitud y envíe el valor final desde el portal.', accion:'Revisar solicitud' },
  pago_confirmado: { grupo:'PAGO', titulo:'Pago confirmado', asunto:'Pago confirmado', pre:'Tu pedido y comprobante ya están disponibles.', cuerpo:'Guarda el número del pedido. Si quieres abrir el comprobante desde otro dispositivo, solicita un enlace con el correo que usaste al cotizar.', accion:'Recuperar comprobante' },
  enlace_comprobante: { grupo:'COMPROBANTE', titulo:'Tu enlace al comprobante', asunto:'Abre el comprobante de tu pedido', pre:'El enlace vence en 30 minutos y se usa una sola vez.', cuerpo:'Abre este enlace para consultar el pedido y guardar o imprimir el comprobante. El enlace vence en 30 minutos y permite un solo uso.', accion:'Abrir comprobante' },
  cotizacion: { grupo:'COTIZACIÓN', titulo:'Su cotización está lista', asunto:'Su cotización está lista', pre:'Revise el valor final y confirme su solicitud.', cuerpo:'Revise el precio total y la vigencia. Inicie sesión para confirmar la cotización y elegir un medio de pago.', accion:'Revisar cotización' },
});

const esc = (v) => String(v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const tabla = 'role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"';

function render(tipo, datos = {}) {
  if (!Object.hasOwn(plantillas, tipo)) throw new TypeError('Tipo de correo desconocido');
  const guest = tipo === 'cotizacion' && datos.enlace_invitado;
  const p = guest ? { ...plantillas[tipo], cuerpo:'Revisa el precio oficial en CLP, las fechas y la vigencia. El importe de esta cotización se mantiene hasta su vencimiento.', accion:'Revisar y confirmar' } : plantillas[tipo];
  const base = new URL(datos.origin);
  const loopback = !['production', 'prod'].includes(process.env.NODE_ENV) && datos.allowLocalPreview === true && base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !loopback) || base.href !== base.origin + '/') throw new TypeError('Se requiere el origen HTTPS del portal');
  let href = '';
  if (tipo === 'pago_confirmado') {
    if (!/^CF-[a-f0-9]{24}$/.test(datos.pedido || '')) throw new TypeError('Pedido inválido');
    href = base.origin + '/?recuperar=' + datos.pedido;
  } else if (tipo === 'enlace_comprobante') {
    if (!/^[A-Za-z0-9_-]{43}$/.test(datos.token || '')) throw new TypeError('Enlace de comprobante inválido');
    href = base.origin + '/#comprobante=' + datos.token;
  } else if (p.vence) {
    const url = new URL(datos.url);
    const token = url.hash.slice(1);
    if (url.origin !== base.origin || url.username || url.password || url.pathname !== '/acceso' || url.search ||
        !new RegExp('^' + tipo + '=[A-Za-z0-9_-]{43}$').test(token)) throw new TypeError('Enlace de cuenta inválido');
    href = url.href;
  } else if (guest) {
    if (!/^SA-[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/.test(guest)) throw new TypeError('Enlace de cotización inválido');
    href = base.origin + '/#cotizacion=' + guest;
  } else if (p.ruta) href = base.origin + p.ruta;
  else if (p.accion) {
    if (!/^SA-[a-f0-9]{24}$/.test(datos.folio || '')) throw new TypeError('Folio de cotización inválido');
    href = base.origin + '/mi-cuenta?tab=solicitudes&cotizacion=' + datos.folio;
  }
  const rol = tipo === 'bienvenida' ? String(datos.rol || '').trim() : '';
  const detalles = datos.detalles || [];
  const aviso = tipo === 'actualizada'
    ? 'Si no reconoce este cambio, contacte al administrador del portal.'
    : p.vence ? 'Si no hizo esta solicitud, puede ignorar este correo.' : '';
  const vencimiento = p.vence ? 'Enlace de un solo uso. Vence en ' + p.vence + '.' : '';
  const texto = [p.titulo, p.cuerpo, rol && 'Perfil: ' + rol, detalles.map(([key,value]) => key + ': ' + value).join('\n'), href && p.accion + ': ' + href, vencimiento, aviso, marca, base.hostname].filter(Boolean).join('\n\n');
  const cuadro = (contenido, fondo, borde) => '<table ' + tabla + ' style="margin-top:22px"><tr><td bgcolor="' + fondo + '" style="padding:12px 15px;border-left:3px solid ' + borde + ';font-size:14px;line-height:1.55;color:#20322e;overflow-wrap:anywhere;word-break:break-word">' + contenido + '</td></tr></table>';
  const cuerpo = [
    '<div style="margin:0;background:#f3f3ed;color:#172925;font-family:Arial,Helvetica,sans-serif">',
    '<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all" aria-hidden="true">' + esc(p.pre) + '</div>',
    '<table ' + tabla + ' bgcolor="#f3f3ed"><tr><td align="center" style="padding:20px 12px">',
    '<!--[if mso]><table role="presentation" align="center" width="560"><tr><td><![endif]-->',
    '<table ' + tabla + ' style="width:100%;max-width:560px;border:1px solid #d4dfd9;border-collapse:separate;border-radius:16px;overflow:hidden">',
    '<tr><td bgcolor="#045b4f" style="padding:19px 23px;color:#fff;font-family:Arial,Helvetica,sans-serif">',
    '<div style="font-size:18px;font-weight:bold;line-height:1.25">' + esc(marca) + '</div></td></tr>',
    '<tr><td bgcolor="#ffffff" style="padding:26px 23px;color:#172925;font-family:Arial,Helvetica,sans-serif">',
    '<div style="color:#045b4f;font-size:11px;letter-spacing:1.5px;font-weight:bold;line-height:1.4">' + esc(p.grupo) + '</div>',
    '<h1 style="margin:8px 0 11px;font-size:28px;line-height:1.17;letter-spacing:-.3px">' + esc(p.titulo) + '</h1>',
    '<p style="margin:0;color:#324640;font-size:16px;line-height:1.55">' + esc(p.cuerpo) + '</p>',
    rol ? cuadro('Perfil: <strong>' + esc(rol) + '</strong>', '#e8f5ef', '#045b4f') : '',
    detalles.length ? cuadro(detalles.map(([key,value]) => '<strong>' + esc(key) + '</strong><br>' + esc(value)).join('<br>'), '#e8f5ef', '#045b4f') : '',
    href ? '<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:22px"><tr><td align="center" bgcolor="#045b4f" style="border-radius:8px;mso-padding-alt:15px 21px"><a href="' + esc(href) + '" style="display:inline-block;padding:15px 21px;font-family:Arial,Helvetica,sans-serif;color:#fff;background:#045b4f;border-radius:8px;font-size:15px;font-weight:bold;line-height:20px;text-decoration:none">' + esc(p.accion) + '</a></td></tr></table>' : '',
    vencimiento ? cuadro('Enlace de un solo uso. Vence en <strong>' + esc(p.vence) + '</strong>.', '#e8f5ef', '#045b4f') : '',
    aviso && tipo === 'actualizada' ? cuadro(esc(aviso), '#fff4de', '#ad7821') : '',
    p.vence ? '<p style="margin:16px 0 0;color:#3e514b;font-size:13px;line-height:1.55">Si el botón no abre, use este enlace:<br><a href="' + esc(href) + '" style="color:#045b4f;word-break:break-all;overflow-wrap:anywhere">' + esc(href) + '</a></p><p style="margin:12px 0 0;color:#3e514b;font-size:13px;line-height:1.55">' + esc(aviso) + '</p>' : '',
    '</td></tr><tr><td bgcolor="#edf4ef" style="padding:13px 23px;font-size:12px;line-height:1.45;color:#3e514b;font-family:Arial,Helvetica,sans-serif"><strong>' + esc(marca) + '</strong> &nbsp;·&nbsp; ' + esc(base.hostname) + '</td></tr>',
    '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></div>'
  ].join('');
  return { subject: p.asunto + ' · ' + marca, text: texto, html: '<!doctype html><html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0">' + cuerpo + '</body></html>' };
}

module.exports = { marca, render };
