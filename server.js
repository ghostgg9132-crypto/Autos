// Servidor HTTP de Rental MVV — API JSON y archivos estáticos.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { production, origin: configOrigin, contact, port: PORT, validEmail } = require('./src/config');
const accounts = require('./src/accounts');
const mail = require('./src/mail');
const turnstile = require('./src/turnstile');
const companies = require('./src/companies');
const { isIP } = require('node:net');
const crypto = require('node:crypto');
const { numero, rut } = require('./public/js/validacion');
const { open, CATEGORIAS, TIPOS, COMBUSTIBLES, ESTADOS, PROPIEDAD, TIPOS_INCIDENTE, LICENCIAS, DOCUMENTOS } = require('./src/db');
const auth = require('./src/auth');
const market = require('./src/market');
const marketPayments = require('./src/market-payments');

const PUBLIC_DIR = path.join(__dirname, 'public');
const db = open();
auth.initAuth(db);

accounts.init(db);
turnstile.init(db);
market.init(db);
const dummyPassword = auth.hashPassword(crypto.randomBytes(32).toString('hex'));
function clientIp(req) {
  const forwarded = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',').at(-1).trim() : '';
  return process.env.TRUST_PROXY === '1' && isIP(forwarded) ? forwarded : req.socket.remoteAddress || 'desconocida';
}

function limitar(req, grupo, max, minutos, clave = clientIp(req)) {
  if (!accounts.limit(db, grupo, clave, max, minutos)) throw httpError(429, `Alcanzó el límite de intentos para esta acción. Espere hasta ${minutos} minutos antes de volver a intentarlo.`, 'LIMITE_INTENTOS');
}

// =====================================================================
// Utilidades
// =====================================================================
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => fmtDate(new Date());
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtDate(d); };
const addMonths = (s, n) => { const d = parseDate(s); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return fmtDate(d); };
function monthKeys(n) {
  const now = new Date(); const out = [];
  for (let i = n - 1; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); }
  return out;
}
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthLabel = (k) => { const [y, m] = k.split('-'); return `${MESES[Number(m) - 1]} ${y.slice(2)}`; };
const fmtN = (n) => Math.round(n).toLocaleString('es-CL');
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
function httpError(status, message, codigo) { return Object.assign(new Error(message), { status, codigo }); }
const DESCONOCIDO = (x) => !x || /^(sin datos|desconocid[oa]|s\/d|n\/a|-)$/i.test(String(x).trim());
const datosCompletos = (v) => !DESCONOCIDO(v.marca) && !DESCONOCIDO(v.modelo) && !!v.anio && v.km_actual > 0;
function normFecha(s) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valida(`${m[1]}-${pad(m[2])}-${pad(m[3])}`);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return valida(`${m[3]}-${pad(m[2])}-${pad(m[1])}`);
  return null;
  function valida(f) { const d = parseDate(f); return fmtDate(d) === f ? f : null; }
}
const pagina = (value, fallback, max) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};
function texto(value, field, max = 120) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) || value.trim().length > max) {
    throw httpError(400, 'Revise el campo ' + field + ' (máximo ' + max + ' caracteres).');
  }
  return value.trim() || null;
}

// =====================================================================
// Estadísticas por vehículo
// =====================================================================
function computeStats() {
  const meses = monthKeys(12);
  const iniVentana = meses[0] + '-01', iniMes = meses[11] + '-01', iniMesAnt = meses[10] + '-01';
  const ini90 = addDays(today(), -90);
  const stats = new Map();
  for (const v of db.prepare('SELECT id FROM vehiculos').all()) stats.set(v.id, { gasto_mes: 0, gasto_mes_ant: 0, gasto_12m: 0, litros_12m: 0, prom_mensual: 0, km_12m: 0, km_mes: null, costo_km: null, rendimiento: null, rend_90: null, litros_90: 0, km_90: 0, ultima_lectura: null, dias_sin_lectura: null });

  for (const r of db.prepare(`SELECT vehiculo_id,
      SUM(CASE WHEN fecha >= ? THEN monto ELSE 0 END) gasto_mes,
      SUM(CASE WHEN fecha >= ? AND fecha < ? THEN monto ELSE 0 END) gasto_mes_ant,
      SUM(monto) gasto_12m,
      SUM(CASE WHEN categoria = 'Combustible' THEN COALESCE(litros,0) ELSE 0 END) litros_12m,
      SUM(CASE WHEN categoria = 'Combustible' AND fecha >= ? THEN COALESCE(litros,0) ELSE 0 END) litros_90,
      MIN(fecha) primer_gasto
    FROM gastos WHERE fecha >= ? GROUP BY vehiculo_id`).all(iniMes, iniMesAnt, iniMes, ini90, iniVentana)) {
    const s = stats.get(r.vehiculo_id); if (!s) continue;
    Object.assign(s, { gasto_mes: r.gasto_mes, gasto_mes_ant: r.gasto_mes_ant, gasto_12m: r.gasto_12m, litros_12m: r.litros_12m, litros_90: r.litros_90 });
    s.prom_mensual = r.gasto_12m / Math.max(1, meses.length - meses.indexOf(r.primer_gasto.slice(0, 7)));
  }
  for (const r of db.prepare(`SELECT vehiculo_id, MIN(km) kmin, MAX(km) kmax, MIN(fecha) fmin, MAX(fecha) fmax,
      MIN(CASE WHEN fecha >= ? THEN km END) kmin90, MAX(CASE WHEN fecha >= ? THEN km END) kmax90
      FROM lecturas_km WHERE fecha >= ? GROUP BY vehiculo_id`).all(ini90, ini90, iniVentana)) {
    const s = stats.get(r.vehiculo_id); if (!s) continue;
    s.km_12m = r.kmax - r.kmin;
    s.km_90 = r.kmin90 != null ? r.kmax90 - r.kmin90 : 0;
    const dias = daysBetween(r.fmin, r.fmax);
    if (dias >= 20) s.km_mes = Math.round(s.km_12m / (dias / 30.44));
  }
  // Rendimiento últimos 90 días, método "tanque a tanque": km recorridos entre la primera y la última carga
  // dividido por los litros cargados después de la primera carga (la primera solo marca el punto de partida).
  for (const r of db.prepare(`WITH c AS (SELECT vehiculo_id, km, litros FROM gastos
        WHERE categoria = 'Combustible' AND fecha >= ? AND km IS NOT NULL AND litros > 0),
      m AS (SELECT vehiculo_id, MIN(km) kmin, MAX(km) kmax FROM c GROUP BY vehiculo_id)
      SELECT m.vehiculo_id, m.kmax - m.kmin km, (SELECT SUM(litros) FROM c WHERE c.vehiculo_id = m.vehiculo_id AND c.km > m.kmin) litros
      FROM m`).all(ini90)) {
    const s = stats.get(r.vehiculo_id); if (!s) continue;
    if (r.km > 300 && r.litros > 30) s.rend_90 = r.km / r.litros;
  }
  const hoy = today();
  for (const r of db.prepare('SELECT vehiculo_id, MAX(fecha) f FROM lecturas_km GROUP BY vehiculo_id').all()) {
    const s = stats.get(r.vehiculo_id); if (!s) continue;
    s.ultima_lectura = r.f; s.dias_sin_lectura = daysBetween(r.f, hoy);
  }
  for (const s of stats.values()) {
    if (s.km_12m > 0) s.costo_km = s.gasto_12m / s.km_12m;
    if (s.litros_12m > 0 && s.km_12m > 0) s.rendimiento = s.km_12m / s.litros_12m;
  }
  return stats;
}

// Información de mantención de un vehículo (por km y por tiempo, lo que ocurra primero)
function mantencion(v) {
  const hoy = today();
  const o = { intervalo_km: v.intervalo_km || 10000, intervalo_meses: v.intervalo_meses || 6, prox_km: v.prox_servicio_km, km_restantes: null, prox_fecha: null, dias_restantes: null, pct: null };
  if (o.prox_km && v.km_actual) {
    o.km_restantes = o.prox_km - v.km_actual;
    o.pct = Math.max(0, Math.min(100, 100 - (o.km_restantes / o.intervalo_km) * 100));
  }
  if (v.fecha_ult_servicio) {
    o.prox_fecha = addMonths(v.fecha_ult_servicio, o.intervalo_meses);
    o.dias_restantes = daysBetween(hoy, o.prox_fecha);
    const pctT = Math.max(0, Math.min(100, 100 - (o.dias_restantes / (o.intervalo_meses * 30.44)) * 100));
    o.pct = o.pct == null ? pctT : Math.max(o.pct, pctT);
  }
  return o;
}
function documentos(v) {
  const hoy = today();
  return DOCUMENTOS.map(([campo, nombre, g]) => ({ campo, nombre, genero: g, fecha: v[campo] || null, dias: v[campo] ? daysBetween(hoy, v[campo]) : null }));
}

// =====================================================================
// Alertas (cada una trae la "acción" sugerida para resolverla)
// =====================================================================
function computeAlerts(vehiculos, stats) {
  const hoy = today();
  const out = [];
  const push = (v, tipo, nivel, mensaje, accion, extra = {}) => out.push({
    vehiculo_id: v?.id ?? null, patente: v?.patente ?? null, marca: v?.marca ?? null, modelo: v?.modelo ?? null, sede: v?.sede ?? extra.sede ?? null,
    tipo, nivel, mensaje, accion, ...extra,
  });
  const conductores = new Map(db.prepare('SELECT * FROM conductores').all().map((c) => [c.id, c]));
  const conVehiculo = new Set();

  for (const v of vehiculos) {
    if (v.conductor_id) conVehiculo.add(v.conductor_id);
    if (v.estado === 'Inactivo') continue;
    const s = stats.get(v.id) || {};
    const m = mantencion(v);
    if (m.km_restantes != null) {
      if (m.km_restantes <= 0) push(v, 'Mantención', 'critica', `Mantención vencida: se pasó por ${fmtN(-m.km_restantes)} km`, 'mantencion');
      else if (m.km_restantes <= Math.max(800, m.intervalo_km * 0.1)) push(v, 'Mantención', 'media', `Mantención próxima: faltan ${fmtN(m.km_restantes)} km`, 'mantencion');
    }
    if (m.dias_restantes != null && !(m.km_restantes != null && m.km_restantes <= 0)) {
      if (m.dias_restantes < 0) push(v, 'Mantención', 'critica', `Mantención por tiempo vencida hace ${-m.dias_restantes} días (cada ${m.intervalo_meses} meses)`, 'mantencion');
      else if (m.dias_restantes <= 15 && !(m.km_restantes != null && m.km_restantes <= Math.max(800, m.intervalo_km * 0.1))) push(v, 'Mantención', 'media', `Mantención por tiempo en ${m.dias_restantes} días`, 'mantencion');
    }
    for (const d of documentos(v)) {
      if (d.dias == null) continue;
      if (d.dias < 0) push(v, 'Documentos', 'critica', `${d.nombre} vencid${d.genero} hace ${-d.dias} días`, 'documento', { campo: d.campo });
      else if (d.dias <= 30) push(v, 'Documentos', 'alta', `${d.nombre} vence en ${d.dias} días (${d.fecha.split('-').reverse().join('/')})`, 'documento', { campo: d.campo });
    }
    const faltanDocs = documentos(v).filter((d) => !d.fecha).map((d) => d.nombre);
    if (faltanDocs.length === DOCUMENTOS.length) push(v, 'Documentos', 'media', 'Sin fechas de vencimiento registradas', 'documento');
    if (s.dias_sin_lectura == null) push(v, 'Kilometraje', 'media', 'Nunca se ha registrado el kilometraje', 'km');
    else if (s.dias_sin_lectura > 45) push(v, 'Kilometraje', 'media', `Kilometraje sin actualizar hace ${s.dias_sin_lectura} días`, 'km');
    if (s.prom_mensual > 0 && s.gasto_mes > 2.5 * s.prom_mensual && s.gasto_mes - s.prom_mensual > 300000)
      push(v, 'Gasto inusual', 'alta', `Gastó ${(s.gasto_mes / s.prom_mensual).toFixed(1)} veces su promedio este mes`, 'gastos');
    if (v.rendimiento_ref && s.rend_90 && s.rend_90 < v.rendimiento_ref * 0.8)
      push(v, 'Consumo de combustible', 'alta', `Rinde ${s.rend_90.toFixed(1)} km/l; lo esperado es ${v.rendimiento_ref} km/l (${Math.round((1 - s.rend_90 / v.rendimiento_ref) * 100)}% peor)`, 'gastos');
    if (v.conductor_id) {
      const c = conductores.get(v.conductor_id);
      if (c && c.activo && c.venc_licencia) {
        const d = daysBetween(hoy, c.venc_licencia);
        if (d < 0) push(v, 'Licencia de conducir', 'critica', `Licencia de ${c.nombre} vencida hace ${-d} días`, 'licencia', { conductor_id: c.id, conductor: c.nombre });
        else if (d <= 30) push(v, 'Licencia de conducir', 'alta', `Licencia de ${c.nombre} vence en ${d} días`, 'licencia', { conductor_id: c.id, conductor: c.nombre });
      }
    } else if (v.estado === 'Activo') push(v, 'Datos incompletos', 'baja', 'Sin conductor asignado', 'ficha');
    if (!datosCompletos(v)) {
      const falta = [DESCONOCIDO(v.marca) && 'marca', DESCONOCIDO(v.modelo) && 'modelo', !v.anio && 'año', !(v.km_actual > 0) && 'kilometraje'].filter(Boolean);
      push(v, 'Datos incompletos', 'baja', `Falta: ${falta.join(', ')}`, 'ficha');
    }
  }
  // Licencias de conductores sin vehículo asignado
  for (const c of conductores.values()) {
    if (!c.activo || conVehiculo.has(c.id) || !c.venc_licencia) continue;
    const d = daysBetween(hoy, c.venc_licencia);
    if (d < 0) push(null, 'Licencia de conducir', 'alta', `Licencia de ${c.nombre} vencida hace ${-d} días (sin vehículo asignado)`, 'licencia', { conductor_id: c.id, conductor: c.nombre, sede: c.sede });
    else if (d <= 30) push(null, 'Licencia de conducir', 'media', `Licencia de ${c.nombre} vence en ${d} días`, 'licencia', { conductor_id: c.id, conductor: c.nombre, sede: c.sede });
  }
  // Incidentes abiertos
  const porId = new Map(vehiculos.map((v) => [v.id, v]));
  for (const i of db.prepare("SELECT * FROM incidentes WHERE estado = 'Abierto'").all()) {
    const v = porId.get(i.vehiculo_id); if (!v) continue;
    const d = daysBetween(i.fecha, hoy);
    push(v, 'Incidente', d > 30 ? 'alta' : 'media', `${i.tipo} abierto hace ${d} días${i.descripcion ? ': ' + i.descripcion : ''}`, 'incidente', { incidente_id: i.id });
  }
  const orden = { critica: 0, alta: 1, media: 2, baja: 3 };
  out.sort((a, b) => orden[a.nivel] - orden[b.nivel] || String(a.patente || a.conductor).localeCompare(String(b.patente || b.conductor)));
  return out;
}
function semaforoPorVehiculo(alertas) {
  const m = new Map();
  for (const a of alertas) {
    if (!a.vehiculo_id || a.nivel === 'baja') continue;
    const prev = m.get(a.vehiculo_id);
    const nuevo = a.nivel === 'critica' ? 'rojo' : 'amarillo';
    if (prev !== 'rojo') m.set(a.vehiculo_id, nuevo === 'rojo' ? 'rojo' : prev || 'amarillo');
  }
  return m;
}

// =====================================================================
// Vehículos
// =====================================================================
const CAMPOS_VEH = ['patente', 'marca', 'modelo', 'anio', 'tipo', 'combustible', 'color', 'sede', 'area', 'conductor_id', 'estado', 'km_actual',
  'vin', 'num_motor', 'propiedad', 'fecha_compra', 'valor_compra', 'tarjeta_combustible', 'rendimiento_ref',
  'intervalo_km', 'intervalo_meses', 'km_ult_servicio', 'fecha_ult_servicio', 'prox_servicio_km',
  'venc_permiso', 'venc_soap', 'venc_revision', 'venc_seguro', 'notas'];
const NUM_ENTEROS = ['anio', 'km_actual', 'prox_servicio_km', 'intervalo_km', 'intervalo_meses', 'km_ult_servicio', 'conductor_id', 'valor_compra'];
const NUM_DECIMAL = ['rendimiento_ref'];
const FECHAS_VEH = ['fecha_compra', 'fecha_ult_servicio', 'venc_permiso', 'venc_soap', 'venc_revision', 'venc_seguro'];
const ETIQUETA = { anio: 'año', km_actual: 'kilometraje', prox_servicio_km: 'próxima mantención', intervalo_km: 'intervalo de km', intervalo_meses: 'intervalo de meses', km_ult_servicio: 'km última mantención', valor_compra: 'valor de compra', rendimiento_ref: 'rendimiento esperado', fecha_compra: 'fecha de compra', fecha_ult_servicio: 'fecha última mantención', venc_permiso: 'permiso de circulación', venc_soap: 'SOAP', venc_revision: 'revisión técnica', venc_seguro: 'seguro' };

function limpiarVehiculo(b, parcial = false) {
  const v = {};
  for (const c of CAMPOS_VEH) {
    if (!(c in b)) continue;
    let x = b[c];
    if (typeof x === 'string') x = x.trim();
    const numeric = NUM_ENTEROS.includes(c) || NUM_DECIMAL.includes(c);
    if (!numeric && !FECHAS_VEH.includes(c)) x = texto(x, ETIQUETA[c] || c, c === 'notas' ? 2000 : 120);
    if (x === '' || x === undefined) x = null;
    if (x !== null && (NUM_ENTEROS.includes(c) || NUM_DECIMAL.includes(c))) {
      x = numero(x);
      if (!Number.isFinite(x) || x < 0) throw httpError(400, `Valor inválido en "${ETIQUETA[c] || c}"`);
      if ((NUM_ENTEROS.includes(c) && !Number.isSafeInteger(x)) || x > (c === 'valor_compra' ? 5_000_000_000 : 10_000_000)) throw httpError(400, 'Valor fuera de rango en ' + (ETIQUETA[c] || c));
      if (['intervalo_km','intervalo_meses','rendimiento_ref','conductor_id'].includes(c) && x === 0) throw httpError(400, 'El valor debe ser mayor a cero en ' + (ETIQUETA[c] || c));
    }
    if (x !== null && FECHAS_VEH.includes(c)) { x = normFecha(x); if (!x) throw httpError(400, `Fecha inválida en "${ETIQUETA[c]}" (use AAAA-MM-DD o DD/MM/AAAA)`); }
    v[c] = x;
  }
  if ('patente' in v) {
    if (!v.patente) throw httpError(400, 'La patente es obligatoria');
    v.patente = v.patente.toUpperCase().replace(/[\s.-]+/g, '');
    if (!/^[A-Z0-9]{4,10}$/.test(v.patente)) throw httpError(400, 'Patente inválida: use solo letras y números (4 a 10)');
  } else if (!parcial) throw httpError(400, 'La patente es obligatoria');
  if (v.anio != null && (v.anio < 1950 || v.anio > new Date().getFullYear() + 1)) throw httpError(400, 'El año está fuera de rango');
  if (v.tipo && !TIPOS.includes(v.tipo)) throw httpError(400, `Tipo inválido. Opciones: ${TIPOS.join(', ')}`);
  if (v.combustible && !COMBUSTIBLES.includes(v.combustible)) throw httpError(400, `Combustible inválido. Opciones: ${COMBUSTIBLES.join(', ')}`);
  if (v.propiedad && !PROPIEDAD.includes(v.propiedad)) throw httpError(400, `Propiedad inválida. Opciones: ${PROPIEDAD.join(', ')}`);
  if ('estado' in v) { if (!v.estado) v.estado = 'Activo'; if (!ESTADOS.includes(v.estado)) throw httpError(400, `Estado inválido. Opciones: ${ESTADOS.join(', ')}`); }
  if (v.conductor_id && !db.prepare('SELECT 1 FROM conductores WHERE id = ? AND activo = 1').get(v.conductor_id)) throw httpError(400, 'Conductor no encontrado');
  if (v.intervalo_meses && v.intervalo_meses > 60) throw httpError(400, 'El intervalo de meses debe ser 60 o menos');
  if (v.fecha_compra > today() || v.fecha_ult_servicio > today()) throw httpError(400, 'La compra y la última mantención no pueden tener fecha futura.');
  if ('km_actual' in v && v.km_actual === null) v.km_actual = 0;
  return v;
}
// Mantiene coherente: próxima mantención = km última mantención + intervalo
function normalizarServicio(id) {
  const v = db.prepare('SELECT * FROM vehiculos WHERE id = ?').get(id);
  const intervalo = v.intervalo_km || 10000;
  let { km_ult_servicio: ult, prox_servicio_km: prox } = v;
  if (ult != null) prox = ult + intervalo;
  else if (prox != null) ult = Math.max(0, prox - intervalo);
  db.prepare('UPDATE vehiculos SET km_ult_servicio = ?, prox_servicio_km = ?, intervalo_km = COALESCE(intervalo_km, ?), intervalo_meses = COALESCE(intervalo_meses, 6) WHERE id = ?').run(ult, prox, intervalo, id);
}

const SQL_VEH = `SELECT v.*, c.nombre conductor_nombre FROM vehiculos v LEFT JOIN conductores c ON c.id = v.conductor_id`;
function listarVehiculos(q, exportar = false) {
  const stats = computeStats();
  const base = db.prepare(SQL_VEH).all();
  const alertas = computeAlerts(base, stats);
  const sem = semaforoPorVehiculo(alertas);
  const nAlertas = new Map();
  for (const a of alertas) if (a.vehiculo_id && a.nivel !== 'baja') nAlertas.set(a.vehiculo_id, (nAlertas.get(a.vehiculo_id) || 0) + 1);
  const ORD_SEM = { rojo: 0, amarillo: 1, verde: 2 };
  let rows = base.map((v) => {
    const semaforo = v.estado === 'Inactivo' ? 'gris' : sem.get(v.id) || 'verde';
    return { ...v, ...stats.get(v.id), completo: datosCompletos(v), alertas: nAlertas.get(v.id) || 0, semaforo, semaforo_ord: ORD_SEM[semaforo] ?? 3 };
  });
  if (q.q) {
    const t = q.q.toLowerCase();
    rows = rows.filter((r) => [r.patente, r.marca, r.modelo, r.conductor_nombre, r.sede, r.area, r.color, r.vin].some((x) => x && String(x).toLowerCase().includes(t)));
  }
  for (const f of ['marca', 'tipo', 'estado', 'sede', 'combustible', 'area', 'semaforo']) {
    if (!q[f]) continue;
    if (f === 'marca' && q.marca === '__sin__') rows = rows.filter((r) => DESCONOCIDO(r.marca));
    else rows = rows.filter((r) => r[f] === q[f]);
  }
  if (q.incompletos === '1') rows = rows.filter((r) => !r.completo);
  if (q.con_alertas === '1') rows = rows.filter((r) => r.alertas > 0);
  if (q.sin_conductor === '1') rows = rows.filter((r) => !r.conductor_id);

  const ordenables = CAMPOS_VEH.concat(['gasto_mes', 'prom_mensual', 'gasto_12m', 'km_mes', 'costo_km', 'alertas', 'rendimiento', 'semaforo_ord', 'conductor_nombre', 'dias_sin_lectura']);
  const sort = ordenables.includes(q.sort) ? q.sort : 'patente';
  const dir = q.dir === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const x = a[sort], y = b[sort];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'es')) * dir || a.patente.localeCompare(b.patente);
  });
  const total = rows.length;
  const limit = exportar ? Math.max(1, rows.length) : pagina(q.limit, 25, 1000);
  const page = exportar ? 1 : pagina(q.page, 1, 100000);
  const resumen = { gasto_mes: sum(rows, 'gasto_mes'), prom_mensual: sum(rows, 'prom_mensual'), km_mes: sum(rows, 'km_mes') };
  return { total, page, limit, resumen, rows: rows.slice((page - 1) * limit, page * limit) };
}

function detalleVehiculo(id) {
  const v = db.prepare(SQL_VEH + ' WHERE v.id = ?').get(id);
  if (!v) throw httpError(404, 'Vehículo no encontrado');
  const stats = computeStats();
  const meses = monthKeys(12);
  const porMes = db.prepare(`SELECT substr(fecha,1,7) mes, categoria, SUM(monto) total FROM gastos WHERE vehiculo_id = ? AND fecha >= ? GROUP BY mes, categoria`).all(id, meses[0] + '-01');
  const alertas = computeAlerts([v], stats).filter((a) => a.vehiculo_id === v.id);
  return {
    vehiculo: { ...v, completo: datosCompletos(v) },
    stats: stats.get(v.id),
    alertas,
    semaforo: v.estado === 'Inactivo' ? 'gris' : semaforoPorVehiculo(alertas).get(v.id) || 'verde',
    mantencion: mantencion(v),
    documentos: documentos(v),
    conductor: v.conductor_id ? db.prepare('SELECT * FROM conductores WHERE id = ?').get(v.conductor_id) : null,
    serie: serieMensual(meses, porMes),
    gastos: db.prepare('SELECT * FROM gastos WHERE vehiculo_id = ? ORDER BY fecha DESC, id DESC').all(id),
    lecturas: db.prepare('SELECT * FROM lecturas_km WHERE vehiculo_id = ? ORDER BY fecha DESC, id DESC').all(id),
    incidentes: db.prepare('SELECT i.*, c.nombre conductor_nombre FROM incidentes i LEFT JOIN conductores c ON c.id = i.conductor_id WHERE i.vehiculo_id = ? ORDER BY i.fecha DESC, i.id DESC').all(id),
  };
}
function serieMensual(meses, rows) {
  return meses.map((m) => {
    const o = { mes: m, label: monthLabel(m), total: 0 };
    for (const c of CATEGORIAS) o[c] = 0;
    for (const r of rows) if (r.mes === m) { o[r.categoria] = (o[r.categoria] || 0) + r.total; o.total += r.total; }
    return o;
  });
}

function crearVehiculo(b) {
  const v = limpiarVehiculo(b);
  if (db.prepare('SELECT 1 FROM vehiculos WHERE patente = ?').get(v.patente)) throw httpError(409, `Ya existe un vehículo con patente ${v.patente}`);
  if (v.intervalo_km == null) v.intervalo_km = { Moto: 5000, 'Camión': 15000 }[v.tipo] || 10000;
  if (v.intervalo_meses == null) v.intervalo_meses = 6;
  const cols = Object.keys(v);
  const r = db.prepare(`INSERT INTO vehiculos (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => v[c]));
  const id = Number(r.lastInsertRowid);
  if (v.km_actual > 0) db.prepare('INSERT INTO lecturas_km (vehiculo_id, fecha, km) VALUES (?,?,?)').run(id, today(), v.km_actual);
  normalizarServicio(id);
  return { id };
}
function actualizarVehiculo(id, b) {
  const prev = db.prepare('SELECT * FROM vehiculos WHERE id = ?').get(id);
  if (!prev) throw httpError(404, 'Vehículo no encontrado');
  const v = limpiarVehiculo(b, true);
  if (v.patente && v.patente !== prev.patente && db.prepare('SELECT 1 FROM vehiculos WHERE patente = ?').get(v.patente)) throw httpError(409, `Ya existe un vehículo con patente ${v.patente}`);
  if ('km_actual' in v && v.km_actual < prev.km_actual)
    throw httpError(400, `El kilometraje no puede bajar (último: ${fmtN(prev.km_actual)} km). Si fue un error de digitación, elimine la lectura incorrecta en la pestaña "Kilometraje".`);
  // Si cambian el km de la última mantención, la próxima se recalcula
  if (v.km_ult_servicio != null) v.prox_servicio_km = null;
  else if (v.prox_servicio_km != null) v.km_ult_servicio = null;
  if ('conductor_id' in v) v.conductor = null;
  const cols = Object.keys(v);
  if (cols.length) db.prepare(`UPDATE vehiculos SET ${cols.map((c) => c + ' = ?').join(',')} WHERE id = ?`).run(...cols.map((c) => v[c]), id);
  if ('km_actual' in v && v.km_actual > prev.km_actual) db.prepare('INSERT INTO lecturas_km (vehiculo_id, fecha, km) VALUES (?,?,?)').run(id, today(), v.km_actual);
  normalizarServicio(id);
  return { ok: true };
}
function registrarKm(id, b) {
  const v = db.prepare('SELECT * FROM vehiculos WHERE id = ?').get(id);
  if (!v) throw httpError(404, 'Vehículo no encontrado');
  const km = numero(b.km);
  if (!Number.isSafeInteger(km) || km <= 0 || km > 10_000_000) throw httpError(400, 'Ingrese un kilometraje válido (solo números)');
  const fecha = b.fecha ? normFecha(b.fecha) : today();
  if (!fecha) throw httpError(400, 'Fecha inválida');
  if (fecha > today()) throw httpError(400, 'La fecha no puede ser futura');
  const antes = db.prepare('SELECT km, fecha FROM lecturas_km WHERE vehiculo_id = ? AND fecha <= ? ORDER BY fecha DESC, km DESC LIMIT 1').get(id, fecha);
  if (antes && km < antes.km) throw httpError(400, `${v.patente}: el kilometraje no puede ser menor que la lectura anterior (${fmtN(antes.km)} km el ${antes.fecha.split('-').reverse().join('/')})`);
  const despues = db.prepare('SELECT km, fecha FROM lecturas_km WHERE vehiculo_id = ? AND fecha > ? ORDER BY fecha ASC, km ASC LIMIT 1').get(id, fecha);
  if (despues && km > despues.km) throw httpError(400, `${v.patente}: hay una lectura posterior menor (${fmtN(despues.km)} km el ${despues.fecha.split('-').reverse().join('/')})`);
  if (antes && km - antes.km > 3000 * Math.max(1, daysBetween(antes.fecha, fecha)) && b.confirmar !== true)
    throw httpError(422, `${v.patente}: el salto de ${fmtN(km - antes.km)} km parece muy grande. Revise el número.`);
  db.prepare('INSERT INTO lecturas_km (vehiculo_id, fecha, km) VALUES (?,?,?)').run(id, fecha, km);
  if (km > v.km_actual) db.prepare('UPDATE vehiculos SET km_actual = ? WHERE id = ?').run(km, id);
  return { ok: true };
}
function registrarKmLote(items) {
  if (!Array.isArray(items) || !items.length || items.length > 500) throw httpError(400, 'No hay lecturas para guardar');
  const res = { guardados: 0, errores: [] };
  db.exec('BEGIN');
  try {
    for (const it of items) {
      try { registrarKm(Number(it.vehiculo_id), it); res.guardados++; } catch (e) { res.errores.push({ vehiculo_id: it.vehiculo_id, error: e.message }); }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return res;
}

// =====================================================================
// Gastos
// =====================================================================
function listarGastos(q, exportar = false) {
  const where = [], args = [];
  if (q.desde) { where.push('g.fecha >= ?'); args.push(q.desde); }
  if (q.hasta) { where.push('g.fecha <= ?'); args.push(q.hasta); }
  if (q.categoria) { where.push('g.categoria = ?'); args.push(q.categoria); }
  if (q.vehiculo_id) { where.push('g.vehiculo_id = ?'); args.push(Number(q.vehiculo_id)); }
  if (q.sede) { where.push('v.sede = ?'); args.push(q.sede); }
  if (q.q) { where.push('(v.patente LIKE ? OR g.proveedor LIKE ? OR g.descripcion LIKE ? OR v.marca LIKE ? OR g.comprobante LIKE ?)'); const t = `%${q.q}%`; args.push(t, t, t, t, t); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const from = 'FROM gastos g JOIN vehiculos v ON v.id = g.vehiculo_id';
  const tot = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(g.monto),0) total, COALESCE(SUM(g.litros),0) litros ${from} ${w}`).get(...args);
  const porCat = db.prepare(`SELECT g.categoria, SUM(g.monto) total, COUNT(*) n ${from} ${w} GROUP BY g.categoria ORDER BY total DESC`).all(...args);
  const limit = exportar ? -1 : pagina(q.limit, 50, 500);
  const page = exportar ? 1 : pagina(q.page, 1, 100000);
  const rows = db.prepare(`SELECT g.*, v.patente, v.marca, v.modelo, v.sede ${from} ${w} ORDER BY g.fecha DESC, g.id DESC LIMIT ? OFFSET ?`).all(...args, limit, (page - 1) * limit);
  return { total: tot.n, suma: tot.total, litros: tot.litros, por_categoria: porCat, page, limit, rows };
}
function crearGasto(b) {
  const vehiculo_id = Number(b.vehiculo_id);
  const v = db.prepare('SELECT * FROM vehiculos WHERE id = ?').get(vehiculo_id);
  if (!v) throw httpError(400, 'Seleccione un vehículo de la lista');
  if (!CATEGORIAS.includes(b.categoria)) throw httpError(400, 'Seleccione una categoría');
  const monto = numero(b.monto ?? '');
  if (!Number.isSafeInteger(monto) || monto <= 0) throw httpError(400, 'Ingrese un monto válido mayor a 0');
  if (monto > 500_000_000) throw httpError(400, 'El monto parece demasiado alto; revise los ceros');
  const fecha = b.fecha ? normFecha(b.fecha) : today();
  if (!fecha) throw httpError(400, 'Fecha inválida');
  if (fecha > today()) throw httpError(400, 'La fecha no puede ser futura');
  const litros = b.litros == null || b.litros === '' ? null : numero(b.litros);
  if (litros != null && b.categoria !== 'Combustible') throw httpError(400, 'Ingrese litros solo para gastos de combustible.');
  if (litros != null && (!Number.isFinite(litros) || litros <= 0 || litros > 2000)) throw httpError(400, 'Litros inválidos');
  const km = b.km === '' || b.km == null ? null : numero(b.km);
  if (km != null && (!Number.isSafeInteger(km) || km < 0 || km > 10_000_000)) throw httpError(400, 'Kilometraje inválido');
  const preventivo = b.categoria === 'Mantenimiento' && (b.preventivo === true || b.preventivo === 'on' || b.preventivo === '1') ? 1 : 0;
  const reinicioMantencion = !!(preventivo && (!v.fecha_ult_servicio || fecha >= v.fecha_ult_servicio));
  db.exec('BEGIN');
  try {
    if (km && km > v.km_actual) registrarKm(vehiculo_id, { km, fecha, confirmar: b.confirmar });
    const r = db.prepare('INSERT INTO gastos (vehiculo_id, fecha, categoria, monto, litros, km, proveedor, descripcion, preventivo, comprobante) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(vehiculo_id, fecha, b.categoria, monto, litros, km, texto(b.proveedor, 'proveedor'), texto(b.descripcion, 'descripción', 2000), preventivo, texto(b.comprobante, 'comprobante', 80));
    if (reinicioMantencion) {
      const kmServ = km || db.prepare('SELECT km_actual FROM vehiculos WHERE id = ?').get(vehiculo_id).km_actual;
      db.prepare('UPDATE vehiculos SET km_ult_servicio = ?, fecha_ult_servicio = ? WHERE id = ?').run(kmServ || null, fecha, vehiculo_id);
      normalizarServicio(vehiculo_id);
    }
    db.exec('COMMIT');
    return { id: Number(r.lastInsertRowid), preventivo, reinicio_mantencion: reinicioMantencion };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// =====================================================================
// Conductores
// =====================================================================
const CAMPOS_COND = ['nombre', 'rut', 'telefono', 'email', 'licencia_clase', 'venc_licencia', 'sede', 'activo', 'notas'];
function guardarConductor(b, id) {
  const conductor = limpiarConductor(b, id !== undefined, id);
  const cols = Object.keys(conductor);
  const vehicle = b.vehiculo_asignar ? Number(b.vehiculo_asignar) : null;
  if (vehicle !== null && (!Number.isSafeInteger(vehicle) || !db.prepare("SELECT 1 FROM vehiculos WHERE id=? AND estado <> 'Inactivo'").get(vehicle))) {
    throw httpError(400, 'Seleccione un vehículo activo de la lista.');
  }
  db.exec('BEGIN');
  try {
    if (id !== undefined) {
      const current = db.prepare('SELECT activo FROM conductores WHERE id=?').get(id);
      if (!current) throw httpError(404, 'Conductor no encontrado');
      if (vehicle && !(conductor.activo ?? current.activo)) throw httpError(400, 'Active al conductor antes de asignarle un vehículo.');
      if (cols.length) db.prepare('UPDATE conductores SET ' + cols.map((c) => c + '=?').join(',') + ' WHERE id=?').run(...cols.map((c) => conductor[c]), id);
    } else {
      if (vehicle && conductor.activo === 0) throw httpError(400, 'Active al conductor antes de asignarle un vehículo.');
      id = Number(db.prepare('INSERT INTO conductores (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')')
        .run(...cols.map((c) => conductor[c])).lastInsertRowid);
    }
    if (conductor.activo === 0) db.prepare('UPDATE vehiculos SET conductor_id=NULL, conductor=NULL WHERE conductor_id=?').run(id);
    if (vehicle) db.prepare('UPDATE vehiculos SET conductor_id=?, conductor=NULL WHERE id=?').run(id, vehicle);
    db.exec('COMMIT');
    return { id };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function limpiarConductor(b, parcial = false, id = -1) {
  const c = {};
  for (const k of CAMPOS_COND) {
    if (!(k in b)) continue;
    let x = typeof b[k] === 'string' ? b[k].trim() : b[k];
    if (x === '' || x === undefined) x = null;
    if (k === 'venc_licencia' && x) { x = normFecha(x); if (!x) throw httpError(400, 'Fecha de vencimiento de licencia inválida'); }
    if (k === 'activo') x = x === false || x === 0 || x === '0' ? 0 : 1;
    if (k === 'licencia_clase' && x && !LICENCIAS.includes(x)) throw httpError(400, `Clase de licencia inválida. Opciones: ${LICENCIAS.join(', ')}`);
    if (!['activo', 'venc_licencia'].includes(k)) x = texto(x, k, k === 'notas' ? 2000 : k === 'email' ? 254 : 120);
    if (k === 'email' && x && !validEmail(x)) throw httpError(400, 'Correo inválido');
    if (k === 'rut' && x) {
      x = rut(x);
      if (!x) throw httpError(400, 'RUT inválido. Revise el número y el dígito verificador.');
    }
    if (k === 'telefono' && x && (!/^\+?[0-9 ()-]+$/.test(x) || !/^\d{8,15}$/.test(x.replace(/\D/g, '')))) {
      throw httpError(400, 'Ingrese un teléfono de 8 a 15 dígitos, con código de país si corresponde.');
    }
    c[k] = x;
  }
  if (!parcial || 'nombre' in c) if (!c.nombre) throw httpError(400, 'El nombre es obligatorio');
  if (c.rut && db.prepare("SELECT 1 FROM conductores WHERE replace(replace(upper(rut), '.', ''), '-', '') = ? AND id <> ?").get(c.rut.replace(/[.-]/g, ''), id)) {
    throw httpError(409, 'Ese RUT ya está asignado a otro conductor.');
  }
  return c;
}
function listarConductores(q = {}) {
  const hoy = today();
  let rows = db.prepare(`SELECT c.*,
      (SELECT GROUP_CONCAT(patente, ', ') FROM vehiculos v WHERE v.conductor_id = c.id) vehiculos,
      (SELECT MIN(id) FROM vehiculos v WHERE v.conductor_id = c.id) vehiculo_id,
      (SELECT COUNT(*) FROM incidentes i WHERE i.conductor_id = c.id AND i.fecha >= ?) incidentes_12m,
      (SELECT COUNT(*) FROM incidentes i WHERE i.conductor_id = c.id AND i.estado = 'Abierto') incidentes_abiertos
    FROM conductores c ORDER BY c.activo DESC, c.nombre`).all(addDays(hoy, -365));
  rows = rows.map((c) => ({ ...c, dias_licencia: c.venc_licencia ? daysBetween(hoy, c.venc_licencia) : null }));
  if (q.q) { const t = q.q.toLowerCase(); rows = rows.filter((c) => [c.nombre, c.rut, c.vehiculos, c.sede, c.telefono].some((x) => x && String(x).toLowerCase().includes(t))); }
  if (q.sede) rows = rows.filter((c) => c.sede === q.sede);
  if (q.licencia === 'vencida') rows = rows.filter((c) => c.dias_licencia != null && c.dias_licencia < 0);
  if (q.licencia === 'por_vencer') rows = rows.filter((c) => c.dias_licencia != null && c.dias_licencia >= 0 && c.dias_licencia <= 30);
  if (q.sin_vehiculo === '1') rows = rows.filter((c) => !c.vehiculos && c.activo);
  return rows;
}

// =====================================================================
// Incidentes
// =====================================================================
function limpiarIncidente(b, parcial = false) {
  const i = {};
  if ('vehiculo_id' in b || !parcial) {
    i.vehiculo_id = Number(b.vehiculo_id);
    if (!db.prepare('SELECT 1 FROM vehiculos WHERE id = ?').get(i.vehiculo_id)) throw httpError(400, 'Seleccione un vehículo de la lista');
  }
  if ('conductor_id' in b) i.conductor_id = b.conductor_id ? Number(b.conductor_id) : null;
  if (i.conductor_id != null && !db.prepare('SELECT 1 FROM conductores WHERE id = ?').get(i.conductor_id)) throw httpError(400, 'Seleccione un conductor válido.');
  if ('fecha' in b || !parcial) { i.fecha = b.fecha ? normFecha(b.fecha) : today(); if (!i.fecha) throw httpError(400, 'Fecha inválida'); if (i.fecha > today()) throw httpError(400, 'La fecha no puede ser futura'); }
  if ('tipo' in b || !parcial) { if (!TIPOS_INCIDENTE.includes(b.tipo)) throw httpError(400, 'Seleccione el tipo de incidente'); i.tipo = b.tipo; }
  if ('descripcion' in b) i.descripcion = texto(b.descripcion, 'descripción', 2000);
  if ('costo' in b) { i.costo = b.costo === '' || b.costo == null ? null : numero(b.costo); if (i.costo != null && (!Number.isSafeInteger(i.costo) || i.costo < 0 || i.costo > 500_000_000)) throw httpError(400, 'Costo inválido'); }
  if ('estado' in b) {
    if (!['Abierto', 'Cerrado'].includes(b.estado)) throw httpError(400, 'Estado inválido');
    i.estado = b.estado; i.fecha_cierre = b.estado === 'Cerrado' ? (b.fecha_cierre ? normFecha(b.fecha_cierre) : today()) : null;
    if (b.estado === 'Cerrado' && (!i.fecha_cierre || i.fecha_cierre > today())) throw httpError(400, 'Fecha de cierre inválida.');
  }
  return i;
}
function listarIncidentes(q) {
  const where = [], args = [];
  if (q.estado) { where.push('i.estado = ?'); args.push(q.estado); }
  if (q.tipo) { where.push('i.tipo = ?'); args.push(q.tipo); }
  if (q.vehiculo_id) { where.push('i.vehiculo_id = ?'); args.push(Number(q.vehiculo_id)); }
  if (q.conductor_id) { where.push('i.conductor_id = ?'); args.push(Number(q.conductor_id)); }
  if (q.q) { where.push('(v.patente LIKE ? OR c.nombre LIKE ? OR i.descripcion LIKE ?)'); const t = `%${q.q}%`; args.push(t, t, t); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = db.prepare(`SELECT i.*, v.patente, v.marca, v.modelo, v.sede, c.nombre conductor_nombre FROM incidentes i
    JOIN vehiculos v ON v.id = i.vehiculo_id LEFT JOIN conductores c ON c.id = i.conductor_id ${w} ORDER BY (i.estado = 'Abierto') DESC, i.fecha DESC, i.id DESC`).all(...args);
  const hoy = today();
  return rows.map((r) => ({ ...r, dias: daysBetween(r.fecha, r.fecha_cierre || hoy) }));
}

// =====================================================================
// Panel
// =====================================================================
function panel() {
  const stats = computeStats();
  const vehiculos = db.prepare(SQL_VEH).all();
  const rows = vehiculos.map((v) => ({ ...v, ...stats.get(v.id) }));
  const alertas = computeAlerts(vehiculos, stats);
  const sem = semaforoPorVehiculo(alertas);
  const semaforo = { rojo: 0, amarillo: 0, verde: 0, gris: 0 };
  for (const v of vehiculos) semaforo[v.estado === 'Inactivo' ? 'gris' : sem.get(v.id) || 'verde']++;
  const meses = monthKeys(12);
  const serie = serieMensual(meses, db.prepare(`SELECT substr(fecha,1,7) mes, categoria, SUM(monto) total FROM gastos WHERE fecha >= ? GROUP BY mes, categoria`).all(meses[0] + '-01'));
  const gasto12 = serie.reduce((a, m) => a + m.total, 0);
  const km12 = sum(rows, 'km_12m');
  const porCategoria = CATEGORIAS.map((c) => ({ categoria: c, total: serie.reduce((a, m) => a + m[c], 0) })).sort((a, b) => b.total - a.total);
  const agrupar = (fn) => {
    const m = new Map();
    for (const r of rows) {
      const k = DESCONOCIDO(fn(r)) ? 'Sin datos' : fn(r);
      const o = m.get(k) || { nombre: k, cantidad: 0, prom_mensual: 0, gasto_mes: 0 };
      o.cantidad++; o.prom_mensual += r.prom_mensual || 0; o.gasto_mes += r.gasto_mes || 0;
      m.set(k, o);
    }
    return [...m.values()].map((o) => ({ ...o, prom_por_vehiculo: o.prom_mensual / o.cantidad })).sort((a, b) => b.cantidad - a.cantidad);
  };
  const contar = (fn) => alertas.filter(fn).length;
  const conRend = rows.filter((r) => r.rend_90 && r.rendimiento_ref);
  const hoy = new Date();
  return {
    hoy: today(),
    dia_mes: hoy.getDate(), dias_mes: new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate(),
    kpis: {
      vehiculos: rows.length,
      estados: Object.fromEntries(ESTADOS.map((e) => [e, rows.filter((r) => r.estado === e).length])),
      gasto_mes: serie[11].total, gasto_mes_ant: serie[10].total,
      prom_mensual: gasto12 / 12, gasto_12m: gasto12,
      prom_por_vehiculo: rows.length ? gasto12 / 12 / rows.length : 0,
      km_mes: sum(rows, 'km_mes'),
      costo_km: km12 ? gasto12 / km12 : null,
      completos: rows.filter(datosCompletos).length,
      alertas: { critica: contar((a) => a.nivel === 'critica'), alta: contar((a) => a.nivel === 'alta'), media: contar((a) => a.nivel === 'media'), baja: contar((a) => a.nivel === 'baja') },
      mantencion_vencida: contar((a) => a.tipo === 'Mantención' && a.nivel === 'critica'),
      docs_vencidos: contar((a) => a.tipo === 'Documentos' && a.nivel === 'critica'),
      docs_por_vencer: contar((a) => a.tipo === 'Documentos' && a.nivel === 'alta'),
      licencias: contar((a) => a.tipo === 'Licencia de conducir'),
      licencias_vencidas: contar((a) => a.tipo === 'Licencia de conducir' && a.mensaje.includes('vencida')),
      km_desactualizado: contar((a) => a.tipo === 'Kilometraje'),
      consumo_anomalo: contar((a) => a.tipo === 'Consumo de combustible'),
      incidentes_abiertos: db.prepare("SELECT COUNT(*) n FROM incidentes WHERE estado = 'Abierto'").get().n,
      sin_conductor: rows.filter((r) => !r.conductor_id && r.estado === 'Activo').length,
      cumplimiento_rend: conRend.length ? conRend.reduce((a, r) => a + r.rend_90 / r.rendimiento_ref, 0) / conRend.length : null,
    },
    semaforo,
    serie, porCategoria,
    porMarca: agrupar((r) => r.marca), porSede: agrupar((r) => r.sede), porTipo: agrupar((r) => r.tipo),
    top: rows.filter((r) => r.gasto_mes > 0).sort((a, b) => b.gasto_mes - a.gasto_mes).slice(0, 8)
      .map((r) => ({ id: r.id, patente: r.patente, marca: r.marca, modelo: r.modelo, sede: r.sede, gasto_mes: r.gasto_mes, prom_mensual: r.prom_mensual })),
    alertasTop: alertas.filter((a) => a.nivel === 'critica').slice(0, 6),
  };
}

// =====================================================================
// CSV
// =====================================================================
function toCSV(rows, cols) {
  const esc = (x) => {
    if (x == null) return '';
    let s = String(x);
    if (typeof x === 'string' && /^[\s\uFEFF]*[=+\-@]|^[\t\r]/.test(s)) s = "'" + s; // evita fórmulas al abrir en Excel
    return /[;,"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.map((c) => c[1]).join(';'), ...rows.map((r) => cols.map((c) => esc(typeof c[0] === 'function' ? c[0](r) : r[c[0]])).join(';'))].join('\r\n');
}
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0];
  const sep = firstLine.includes('\t') ? '\t' : (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (q) throw httpError(400, 'El CSV contiene una celda con comillas sin cerrar.');
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const ALIAS = {
  patente: ['patente', 'placa', 'matricula', 'dominio', 'ppu'], marca: ['marca'], modelo: ['modelo'], anio: ['anio', 'ano', 'year'],
  tipo: ['tipo', 'tipovehiculo'], combustible: ['combustible'], color: ['color'], sede: ['sede', 'sucursal', 'zona'], area: ['area', 'centrodecosto', 'centrocosto', 'departamento'],
  conductor: ['conductor', 'chofer', 'responsable', 'asignado'], estado: ['estado'], km_actual: ['km', 'kmactual', 'kilometraje', 'odometro'],
  vin: ['vin', 'chasis', 'numerochasis', 'nchasis'], num_motor: ['motor', 'numeromotor', 'nummotor', 'nmotor'], propiedad: ['propiedad', 'tenencia'],
  fecha_compra: ['fechacompra', 'fechaadquisicion'], valor_compra: ['valorcompra', 'valor', 'precio'], tarjeta_combustible: ['tarjetacombustible', 'tarjeta'],
  rendimiento_ref: ['rendimiento', 'rendimientoref', 'rendimientoesperado', 'kml'],
  intervalo_km: ['intervalokm', 'mantencioncadakm'], intervalo_meses: ['intervalomeses', 'mantencioncadameses'],
  km_ult_servicio: ['kmultservicio', 'kmultimamantencion', 'kmultimoservicio'], fecha_ult_servicio: ['fechaultservicio', 'fechaultimamantencion', 'fechaultimoservicio'],
  prox_servicio_km: ['proxservicio', 'proxserviciokm', 'proximoservicio', 'proximamantencion'],
  venc_seguro: ['vencseguro', 'vencimientoseguro', 'seguro'], venc_revision: ['vencrevision', 'revisiontecnica', 'vencimientorevision', 'revision'],
  venc_permiso: ['vencpermiso', 'permisocirculacion', 'permiso'], venc_soap: ['vencsoap', 'soap'],
  notas: ['notas', 'observaciones', 'comentarios'],
};
function conductorPorNombre(nombre) {
  nombre = texto(nombre, 'conductor'); if (!nombre) return null;
  const c = db.prepare('SELECT id FROM conductores WHERE nombre = ? COLLATE NOCASE').get(nombre);
  return c ? c.id : Number(db.prepare('INSERT INTO conductores (nombre) VALUES (?)').run(nombre).lastInsertRowid);
}
function importarVehiculos(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw httpError(400, 'El archivo no tiene filas de datos');
  if (rows.length > 2001) throw httpError(400, 'Importe hasta 2.000 vehículos por archivo.');
  const header = rows[0].map(norm);
  const map = {};
  for (const [campo, alias] of Object.entries(ALIAS)) { const i = header.findIndex((h) => alias.includes(h)); if (i >= 0) map[campo] = i; }
  if (map.patente === undefined) throw httpError(400, 'No se encontró la columna "patente" (o placa / matrícula)');
  const res = { creados: 0, actualizados: 0, errores: [], columnas: Object.keys(map) };
  db.exec('BEGIN');
  try {
    rows.slice(1).forEach((r, idx) => {
      const b = {}; for (const [c, i] of Object.entries(map)) if (r[i] !== undefined && r[i].trim() !== '') b[c] = r[i];
      db.exec('SAVEPOINT fila_csv');
      try {
        if (!b.patente) throw httpError(400, 'Patente vacía');
        if (b.conductor) { b.conductor_id = conductorPorNombre(b.conductor); delete b.conductor; }
        for (const k of ['tipo', 'combustible', 'estado', 'propiedad']) if (b[k]) { // tolera mayúsculas/minúsculas y tildes
          const lista = { tipo: TIPOS, combustible: COMBUSTIBLES, estado: ESTADOS, propiedad: PROPIEDAD }[k];
          b[k] = lista.find((x) => norm(x) === norm(b[k])) || b[k];
        }
        const pat = b.patente.toUpperCase().replace(/[\s.-]+/g, '');
        const ex = db.prepare('SELECT id FROM vehiculos WHERE patente = ?').get(pat);
        if (ex) { actualizarVehiculo(ex.id, b); res.actualizados++; } else { crearVehiculo(b); res.creados++; }
      } catch (e) {
        db.exec('ROLLBACK TO fila_csv');
        if (!e.status) throw e;
        res.errores.push(`Fila ${idx + 2}: ${e.message}`);
      } finally { db.exec('RELEASE fila_csv'); }
    });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return res;
}

// =====================================================================
// Usuarios
// =====================================================================

const COLS_USR = "id, usuario, nombre, rol, activo, email, email_verificado, registro_pendiente, alta_manual, password_hash <> '' AS contrasena_definida, creado_en, ultimo_acceso";
async function enviarActivacion(account) {
  try {
    await accounts.sendLink(db, account, 'activar');
    return true;
  } catch {
    return false;
  }
}
async function crearUsuario(b, user) {
  const usuario = texto(b.usuario, 'usuario', 30)?.toLowerCase() || '';
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) throw httpError(400, 'Usuario: use de 3 a 30 letras sin tilde, números, puntos o guiones.');
  const nombre = texto(b.nombre, 'nombre', 120);
  if (!nombre) throw httpError(400, 'El nombre es obligatorio.');
  if (b.rol === 'admin') throw httpError(403, 'Las cuentas de administrador se crean únicamente desde la consola del servidor.');
  if (!Object.hasOwn(auth.ROLES, b.rol)) throw httpError(400, 'Rol inválido.');
  const email = mail.configured || b.email ? accounts.emailFor(db, b.email) : null;
  if (db.prepare('SELECT 1 FROM usuarios WHERE usuario = ?').get(usuario)) throw httpError(409, 'Ese usuario ya existe.');
  if (!mail.configured) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = db.prepare("INSERT INTO usuarios (usuario,nombre,rol,password_hash,email,registro_pendiente,alta_manual) VALUES (?,?,?,'',?,1,1)")
        .run(usuario, nombre, b.rol, email);
      const id = Number(r.lastInsertRowid);
      const enlace = accounts.manualLink(db, id);
      auth.log(db, user, 'Generó un enlace de alta', usuario);
      db.exec('COMMIT');
      return { id, enlace };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const passwordHash = auth.hashPassword(crypto.randomBytes(32).toString('hex'));
  const r = db.prepare('INSERT INTO usuarios (usuario,nombre,rol,password_hash,email,registro_pendiente) VALUES (?,?,?,?,?,1)')
    .run(usuario, nombre, b.rol, passwordHash, email);
  const id = Number(r.lastInsertRowid);
  auth.log(db, user, 'Creó usuario', usuario);
  return { id, correo_enviado: await enviarActivacion({ id, usuario, email, activo: 1 }) };
}
function adminsActivos(id) {
  return db.prepare("SELECT COUNT(*) n FROM usuarios WHERE rol = 'admin' AND activo = 1 AND (email_verificado = 1 OR alta_manual = 1) AND password_hash <> '' AND registro_pendiente = 0 AND id <> ?").get(id).n;
}
async function actualizarUsuario(id, b, actor) {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (!u) throw httpError(404, 'Usuario no encontrado.');
  if (u.registro_pendiente) throw httpError(409, 'Apruebe la solicitud antes de editar la cuenta.');
  const nombre = b.nombre === undefined ? u.nombre : texto(b.nombre, 'nombre', 120);
  if (!nombre) throw httpError(400, 'El nombre es obligatorio.');
  const rol = b.rol ?? u.rol;
  if (rol !== u.rol && (rol === 'admin' || u.rol === 'admin')) throw httpError(403, 'El rol Administrador se gestiona únicamente desde la consola del servidor.');
  if (!Object.hasOwn(auth.ROLES, rol)) throw httpError(400, 'Rol inválido.');
  if (b.activo !== undefined && ![0, 1, '0', '1', false, true].includes(b.activo)) throw httpError(400, 'Estado inválido.');
  const activo = b.activo === undefined ? u.activo : Number(b.activo);
  const email = b.email === undefined ? u.email : (!mail.configured || u.alta_manual) && b.email === '' ? null : accounts.emailFor(db, b.email, id);
  const cambiaCorreo = email !== u.email;
  if (id === actor.id && cambiaCorreo) throw httpError(400, 'Otro administrador debe actualizar su correo de acceso.');
  if (!mail.configured && cambiaCorreo && u.email_verificado && !u.alta_manual) {
    throw httpError(400, 'El correo de acceso de esta cuenta se puede cambiar cuando el servicio de correo esté habilitado.');
  }
  if (u.rol === 'admin' && u.activo && u.password_hash && (u.email_verificado || u.alta_manual) &&
      (!activo || (!u.alta_manual && cambiaCorreo)) && !adminsActivos(id)) {
    throw httpError(400, 'Debe quedar al menos un administrador con acceso activo.');
  }
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE usuarios SET nombre=?,rol=?,activo=?,email=?,email_verificado=? WHERE id=?')
      .run(nombre, rol, activo, email, cambiaCorreo ? 0 : u.email_verificado, id);
    if (!activo || cambiaCorreo || rol !== u.rol) db.prepare('DELETE FROM sesiones WHERE usuario_id=?').run(id);
    if (!activo || cambiaCorreo) db.prepare('DELETE FROM enlaces_cuenta WHERE usuario_id=?').run(id);
    auth.log(db, actor, 'Modificó usuario', u.usuario);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true, ...(mail.configured && cambiaCorreo && activo && !u.alta_manual ? { correo_enviado: await enviarActivacion({ ...u, email, activo }) } : {}) };
}
async function reenviarInvitacion(id, actor) {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (!mail.configured || !u?.activo || !u.email || u.email_verificado || u.alta_manual || u.rol === 'admin') throw httpError(400, 'Solo se pueden reenviar invitaciones por correo de cuentas pendientes de activación.');
  if (!accounts.limit(db, 'invitacion', id, 5, 30)) throw httpError(429, 'Espere antes de volver a intentarlo.');
  await accounts.sendLink(db, u, 'activar');
  auth.log(db, actor, 'Reenvió una invitación', u.usuario);
  return { ok: true };
}
function generarEnlaceUsuario(id, actor) {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (!u?.activo || u.rol === 'admin' || (mail.configured && !u.alta_manual) ||
      (!u.alta_manual && u.registro_pendiente && !u.email_verificado)) {
    throw httpError(400, 'El enlace manual está disponible para cuentas habilitadas. El acceso de administradores se restablece por consola.');
  }
  if (!accounts.limit(db, 'enlace-manual', id, 5, 30)) throw httpError(429, 'Espere antes de volver a generar un enlace para esta cuenta.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const enlace = accounts.manualLink(db, id);
    auth.log(db, actor, 'Generó un enlace de contraseña', u.usuario);
    db.exec('COMMIT');
    return { enlace };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
async function aprobarRegistro(id, rol, actor) {
  if (!['editor', 'lector'].includes(rol)) throw httpError(400, 'Seleccione Vendedor o Cliente.');
  db.exec('BEGIN IMMEDIATE');
  let account;
  try {
    account = db.prepare("UPDATE usuarios SET registro_pendiente = 0, rol = ? WHERE id = ? AND activo = 1 AND rol <> 'admin' AND registro_pendiente = 1 AND (email_verificado = 1 OR alta_manual = 1) AND password_hash <> '' RETURNING usuario").get(rol, id);
    if (!account) throw httpError(409, 'La cuenta está pendiente de completar o ya se procesó. La persona debe elegir su contraseña antes de la aprobación.');
    auth.log(db, actor, 'Aprobó solicitud de acceso', account.usuario + ' (' + auth.ROLES[rol] + ')');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ok: true };
}

function eliminarUsuario(id, user) {
  if (id === user.id) throw httpError(400, 'No puede eliminar su propio usuario');
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (!u) throw httpError(404, 'Usuario no encontrado');
  if (u.rol === 'admin' && u.activo && u.password_hash && (u.email_verificado || u.alta_manual) && adminsActivos(id) === 0) throw httpError(400, 'Debe quedar al menos un administrador activo');
  if (db.prepare('SELECT 1 FROM publicaciones WHERE vendedor_id=? UNION ALL SELECT 1 FROM pedidos_mercado WHERE comprador_id=? LIMIT 1').get(id,id)) {
    throw httpError(409,'La cuenta tiene publicaciones o pedidos. Desactívela para conservar su historial.');
  }
  db.prepare('DELETE FROM usuarios WHERE id = ?').run(id);
  auth.log(db, user, 'Eliminó usuario', u.usuario);
  return { ok: true };
}
// =====================================================================
// HTTP
// =====================================================================
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.json': 'application/json' };
function readBody(req, max = 5_000_000) {
  const size = Number(req.headers['content-length']);
  if (size > max) {
    req.resume();
    throw httpError(413, 'El contenido supera el tamaño permitido.');
  }
  return new Promise((resolve, reject) => {
    let data = '', bytes = 0; req.setEncoding('utf8');
    req.on('data', (c) => { bytes += Buffer.byteLength(c); if (bytes <= max) data += c; else reject(httpError(413, 'El contenido supera el tamaño permitido.')); });
    req.on('end', () => resolve(data)); req.on('error', reject);
  });
}
async function json(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415, 'Use el formato JSON.');
  const t = await readBody(req, 32_768);
  try {
    const value = t ? JSON.parse(t) : {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw httpError(400, 'JSON inválido'); }
}

async function marketUpload(req) {
  if (req.headers['content-type'] !== 'image/jpeg') throw httpError(415,'Seleccione una foto JPEG.');
  const max = 1_000_000;
  const declared = Number(req.headers['content-length']);
  if (declared > max) throw httpError(413,'La foto puede pesar hasta 1 MB.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= max) chunks.push(chunk);
  }
  if (size > max) throw httpError(413,'La foto puede pesar hasta 1 MB.');
  return Buffer.concat(chunks,size);
}

async function marketWebhook(req,res,url) {
  if (!['/pagos/mercadopago','/pagos/flow','/pagos/flow/retorno'].includes(url.pathname)) return false;
  if (req.method !== 'POST') throw httpError(405,'La notificación debe recibirse por POST.');
  const provider = url.pathname.includes('/mercadopago') ? 'mercadopago' : 'flow';
  if (!marketPayments.available().includes(provider) || !['sandbox','live'].includes(marketPayments.mode)) throw httpError(404,'Pasarela sin configurar.');
  limitar(req,'webhook-'+provider,180,1);
  let payment;
  if (provider === 'mercadopago') {
    const id = marketPayments.mpSignature(req,url);
    if (!id) throw httpError(401,'Firma de notificación inválida.');
    const body = await json(req);
    if (body.type && body.type !== 'payment') { res.writeHead(204).end(); return true; }
    payment = await marketPayments.mpStatus(id);
  } else {
    if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415,'Formato de Flow inválido.');
    const token = new URLSearchParams(await readBody(req,4096)).get('token');
    payment = await marketPayments.flowStatus(token);
  }
  const accepted = market.writeOutcome(db,provider,payment);
  if (url.pathname.endsWith('/retorno')) {
    res.writeHead(303,{ Location:'/mi-cuenta' + (accepted ? '?pedido=' + encodeURIComponent(payment.ref) : '') }).end();
  } else res.writeHead(204).end();
  return true;
}

async function marketApi(req,res,url,user) {
  const route = url.pathname.slice('/api/mercado'.length);
  const method = req.method;
  const send = data => {
    res.writeHead(200,{ 'Content-Type':'application/json; charset=utf-8' }).end(JSON.stringify(data));
  };
  const listing = route.match(/^\/vehiculos\/([1-9]\d{0,14})(\/foto)?$/);
  const availability = route.match(/^\/vehiculos\/([1-9]\d{0,14})\/disponibilidad$/);
  if (method === 'GET' && availability) return send(market.listingAvailability(db,Number(availability[1]),Object.fromEntries(url.searchParams)));
  if (method === 'GET' && route === '/catalogo') return send(market.catalog(db,Object.fromEntries(url.searchParams)));
  if (method === 'GET' && listing && !listing[2]) return send(market.publicListing(db,Number(listing[1])));
  if (method === 'GET' && route === '/comprobante-recuperado') return send(market.recoveredOrder(db,req,url.searchParams.get('pedido')));
  if (method === 'POST' && route === '/recuperar-comprobante') {
    limitar(req,'recuperacion-comprobante-ip',10,15);
    const body = await json(req);
    await turnstile.check(db,body.turnstileToken,'recuperar_comprobante');
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!validEmail(email)) throw httpError(400,'Ingresa un correo válido.');
    const pedido = body.pedido || null;
    if (pedido !== null && (typeof pedido !== 'string' || !/^CF-[a-f0-9]{24}$/.test(pedido))) throw httpError(400,'Revisa el número de pedido.');
    if (accounts.limit(db,'recuperacion-comprobante-correo',email,5,15)) {
      setImmediate(() => void market.requestReceiptLink(db,{email,pedido}).catch(() => console.warn('No se pudo enviar un enlace de comprobante.')));
    }
    return send({ mensaje:'Si hay un pedido pagado asociado a ese correo, recibirás un enlace para abrir su comprobante.' });
  }
  if (method === 'POST' && route === '/abrir-comprobante') {
    limitar(req,'abrir-comprobante',20,15);
    const result = market.redeemReceipt(db,await json(req));
    res.setHeader('Set-Cookie',result.cookie);
    return send({ pedido:result.pedido });
  }
  if (method === 'POST' && ['/cotizar-invitado','/oferta-invitado','/confirmar-invitado'].includes(route)) {
    limitar(req,route,12,15);
    const body = await json(req);
    if (route === '/cotizar-invitado') {
      await turnstile.check(db,body.turnstileToken,'cotizacion_invitado');
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (validEmail(email)) limitar(req,'cotizaciones-correo',8,60,email);
      return send(await market.quoteGuest(db,body));
    }
    if (route === '/oferta-invitado') return send(market.guestQuoteView(db,body));
    const { pedido,cookie } = market.confirmGuest(db,user,body);
    if (cookie) res.setHeader('Set-Cookie',cookie);
    return send(pedido);
  }
  if (!user) throw httpError(401,'Inicie sesión para usar esta función.','SESION_VENCIDA');
  if (method === 'GET' && route === '/mis-publicaciones') return send(market.ownListings(db,user));
  if (method === 'GET' && route === '/empresas') return send(companies.list(db,user));
  if (method === 'POST' && route === '/empresas') { limitar(req,'empresas-mercado',30,10,user.id); const saved=companies.save(db,user,await json(req)); auth.log(db,user,'Creó empresa',saved.razon_social); return send(saved); }
  const company = route.match(/^\/empresas\/([1-9]\d{0,14})$/);
  if (method === 'PUT' && company) { limitar(req,'empresas-mercado',30,10,user.id); const saved=companies.save(db,user,await json(req),Number(company[1])); auth.log(db,user,'Actualizó empresa',saved.razon_social); return send(saved); }
  if (method === 'GET' && route === '/operaciones') return send(market.operationsQueue(db,user));
  if (method === 'POST' && route === '/vehiculos') {
    if (user.rol !== 'admin') throw httpError(403,'Solo el administrador puede crear publicaciones.');
    limitar(req,'publicaciones-mercado',40,10,user.id);
    return send(market.saveListing(db,user,await json(req)));
  }
  if (method === 'PUT' && listing) {
    limitar(req,'edicion-mercado',45,10,user.id);
    if (user.rol !== 'admin') throw httpError(403,'Solo el administrador puede modificar publicaciones.');
    return send(listing[2] ? market.savePhoto(db,user,Number(listing[1]),await marketUpload(req))
      : market.saveListing(db,user,await json(req),Number(listing[1])));
  }
  if (method === 'GET' && route === '/pedidos') return send(market.allOrders(db,user));
  if (method === 'GET' && route === '/solicitudes') return send(market.rentalRequests(db,user));
  if (method === 'POST' && route === '/solicitudes') {
    limitar(req,'solicitudes-arriendo',8,60,user.id);
    return send(await market.requestRental(db,user,await json(req)));
  }
  const quote = route.match(/^\/solicitudes\/(SA-[a-f0-9]{24})(?:\/(cotizar|confirmar|reenviar))?$/);
  if (quote && method === 'GET' && !quote[2]) return send(market.rentalRequests(db,user,quote[1]));
  if (quote && method === 'POST' && quote[2]) {
    limitar(req,'acciones-cotizacion',24,10,user.id);
    const body = await json(req);
    if (quote[2] === 'reenviar') return send(await market.retryNotification(db,user,quote[1],body));
    return send(quote[2] === 'cotizar' ? await market.issueQuote(db,user,quote[1],body) : market.acceptQuote(db,user,quote[1],body));
  }
  if (method === 'POST' && route === '/pedidos') {
    throw httpError(409,'Confirme una cotización vigente para crear un pedido.');
  }
  if (method === 'GET' && route === '/soporte/pagos') return send(market.paymentCases(db,user));
  if (method === 'GET' && route === '/soporte/correos') return send(market.notificationFailures(db,user));
  const paymentCase = route.match(/^\/soporte\/pagos\/([1-9]\d{0,14})$/);
  if (method === 'POST' && paymentCase) return send(market.resolvePaymentCase(db,user,Number(paymentCase[1]),await json(req)));
  const order = route.match(/^\/pedidos\/(CF-[a-f0-9]{24})(?:\/(comprobante|pago|simular|cancelar|actualizar|entrega))?$/);
  if (order && method === 'GET') {
    if (order[2] === 'comprobante') return send(market.receipt(db,user,order[1]));
    if (!order[2]) return send(market.getOrder(db,user,order[1]));
  }
  if (order && method === 'POST') {
    limitar(req,'movimientos-mercado',40,10,user.id);
    const [id,action] = order.slice(1);
    const data = await json(req);
    if (action === 'pago') return send(await market.startPayment(db,user,id,data));
    if (action === 'simular') return send(market.simulate(db,user,id,data));
    if (action === 'cancelar') return send(market.cancel(db,user,id));
    if (action === 'actualizar') return send(await market.refreshPayment(db,user,id,data));
    if (action === 'entrega') return send(market.handoff(db,user,id,data));
  }
  throw httpError(404,'Ruta de catálogo no encontrada.');
}

const patenteDe = (id) => db.prepare('SELECT patente FROM vehiculos WHERE id = ?').get(id)?.patente || `#${id}`;
const nombreConductor = (id) => db.prepare('SELECT nombre FROM conductores WHERE id = ?').get(id)?.nombre || `#${id}`;
const VER = 'ver', EDITAR = 'editar', ELIMINAR = 'eliminar', ADMIN = 'admin';

// [método, ruta, función(req, match, query, usuario), permiso requerido]
const routes = [
  ['GET', /^\/api\/panel$/, () => panel(), VER],
  ['GET', /^\/api\/opciones$/, () => ({
    categorias: CATEGORIAS, tipos: TIPOS, combustibles: COMBUSTIBLES, estados: ESTADOS, propiedad: PROPIEDAD,
    tipos_incidente: TIPOS_INCIDENTE, licencias: LICENCIAS, documentos: DOCUMENTOS.map(([campo, nombre]) => ({ campo, nombre })),
    marcas: db.prepare("SELECT DISTINCT marca FROM vehiculos WHERE marca IS NOT NULL AND marca <> '' ORDER BY marca").all().map((r) => r.marca).filter((m) => !DESCONOCIDO(m)),
    sedes: [...new Set([...db.prepare("SELECT DISTINCT sede FROM vehiculos WHERE sede IS NOT NULL AND sede <> ''").all(), ...db.prepare("SELECT DISTINCT sede FROM conductores WHERE sede IS NOT NULL AND sede <> ''").all()].map((r) => r.sede))].sort(),
    areas: db.prepare("SELECT DISTINCT area FROM vehiculos WHERE area IS NOT NULL AND area <> '' ORDER BY area").all().map((r) => r.area),
    proveedores: db.prepare("SELECT proveedor, COUNT(*) n FROM gastos WHERE proveedor IS NOT NULL GROUP BY proveedor ORDER BY n DESC LIMIT 40").all().map((r) => r.proveedor),
    vehiculos: db.prepare('SELECT id, patente, marca, modelo, km_actual, conductor_id, estado FROM vehiculos ORDER BY patente').all(),
    conductores: db.prepare('SELECT id, nombre, activo FROM conductores ORDER BY nombre').all(),
  }), VER],
  ['GET', /^\/api\/vehiculos$/, (req, m, q) => listarVehiculos(q), VER],
  ['POST', /^\/api\/vehiculos$/, async (req, m, q, u) => { const r = crearVehiculo(await json(req)); auth.log(db, u, 'Creó vehículo', patenteDe(r.id)); return r; }, EDITAR],
  ['GET', /^\/api\/vehiculos\/(\d+)$/, (req, m) => detalleVehiculo(Number(m[1])), VER],
  ['PUT', /^\/api\/vehiculos\/(\d+)$/, async (req, m, q, u) => { const r = actualizarVehiculo(Number(m[1]), await json(req)); auth.log(db, u, 'Editó vehículo', patenteDe(Number(m[1]))); return r; }, EDITAR],
  ['DELETE', /^\/api\/vehiculos\/(\d+)$/, (req, m, q, u) => {
    const pat = patenteDe(Number(m[1]));
    const r = db.prepare('DELETE FROM vehiculos WHERE id = ?').run(Number(m[1])); if (!r.changes) throw httpError(404, 'El vehículo ya no existe. Actualice la lista de vehículos.');
    auth.log(db, u, 'Eliminó vehículo', pat); return { ok: true };
  }, ELIMINAR],
  ['POST', /^\/api\/vehiculos\/(\d+)\/km$/, async (req, m, q, u) => {
    const b = await json(req); const r = registrarKm(Number(m[1]), b);
    auth.log(db, u, 'Registró kilometraje', `${patenteDe(Number(m[1]))}: ${fmtN(numero(b.km))} km`); return r;
  }, EDITAR],
  ['POST', /^\/api\/km\/lote$/, async (req, m, q, u) => {
    const r = registrarKmLote((await json(req)).items);
    if (r.guardados) auth.log(db, u, 'Carga rápida de kilometraje', `${r.guardados} vehículos actualizados`); return r;
  }, EDITAR],
  ['DELETE', /^\/api\/lecturas\/(\d+)$/, (req, m, q, u) => {
    const l = db.prepare('SELECT * FROM lecturas_km WHERE id = ?').get(Number(m[1])); if (!l) throw httpError(404, 'La lectura de kilometraje ya no existe. Actualice la ficha del vehículo.');
    db.prepare('DELETE FROM lecturas_km WHERE id = ?').run(l.id);
    const max = db.prepare('SELECT MAX(km) km FROM lecturas_km WHERE vehiculo_id = ?').get(l.vehiculo_id).km || 0;
    db.prepare('UPDATE vehiculos SET km_actual = ? WHERE id = ?').run(max, l.vehiculo_id);
    auth.log(db, u, 'Eliminó lectura de km', `${patenteDe(l.vehiculo_id)}: ${fmtN(l.km)} km del ${l.fecha}`);
    return { ok: true };
  }, ELIMINAR],
  ['GET', /^\/api\/gastos$/, (req, m, q) => listarGastos(q), VER],
  ['POST', /^\/api\/gastos$/, async (req, m, q, u) => {
    const b = await json(req); const r = crearGasto(b);
    auth.log(db, u, 'Registró gasto', `${patenteDe(Number(b.vehiculo_id))}: ${b.categoria} $${fmtN(numero(b.monto))}${r.preventivo ? ' (mantención preventiva)' : ''}`); return r;
  }, EDITAR],
  ['DELETE', /^\/api\/gastos\/(\d+)$/, (req, m, q, u) => {
    const g = db.prepare('SELECT * FROM gastos WHERE id = ?').get(Number(m[1])); if (!g) throw httpError(404, 'El gasto ya no existe. Actualice la lista de gastos.');
    db.prepare('DELETE FROM gastos WHERE id = ?').run(g.id);
    auth.log(db, u, 'Eliminó gasto', `${patenteDe(g.vehiculo_id)}: ${g.categoria} $${fmtN(g.monto)} del ${g.fecha}`); return { ok: true };
  }, ELIMINAR],
  // conductores
  ['GET', /^\/api\/conductores$/, (req, m, q) => listarConductores(q), VER],
  ['POST', /^\/api\/conductores$/, async (req, m, q, u) => {
    const r = guardarConductor(await json(req));
    auth.log(db, u, 'Creó conductor', nombreConductor(r.id)); return r;
  }, EDITAR],
  ['PUT', /^\/api\/conductores\/(\d+)$/, async (req, m, q, u) => {
    const r = guardarConductor(await json(req), Number(m[1]));
    auth.log(db, u, 'Editó conductor', nombreConductor(r.id)); return r;
  }, EDITAR],
  ['DELETE', /^\/api\/conductores\/(\d+)$/, (req, m, q, u) => {
    const id = Number(m[1]); const nombre = nombreConductor(id);
    const r = db.prepare('DELETE FROM conductores WHERE id = ?').run(id); if (!r.changes) throw httpError(404, 'El conductor ya no existe. Actualice la lista de conductores.');
    auth.log(db, u, 'Eliminó conductor', nombre); return { ok: true };
  }, ELIMINAR],
  // incidentes
  ['GET', /^\/api\/incidentes$/, (req, m, q) => listarIncidentes(q), VER],
  ['POST', /^\/api\/incidentes$/, async (req, m, q, u) => {
    const i = limpiarIncidente(await json(req));
    if (i.conductor_id === undefined) i.conductor_id = db.prepare('SELECT conductor_id FROM vehiculos WHERE id = ?').get(i.vehiculo_id).conductor_id;
    if (!i.estado) i.estado = 'Abierto';
    if (i.fecha_cierre && i.fecha_cierre < i.fecha) throw httpError(400, 'El cierre no puede ser anterior al incidente.');
    const cols = Object.keys(i);
    const r = db.prepare(`INSERT INTO incidentes (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((k) => i[k]));
    auth.log(db, u, 'Registró incidente', `${patenteDe(i.vehiculo_id)}: ${i.tipo}`); return { id: Number(r.lastInsertRowid) };
  }, EDITAR],
  ['PUT', /^\/api\/incidentes\/(\d+)$/, async (req, m, q, u) => {
    const id = Number(m[1]); const prev = db.prepare('SELECT * FROM incidentes WHERE id = ?').get(id); if (!prev) throw httpError(404, 'Incidente no encontrado');
    const body = await json(req);
    if (body.estado === 'Cerrado' && prev.fecha_cierre && !body.fecha_cierre) body.fecha_cierre = prev.fecha_cierre;
    const i = limpiarIncidente(body, true);
    const closure = Object.hasOwn(i, 'fecha_cierre') ? i.fecha_cierre : prev.fecha_cierre;
    if (closure && closure < (i.fecha || prev.fecha)) throw httpError(400, 'El cierre no puede ser anterior al incidente.');
    const cols = Object.keys(i);
    if (cols.length) db.prepare(`UPDATE incidentes SET ${cols.map((k) => k + ' = ?').join(',')} WHERE id = ?`).run(...cols.map((k) => i[k]), id);
    auth.log(db, u, i.estado === 'Cerrado' && prev.estado !== 'Cerrado' ? 'Cerró incidente' : 'Editó incidente', `${patenteDe(prev.vehiculo_id)}: ${prev.tipo}`); return { ok: true };
  }, EDITAR],
  ['DELETE', /^\/api\/incidentes\/(\d+)$/, (req, m, q, u) => {
    const i = db.prepare('SELECT * FROM incidentes WHERE id = ?').get(Number(m[1])); if (!i) throw httpError(404, 'El incidente ya no existe. Actualice la lista de incidentes.');
    db.prepare('DELETE FROM incidentes WHERE id = ?').run(i.id);
    auth.log(db, u, 'Eliminó incidente', `${patenteDe(i.vehiculo_id)}: ${i.tipo} del ${i.fecha}`); return { ok: true };
  }, ELIMINAR],
  ['GET', /^\/api\/alertas$/, () => computeAlerts(db.prepare(SQL_VEH).all(), computeStats()), VER],
  ['POST', /^\/api\/importar\/vehiculos$/, async (req, m, q, u) => {
    if (!/^text\/(?:plain|csv)(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw httpError(415, 'Use un archivo CSV.');
    const r = importarVehiculos(await readBody(req));
    auth.log(db, u, 'Importó vehículos', `${r.creados} creados, ${r.actualizados} actualizados, ${r.errores.length} errores`); return r;
  }, EDITAR],
  ['POST', /^\/api\/me\/password$/, async (req, m, q, u) => accounts.requestChange(db, u, await json(req)), 'propio'],
  ['POST', /^\/api\/usuarios\/(\d+)\/invitacion$/, (req, m, q, u) => reenviarInvitacion(Number(m[1]), u), ADMIN],
  ['POST', /^\/api\/usuarios\/(\d+)\/enlace$/, (req, m, q, u) => generarEnlaceUsuario(Number(m[1]), u), ADMIN],
  // usuarios (solo administrador)
  ['GET', /^\/api\/usuarios$/, () => db.prepare(`SELECT ${COLS_USR} FROM usuarios WHERE (registro_pendiente = 0 OR email_verificado = 1 OR alta_manual = 1 OR password_hash <> '') AND NOT (usuario LIKE 'invitado-%' AND (activo=0 OR password_hash='invitado-mercado')) ORDER BY registro_pendiente DESC, activo DESC, usuario`).all(), ADMIN],
  ['POST', /^\/api\/usuarios$/, async (req, m, q, u) => {
    limitar(req, 'invitar-admin', 25, 15, u.id);
    const body = await json(req);
    await turnstile.check(db, body.turnstileToken, 'invitar');
    const actor = auth.usuarioDeSesion(db, req);
    if (!auth.puede(actor, 'admin')) throw httpError(403, 'Se requiere una sesión de administrador activa.');
    return crearUsuario(body, actor);
  }, ADMIN],
  ['POST', /^\/api\/usuarios\/(\d+)\/aprobar$/, async (req, m) => {
    const { rol } = await json(req);
    const actor = auth.usuarioDeSesion(db, req);
    if (!auth.puede(actor, 'admin')) throw httpError(403, 'Se requiere una sesión de administrador activa.');
    return aprobarRegistro(Number(m[1]), rol, actor);
  }, ADMIN],
  ['PUT', /^\/api\/usuarios\/(\d+)$/, async (req, m, q, u) => actualizarUsuario(Number(m[1]), await json(req), u), ADMIN],
  ['DELETE', /^\/api\/usuarios\/(\d+)$/, (req, m, q, u) => eliminarUsuario(Number(m[1]), u), ADMIN],
  ['GET', /^\/api\/actividad$/, (req, m, q) => db.prepare('SELECT * FROM actividad ORDER BY id DESC LIMIT ?').all(pagina(q.limit, 100, 500)), ADMIN],
];

async function rutasPublicas(req, res, url) {
  const send = (status, obj, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); return true; };

  if (url.pathname === '/api/publico' && req.method === 'GET') return send(200, { contacto: contact, turnstileSiteKey: turnstile.sitekey, correo_habilitado: mail.configured });

  if (url.pathname === '/api/cuenta/registro' && req.method === 'POST') {
    if (!mail.configured) throw httpError(403, 'Solicite al administrador un enlace para crear su cuenta.', 'REGISTRO_POR_ADMIN');
    limitar(req, 'registro-ip', 10, 15);
    const body = await json(req);
    await turnstile.check(db, body.turnstileToken, 'registro');
    return send(202, accounts.requestRegistration(db, body));
  }
  if (url.pathname === '/api/cuenta/recuperar' && req.method === 'POST') {
    if (!mail.configured) throw httpError(403, 'Solicite al administrador un enlace privado para recuperar su cuenta.', 'RECUPERACION_POR_ADMIN');
    limitar(req, 'recuperar-ip', 25, 15);
    const body = await json(req);
    await turnstile.check(db, body.turnstileToken, 'recuperar');
    return send(200, accounts.requestReset(db, body));
  }
  if (url.pathname === '/api/cuenta/confirmar' && req.method === 'POST') {
    limitar(req, 'confirmar-ip', 40, 15);
    const body = await json(req);
    const acciones = { registro: 'confirmar_registro', activar: 'activar', recuperar: 'restablecer', cambiar: 'cambiar', alta_manual: 'alta_manual' };
    if (!Object.hasOwn(acciones, body.tipo)) throw httpError(400, 'El enlace no es válido.');
    if (!mail.configured && body.tipo !== 'alta_manual') throw httpError(403, 'Los enlaces por correo están desactivados. Solicite un enlace nuevo al administrador.', 'RECUPERACION_POR_ADMIN');
    await turnstile.check(db, body.turnstileToken, acciones[body.tipo]);
    return send(200, accounts.complete(db, body));
  }
  if (url.pathname === '/api/login' && req.method === 'POST') {
    limitar(req, 'login-ip', 75, 15);
    const b = await json(req);
    const usuario = typeof b.usuario === 'string' ? b.usuario.trim().toLowerCase().slice(0, 254) : '';
    await turnstile.check(db, b.turnstileToken, 'entrar');
    limitar(req, 'login-usuario', 12, 15, usuario + '|' + clientIp(req));
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ? COLLATE NOCASE OR (email = ? COLLATE NOCASE AND email_verificado = 1)').get(usuario, usuario);
    const ok = auth.verifyPassword(b.password, u?.password_hash || dummyPassword);
    if (!ok || !u?.activo || (!u.email_verificado && !u.alta_manual)) return send(401, { error: mail.configured ? 'Revise su usuario o correo y contraseña. Si acaba de recibir una invitación, abra el enlace de activación.' : 'Revise su usuario y contraseña. Si es su primer acceso, abra el enlace que le entregó el administrador.', codigo: 'CREDENCIALES_INVALIDAS' });
    if (u.registro_pendiente) return send(403, { error: 'Su cuenta está pendiente de aprobación. Un administrador debe autorizar el acceso antes de que pueda entrar.', codigo: 'APROBACION_PENDIENTE' });
    if (u.password_hash.split('$', 1)[0] === 'scrypt') {
      db.prepare('UPDATE usuarios SET password_hash = ? WHERE id = ?').run(auth.hashPassword(b.password), u.id);
    }
    auth.cerrarSesion(db, req);
    const { cookie, primerAcceso } = auth.crearSesion(db, u.id);
    auth.log(db, u, 'Inició sesión');
    if (primerAcceso && u.rol !== 'admin' && u.email_verificado && mail.configured && u.email) {
      void mail.send(u.email, 'bienvenida', { rol:auth.ROLES[u.rol] }).catch(() => {});
    }
    return send(200, { ok: true, rol: u.rol }, { 'Set-Cookie': cookie });
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') {
    const u = auth.usuarioDeSesion(db, req);
    if (u) auth.log(db, u, 'Cerró sesión');
    return send(200, { ok: true }, { 'Set-Cookie': auth.cerrarSesion(db, req) });
  }
  if (url.pathname === '/api/me' && req.method === 'GET') {
    const u = auth.usuarioDeSesion(db, req);
    return u ? send(200, { ...u, rol_nombre: auth.ROLES[u.rol], correo_habilitado: mail.configured }) : send(401, { error: 'Sesión no iniciada' });
  }
  return false;
}
const localHostnames = new Set(['localhost', '127.0.0.1', '[::1]']);
const appAddress = new URL(configOrigin);

function origenValido(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  if (!origin) return !production;
  if (origin === configOrigin) return true;
  if (production || !localHostnames.has(appAddress.hostname)) return false;
  try {
    const request = new URL(origin);
    return origin === request.origin && localHostnames.has(request.hostname) &&
      request.protocol === appAddress.protocol && request.port === appAddress.port && request.host === req.headers.host;
  } catch { return false; }
}

const COLS_VEH_CSV = [['patente', 'patente'], ['marca', 'marca'], ['modelo', 'modelo'], ['anio', 'anio'], ['tipo', 'tipo'], ['combustible', 'combustible'], ['color', 'color'],
  ['sede', 'sede'], ['area', 'area'], ['conductor_nombre', 'conductor'], ['estado', 'estado'], ['km_actual', 'km_actual'], ['vin', 'vin'], ['num_motor', 'num_motor'],
  ['propiedad', 'propiedad'], ['fecha_compra', 'fecha_compra'], ['valor_compra', 'valor_compra'], ['tarjeta_combustible', 'tarjeta_combustible'], ['rendimiento_ref', 'rendimiento_ref'],
  ['intervalo_km', 'intervalo_km'], ['intervalo_meses', 'intervalo_meses'], ['km_ult_servicio', 'km_ult_servicio'], ['fecha_ult_servicio', 'fecha_ult_servicio'], ['prox_servicio_km', 'prox_servicio_km'],
  ['venc_permiso', 'venc_permiso'], ['venc_soap', 'venc_soap'], ['venc_revision', 'venc_revision'], ['venc_seguro', 'venc_seguro'], ['notas', 'notas']];
const csvRoutes = {
  '/exportar/vehiculos.csv': () => {
    const { rows } = listarVehiculos({ sort: 'patente' }, true);
    return toCSV(rows, [...COLS_VEH_CSV, [(r) => ({ rojo: 'Rojo', amarillo: 'Amarillo', verde: 'Verde', gris: 'Inactivo' }[r.semaforo]), 'semaforo'],
      [(r) => Math.round(r.gasto_mes || 0), 'gasto_mes_actual'], [(r) => Math.round(r.prom_mensual || 0), 'gasto_promedio_mensual'], [(r) => r.km_mes ?? '', 'km_por_mes'],
      [(r) => r.costo_km ? r.costo_km.toFixed(1) : '', 'costo_por_km'], [(r) => r.rendimiento ? r.rendimiento.toFixed(1) : '', 'rendimiento_real_kml']]);
  },
  '/exportar/gastos.csv': (q) => toCSV(listarGastos(q, true).rows, [['fecha', 'fecha'], ['patente', 'patente'], ['marca', 'marca'], ['modelo', 'modelo'], ['sede', 'sede'], ['categoria', 'categoria'], ['monto', 'monto'], ['litros', 'litros'], ['km', 'km'], ['proveedor', 'proveedor'], ['comprobante', 'comprobante'], ['descripcion', 'descripcion'], [(r) => r.preventivo ? 'sí' : '', 'mantencion_preventiva']]),
  '/exportar/conductores.csv': () => toCSV(listarConductores(), [['nombre', 'nombre'], ['rut', 'rut'], ['telefono', 'telefono'], ['email', 'email'], ['licencia_clase', 'licencia_clase'], ['venc_licencia', 'venc_licencia'], ['sede', 'sede'], ['vehiculos', 'vehiculos_asignados'], ['incidentes_12m', 'incidentes_12m'], [(r) => r.activo ? 'Activo' : 'Inactivo', 'estado']]),
  '/exportar/incidentes.csv': (q) => toCSV(listarIncidentes(q), [['fecha', 'fecha'], ['patente', 'patente'], ['conductor_nombre', 'conductor'], ['tipo', 'tipo'], ['descripcion', 'descripcion'], ['costo', 'costo'], ['estado', 'estado'], ['fecha_cierre', 'fecha_cierre'], ['dias', 'dias']]),
  '/exportar/plantilla.csv': () => toCSV([], COLS_VEH_CSV),
};

const pages = new Map([['/', '/mercado.html'], ['/mi-cuenta', '/mercado.html'], ['/acceso', '/acceso.html'], ['/app', '/index.html']]);
const publicAssets = new Set(['/asistente.css', '/js/asistente-guia.js', '/js/asistente.js', '/tema.css', '/js/tema.js', '/portal.css', '/acceso.css', '/avisos.css', '/js/avisos.js', '/contrasena.css', '/js/contrasena.js', '/flota.jpg', '/js/publico.js', '/js/humano.js', '/js/calendario-arriendo.js',
  '/js/validacion.js', '/mercado.css', '/mercado/fondo-carretera.webp', '/js/mercado.js', '/js/comunas-arriendo.js', '/js/borrador-cotizacion.js', ...['hero','compacto','suv','camioneta','van','electrico','moto'].map(name=>'/mercado/'+name+'.jpg')]);
const privateAssets = new Set(['/styles.css', '/charts.js',
  '/js/core.js', '/js/forms.js', '/js/views.js', '/js/main.js']);
const challengeOrigin = 'https://challenges.cloudflare.com';

function headersFor(res, pathname, params) {
  const fleet = pathname === '/' && (params?.get('seccion') === 'flota' || params?.has('tipo') || params?.has('vehiculo') || params?.has('recuperar') || params?.has('comprobante'));
  const challenge = !!turnstile.sitekey && (fleet || ['/acceso', '/app'].includes(pathname));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'", "script-src 'self'" + (challenge ? ' ' + challengeOrigin : ''),
    "script-src-attr 'none'", pathname === '/app' ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'",
    "img-src 'self' data:", "connect-src 'self'", "frame-src " + (challenge ? challengeOrigin : "'none'"),
    "frame-ancestors 'none'", "form-action 'self'", "base-uri 'none'", "object-src 'none'",
  ].join('; '));
}

const server = http.createServer({ maxHeaderSize: 8192 }, async (req, res) => {
  headersFor(res, '');
  try {
    const url = new URL(req.url, 'http://localhost');
    headersFor(res, url.pathname,url.searchParams);
    const q = Object.fromEntries(url.searchParams);
    if (url.pathname.startsWith('/pagos/') && await marketWebhook(req,res,url)) return;
    if (url.pathname.startsWith('/api/')) {
      if (!origenValido(req)) throw httpError(403, 'Envíe el formulario desde la dirección oficial del portal. Vuelva a abrir la portada y pruebe otra vez.', 'ORIGEN_NO_PERMITIDO');
      if (await rutasPublicas(req, res, url)) return;
      const user = auth.usuarioDeSesion(db, req);
      if (url.pathname.startsWith('/api/mercado/')) return await marketApi(req,res,url,user);
      if (!user) throw httpError(401, 'Su sesión terminó. Inicie sesión nuevamente para continuar.', 'SESION_VENCIDA');
      if (user.rol !== 'admin' && url.pathname !== '/api/me/password') {
        throw httpError(403,'El inventario interno está reservado al administrador. Use su cuenta para gestionar el catálogo y los pedidos.','SIN_PERMISO');
      }
      for (const [method, re, fn, perm] of routes) {
        const m = url.pathname.match(re);
        if (m && method === req.method) {
          if (perm !== 'propio' && !auth.puede(user, perm)) {
            const detalle = { editar: 'Solo el administrador puede modificar este inventario.',
              eliminar: 'Solo un Administrador puede eliminar registros.', admin: 'Solo un Administrador puede gestionar usuarios y aprobar solicitudes.' }[perm];
            throw httpError(403, 'Su rol es ' + auth.ROLES[user.rol] + '. ' + (detalle || 'No tiene acceso a este recurso.'), 'SIN_PERMISO');
          }
          const out = await fn(req, m, q, user);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(out));
        }
      }
      throw httpError(404, 'Ruta no encontrada');
    }
    if (Object.hasOwn(csvRoutes, url.pathname)) {
      const user = auth.usuarioDeSesion(db, req);
      if (!user) { res.writeHead(302, { Location: '/acceso' }); return res.end(); }
      if (user.rol !== 'admin') throw httpError(403,'Solo el administrador puede exportar el inventario interno.','SIN_PERMISO');
      if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'Método no permitido');
      const csv = csvRoutes[url.pathname](q);
      res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${path.basename(url.pathname)}"` });
      return res.end(csv);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, 'Método no permitido');
    const photoRoute = url.pathname.match(/^\/fotos-renta\/([1-9]\d{0,14})$/);
    if (photoRoute) {
      const data = market.photo(db,auth.usuarioDeSesion(db,req),Number(photoRoute[1]));
      const isPng = data.length >= 8 && Buffer.from(data.subarray(0, 8)).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      res.writeHead(200,{ 'Content-Type':isPng ? 'image/png' : 'image/jpeg','Content-Length':data.length });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    if (url.pathname === '/salud') {
      db.prepare('SELECT 1').get();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : '{"ok":true}');
    }

    const privateAsset = privateAssets.has(url.pathname);
    if (privateAsset || url.pathname === '/app' || url.pathname === '/mi-cuenta') {
      const user = auth.usuarioDeSesion(db,req);
      if (!user) {
        if (privateAsset) throw httpError(401, 'Sesión no iniciada');
        const order = url.searchParams.get('pedido');
        const companiesTab = url.pathname === '/mi-cuenta' && url.searchParams.get('tab') === 'empresas';
        const quote = url.searchParams.get('cotizacion');
        const returnQuery = order && /^CF-[a-f0-9]{24}$/.test(order) ? '?pedido=' + order :
          /^SA-[a-f0-9]{24}$/.test(quote || '') ? '?cotizacion=' + quote : companiesTab ? '?tab=empresas' : '';
        res.writeHead(302,{ Location:'/acceso' + returnQuery });
        return res.end();
      }
      if ((privateAsset || url.pathname === '/app') && user.rol !== 'admin') {
        if (privateAsset) throw httpError(403,'Archivo del inventario interno.');
        res.writeHead(302,{ Location:'/mi-cuenta' });
        return res.end();
      }
    }
    if (!pages.has(url.pathname) && !privateAsset && !publicAssets.has(url.pathname)) throw httpError(404, 'Página o archivo no encontrado');
    const file = path.join(PUBLIC_DIR, pages.get(url.pathname) || url.pathname);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)],
      'Cache-Control': publicAssets.has(url.pathname) ? 'public, max-age=300' : 'no-store' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    const status = e.status || (e instanceof URIError ? 400 : 500);
    if (status === 500) console.error('Error de servidor:', e.code || e.name);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: status === 500 ? 'El portal no pudo completar la operación. Vuelva a intentarlo. Si el problema sigue, contacte a soporte.' : e.message, codigo: status === 500 ? undefined : e.codigo }));
  }
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.maxHeadersCount = 60;
server.maxRequestsPerSocket = 500;
server.setTimeout(45_000, (socket) => socket.destroy());
server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
  market.startOperations(db);
  console.log('Rental MVV escucha en el puerto ' + PORT);
});
