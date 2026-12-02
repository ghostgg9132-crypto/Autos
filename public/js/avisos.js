function escribirAviso(caja, { titulo, detalle, variante = 'info' }) {
  caja.dataset.variante = variante;
  caja.querySelector('[data-aviso-titulo]').textContent = titulo;
  caja.querySelector('[data-aviso-detalle]').textContent = detalle;
  caja.hidden = false;
}

function mensajeCampo(campo) {
  const etiqueta = campo.labels?.[0];
  const nombre = (etiqueta?.querySelector('span')?.textContent || etiqueta?.firstChild?.textContent || campo.getAttribute('aria-label') || 'este campo').trim();
  const validez = campo.validity;
  if (validez.valueMissing) return 'Complete el campo «' + nombre + '».';
  if (validez.typeMismatch && campo.type === 'email') return 'Escriba un correo electrónico válido.';
  if (validez.tooShort) return '«' + nombre + '» debe tener al menos ' + campo.minLength + ' caracteres.';
  if (validez.tooLong) return '«' + nombre + '» admite hasta ' + campo.maxLength + ' caracteres.';
  if (validez.patternMismatch) return 'Revise el formato de «' + nombre + '».';
  return 'Revise «' + nombre + '». ' + campo.validationMessage;
}
