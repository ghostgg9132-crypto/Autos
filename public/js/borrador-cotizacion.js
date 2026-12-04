'use strict';

(function (root) {
  const server = typeof module === 'object' && module.exports;
  const covered = server ? require('./comunas-arriendo') : root.comunasArriendo;
  const key = 'flota-cotizacion-v1';
  const day = 86_400_000;
  const clock = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Santiago', year:'numeric', month:'2-digit', day:'2-digit' });

  function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const time = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value ? time : NaN;
  }

  function normalizar(value, now = Date.now()) {
    if (!value || typeof value !== 'object') return null;
    const vehiculo = String(value.vehiculo ?? '');
    const { tipo, comuna, desde, hasta, tipo_entrega } = value;
    if (!/^[1-9]\d{0,14}$/.test(vehiculo) || !['arriendo','venta'].includes(tipo) || !covered.includes(comuna)) return null;
    const today = date(clock.format(new Date(now)));
    if (tipo === 'arriendo') {
      const start = date(desde);
      const duration = (date(hasta) - start) / day;
      if (!(start >= today && start <= today + 365 * day && duration >= 1 && duration <= 90)) return null;
    }
    const result = { vehiculo, tipo, comuna };
    if (tipo === 'arriendo') Object.assign(result,{ desde,hasta });
    if (['retiro_sucursal','entrega_domicilio'].includes(tipo_entrega)) result.tipo_entrega = tipo_entrega;
    return result;
  }

  function temporal(value, now = Date.now()) {
    const draft = normalizar(value,now);
    if (!draft) return null;
    const deadline = value.expira ?? now + day;
    if (!Number.isSafeInteger(deadline) || deadline <= now) return null;
    return { ...draft, expira:Math.min(deadline,now+day) };
  }

  function leer() {
    try {
      const raw = JSON.parse(root.localStorage.getItem(key));
      const draft = temporal(raw);
      if (!draft && raw) root.localStorage.removeItem(key);
      return draft;
    } catch { return null; }
  }

  function guardar(value) {
    const draft = temporal(value);
    if (draft) {
      try { root.localStorage.setItem(key,JSON.stringify(draft)); } catch { /* Los parámetros de acceso conservan la selección. */ }
    }
    return draft;
  }

  function quitar(expected) {
    try {
      const stored = leer();
      if (!expected || clave(stored) === clave(expected)) root.localStorage.removeItem(key);
    } catch { /* El almacenamiento puede estar deshabilitado. */ }
  }

  function parametros(value, includeExpiry = false) {
    return new URLSearchParams((includeExpiry ? temporal(value) : normalizar(value)) || {});
  }

  function desdeParametros(params) {
    const value = Object.fromEntries(params);
    if (params.has('expira')) value.expira = Number(value.expira);
    return temporal(value);
  }

  function clave(value) { return parametros(value).toString(); }
  const api = { normalizar,temporal,leer,guardar,quitar,parametros,desdeParametros,clave };
  if (server) module.exports = api;
  else root.borradorCotizacion = api;
})(globalThis);
