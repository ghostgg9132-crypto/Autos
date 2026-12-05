(function (root) {
  function rut(value) {
    if (typeof value !== 'string' || !/^\s*(?:\d{1,8}|\d{1,2}\.\d{3}\.\d{3})-?[\dkK]\s*$/.test(value)) return null;
    const compact = value.replace(/[.\s-]/g, '').toUpperCase();
    const digits = String(Number(compact.slice(0, -1)));
    if (digits === '0') return null;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) sum += Number(digits.at(-1 - i)) * (2 + i % 6);
    const check = 11 - sum % 11;
    if (compact.at(-1) !== (check === 11 ? '0' : check === 10 ? 'K' : String(check))) return null;
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + compact.at(-1);
  }

  function numero(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value !== 'string') return NaN;
    const input = value.trim().replace(/^\$\s*/, '');
    if (/^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(input)) {
      return Number(input.replace(/\./g, '').replace(',', '.'));
    }
    return /^-?\d+\.\d+$/.test(input) ? Number(input) : NaN;
  }

  function nombrePedido(value) {
    const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
    return name.length >= 2 && name.length <= 120 &&
      /^\p{L}[\p{L}\p{M}]*(?:[ '’.-]+\p{L}[\p{L}\p{M}]*)*\.?$/u.test(name) ? name : null;
  }

  function telefonoPedido(value) {
    const phone = typeof value === 'string' ? value.trim() : '';
    const digits = phone.replace(/\D/g,'');
    if (phone.length > 24 || !/^\+?[\d() -]+$/.test(phone) || !/^\d{8,15}$/.test(digits) || /^0+$/.test(digits)) return null;
    if (!phone.startsWith('+')) return phone;
    if (digits.startsWith('0') || (digits.startsWith('56') && digits.length !== 11) ||
        (digits.startsWith('1') && digits.length !== 11)) return null;
    return phone;
  }

  const validation = { rut, numero, nombrePedido, telefonoPedido };
  if (typeof module !== 'undefined' && module.exports) module.exports = validation;
  else root.FlotaValidacion = validation;
})(globalThis);
