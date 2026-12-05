const { randomBytes, createHash, createHmac, timingSafeEqual } = require('node:crypto');
const auth = require('./auth');
const payments = require('./market-payments');
const { validEmail, contact } = require('./config');
const mail = require('./mail');
const notices = require('./market-notifications');
const companies = require('./companies');
const { photoKey } = require('./fleet-reference/reference');
const { nombrePedido, telefonoPedido } = require('../public/js/validacion');
const { production, preparationDays } = require('./config');
const { vehicleCopy } = require('./fleet-reference/reference');
const { setTimeout: delay } = require('node:timers/promises');
const comunas = require('../public/js/comunas-arriendo');

const categories = ['Citycar','Hatchback','Sedán','SUV','Crossover','Station wagon','Coupé','Convertible','Deportivo','Lujo',
  'Camioneta','Todoterreno 4x4','Van de pasajeros','Minibús','Bus','Furgón de carga','Camión ligero','Camión pesado',
  'Motorhome','Vehículo accesible','Moto','Scooter','Bicicleta','Bicicleta eléctrica','Otro'];
const entregas = { retiro_sucursal:'Retiro en sucursal', entrega_domicilio:'Entrega a domicilio' };
const photos = ['compacto','suv','camioneta','van','electrico','moto'];
const states = ['reservada','pago_pendiente','pagada','vencida','cancelada','revision','reembolsada','rechazada'];
const ONE_DAY = 86_400_000;
const entregaArriendo = { sucursal:'Vitacura', domicilio_clp:50_000 };
const receiptLifetime = 30 * 60_000;
const receiptCookie = production ? '__Host-comprobante' : 'comprobante';
const clp = new Intl.NumberFormat('es-CL', { style:'currency', currency:'CLP' });
const hold = 30 * 60_000;
const clock = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = () => clock.format(new Date());
const fail = (status, message) => Object.assign(new Error(message), { status });
const searchable = value => value.normalize('NFD').replace(/\p{Mark}/gu,'').toLocaleLowerCase('es-CL');
const familyLabels = {
  partner:'Peugeot Partner', dzire:'Suzuki Swift Dzire', swift:'Suzuki Swift', rav4:'Toyota RAV4',
  actyon:'SsangYong Actyon Sports', sonet:'Kia Sonet', seltos:'Kia Seltos', f150:'Ford F-150',
  sm3:'Samsung SM3', c350:'Mercedes-Benz C350', c180:'Mercedes-Benz C180', voyage:'Volkswagen Voyage',
  yaris_sport:'Toyota Yaris Sport', yaris_sedan:'Toyota Yaris Sedán', corolla:'Toyota Corolla',
  ml350:'Mercedes-Benz ML 350', bmw316:'BMW 316i', navara:'Nissan NP300 Navara', ciaz:'Suzuki Ciaz',
  dokker:'Renault Dokker', cayenne:'Porsche Cayenne', explorer:'Ford Explorer', bmw328:'BMW 328i',
  s560:'Mercedes-Benz S560', hunter:'Changan Hunter', dfsk500:'DFSK 500', symbol:'Renault Symbol',
  golf:'Volkswagen Golf', s1000rr:'BMW S 1000 RR', corolla_cross:'Toyota Corolla Cross', yaris_cross:'Toyota Yaris Cross'
};

function listingFamily(row) {
  const cross = searchable(row.modelo).match(/\b(corolla|yaris)\s+cross\b/);
  const image = cross ? cross[1] + '_cross' : photoKey(row);
  const family = image === 'rav4_2021' ? 'rav4' : image;
  return { key:family || searchable(row.modelo).replace(/[^a-z0-9]+/g,' ').trim(), label:familyLabels[family] || '' };
}

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS publicaciones (
      id INTEGER PRIMARY KEY, vendedor_id INTEGER NOT NULL REFERENCES usuarios(id),
      patente TEXT NOT NULL DEFAULT '', marca TEXT NOT NULL, modelo TEXT NOT NULL, anio INTEGER NOT NULL,
      categoria TEXT NOT NULL, comuna TEXT NOT NULL, transmision TEXT NOT NULL, combustible TEXT NOT NULL,
      asientos INTEGER NOT NULL, descripcion TEXT NOT NULL, foto_ejemplo TEXT NOT NULL,
      renta INTEGER NOT NULL CHECK(renta IN (0,1)), venta INTEGER NOT NULL CHECK(venta IN (0,1)),
      tarifa INTEGER NOT NULL, precio INTEGER NOT NULL, garantia INTEGER NOT NULL, kilometros INTEGER NOT NULL,
      publicado INTEGER NOT NULL CHECK(publicado IN (0,1)), creado INTEGER NOT NULL, actualizado INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ix_publicaciones_patente ON publicaciones(patente) WHERE patente <> '';
    CREATE INDEX IF NOT EXISTS ix_publicaciones_vendedor ON publicaciones(vendedor_id);
    CREATE INDEX IF NOT EXISTS ix_publicaciones_catalogo ON publicaciones(publicado,comuna,categoria);
    CREATE TABLE IF NOT EXISTS pedidos_mercado (
      id TEXT PRIMARY KEY, publicacion_id INTEGER NOT NULL REFERENCES publicaciones(id),
      vendedor_id INTEGER NOT NULL REFERENCES usuarios(id), comprador_id INTEGER NOT NULL REFERENCES usuarios(id),
      tipo TEXT NOT NULL CHECK(tipo IN ('arriendo','venta')), vehiculo TEXT NOT NULL, comuna TEXT NOT NULL,
      desde TEXT, hasta TEXT, dias INTEGER NOT NULL, unitario INTEGER NOT NULL, total INTEGER NOT NULL,
      garantia INTEGER NOT NULL, estado TEXT NOT NULL CHECK(estado IN (${states.map(state => "'" + state + "'").join(',')})),
      proveedor TEXT, checkout_url TEXT, checkout_token TEXT, checkout_inicio INTEGER,
      referencia TEXT, folio TEXT UNIQUE, creado INTEGER NOT NULL, vence INTEGER NOT NULL, pagado INTEGER,
      entrega TEXT NOT NULL DEFAULT 'pendiente',
      UNIQUE (proveedor, referencia)
    );
    CREATE INDEX IF NOT EXISTS ix_pedidos_disponibilidad ON pedidos_mercado(publicacion_id,tipo,estado,desde,hasta);
    CREATE INDEX IF NOT EXISTS ix_pedidos_comprador ON pedidos_mercado(comprador_id,creado);
    CREATE INDEX IF NOT EXISTS ix_pedidos_vendedor ON pedidos_mercado(vendedor_id,creado);
    CREATE TABLE IF NOT EXISTS eventos_pago_mercado (
      proveedor TEXT NOT NULL, referencia TEXT NOT NULL, estado TEXT NOT NULL,
      pedido_id TEXT NOT NULL REFERENCES pedidos_mercado(id), fecha INTEGER NOT NULL,
      PRIMARY KEY (proveedor,referencia,estado)
    );
    CREATE TABLE IF NOT EXISTS fotos_mercado (
      publicacion_id INTEGER PRIMARY KEY REFERENCES publicaciones(id), foto BLOB NOT NULL, actualizado INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS solicitudes_arriendo (
      id TEXT PRIMARY KEY, publicacion_id INTEGER NOT NULL REFERENCES publicaciones(id),
      cliente_id INTEGER NOT NULL REFERENCES usuarios(id), vendedor_id INTEGER NOT NULL REFERENCES usuarios(id),
      vehiculo TEXT NOT NULL, nombre TEXT NOT NULL, correo TEXT NOT NULL, telefono TEXT NOT NULL,
      comuna TEXT NOT NULL, desde TEXT NOT NULL, hasta TEXT NOT NULL, creado INTEGER NOT NULL,
      UNIQUE(cliente_id,publicacion_id,comuna,desde,hasta)
    );
    CREATE TABLE IF NOT EXISTS ofertas_mercado (
      id TEXT PRIMARY KEY, solicitud_id TEXT NOT NULL REFERENCES solicitudes_arriendo(id), version INTEGER NOT NULL,
      publicacion_id INTEGER NOT NULL REFERENCES publicaciones(id), tipo TEXT NOT NULL, comuna TEXT NOT NULL,
      desde TEXT NOT NULL, hasta TEXT NOT NULL, tipo_entrega TEXT NOT NULL,
      total INTEGER NOT NULL, extras TEXT NOT NULL, extras_total INTEGER NOT NULL, garantia INTEGER NOT NULL,
      vence INTEGER NOT NULL, emitida INTEGER NOT NULL, UNIQUE(solicitud_id,version)
    );
    CREATE TABLE IF NOT EXISTS casos_pagos_mercado (
      id INTEGER PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos_mercado(id), proveedor TEXT NOT NULL,
      transaccion TEXT NOT NULL, motivo TEXT NOT NULL, creado INTEGER NOT NULL,
      resuelto INTEGER, responsable_id INTEGER REFERENCES usuarios(id), resolucion TEXT,
      UNIQUE(pedido_id,proveedor,transaccion,motivo)
    );
    CREATE TABLE IF NOT EXISTS clave_cotizaciones_invitado (id INTEGER PRIMARY KEY CHECK(id=1), secreto BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS cotizaciones_invitado (
      folio TEXT PRIMARY KEY REFERENCES solicitudes_arriendo(id), version INTEGER NOT NULL, utilizada INTEGER
    );
    CREATE TABLE IF NOT EXISTS intentos_cotizacion (
      clave TEXT PRIMARY KEY, huella TEXT NOT NULL, folio TEXT NOT NULL REFERENCES solicitudes_arriendo(id)
    );
    CREATE TABLE IF NOT EXISTS enlaces_comprobante (
      token_hash TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos_mercado(id), expira INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sesiones_comprobante (
      token_hash TEXT PRIMARY KEY, pedido_id TEXT NOT NULL REFERENCES pedidos_mercado(id), expira INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS compradores_invitados (
      correo TEXT PRIMARY KEY COLLATE NOCASE, usuario_id INTEGER NOT NULL UNIQUE REFERENCES usuarios(id)
    );
  `);
  db.prepare('INSERT OR IGNORE INTO clave_cotizaciones_invitado VALUES(1,?)').run(randomBytes(32));
  const guestColumns = new Set(db.prepare('PRAGMA table_info(cotizaciones_invitado)').all().map(column=>column.name));
  for (const [column, definition] of Object.entries({calle:"TEXT NOT NULL DEFAULT ''",numero:"TEXT NOT NULL DEFAULT ''",cargo_entrega:'INTEGER NOT NULL DEFAULT 0',cuenta_id:'INTEGER REFERENCES usuarios(id) ON DELETE SET NULL'})) {
    if (!guestColumns.has(column)) db.exec(`ALTER TABLE cotizaciones_invitado ADD COLUMN ${column} ${definition}`);
  }
  companies.init(db);
  const requestColumns = new Set(db.prepare('PRAGMA table_info(solicitudes_arriendo)').all().map(column => column.name));
  for (const [column, definition] of Object.entries({
    tipo:"TEXT NOT NULL DEFAULT 'arriendo'", cotizacion_total:'INTEGER', cotizacion_vence:'INTEGER',
    cotizacion_version:'INTEGER NOT NULL DEFAULT 0', pedido_id:'TEXT REFERENCES pedidos_mercado(id)',
    empresa_id:'INTEGER REFERENCES empresas_mercado(id)', tipo_entrega:"TEXT NOT NULL DEFAULT 'retiro_sucursal'"
  })) {
    if (!requestColumns.has(column)) db.exec(`ALTER TABLE solicitudes_arriendo ADD COLUMN ${column} ${definition}`);
  }
  if (!requestColumns.has('empresa_id')) db.exec('UPDATE solicitudes_arriendo SET empresa_id=(SELECT empresa_id FROM publicaciones WHERE id=publicacion_id)');
  const columns = db.prepare('PRAGMA table_info(publicaciones)').all();
  if (!columns.some(column => column.name === 'revision_pendiente')) {
    db.exec("ALTER TABLE publicaciones ADD COLUMN revision_pendiente INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some(column => column.name === 'tarifa_usd')) {
    db.exec("ALTER TABLE publicaciones ADD COLUMN tarifa_usd INTEGER NOT NULL DEFAULT 0");
  }
  if (!columns.some(column => column.name === 'referencia_tarifa')) {
    db.exec("ALTER TABLE publicaciones ADD COLUMN referencia_tarifa INTEGER NOT NULL DEFAULT 0");
  }
  if (!db.prepare('PRAGMA table_info(publicaciones)').all().some(column => column.name === 'arrendado')) {
    db.exec('ALTER TABLE publicaciones ADD COLUMN arrendado INTEGER NOT NULL DEFAULT 0');
  }
  const listingColumns = new Set(columns.map(column => column.name));
  if (!listingColumns.has('foto_es_referencial')) db.exec('ALTER TABLE publicaciones ADD COLUMN foto_es_referencial INTEGER');
  if (!listingColumns.has('foto_credito')) db.exec('ALTER TABLE publicaciones ADD COLUMN foto_credito TEXT');
  const orderColumns = new Set(db.prepare('PRAGMA table_info(pedidos_mercado)').all().map(column => column.name));
  if (!orderColumns.has('entrega')) {
    db.exec("ALTER TABLE pedidos_mercado ADD COLUMN entrega TEXT NOT NULL DEFAULT 'pendiente'");
  }
  if (!orderColumns.has('oferta_id')) db.exec('ALTER TABLE pedidos_mercado ADD COLUMN oferta_id TEXT REFERENCES ofertas_mercado(id)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ix_pedido_oferta ON pedidos_mercado(oferta_id) WHERE oferta_id IS NOT NULL');
  notices.init(db);
}

function atomic(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function text(value, label, max, min = 1) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length < min || clean.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(clean)) {
    throw fail(400, `Revise ${label}. Debe tener entre ${min} y ${max} caracteres.`);
  }
  return clean;
}
function number(value, label, min, max) {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || number > max) throw fail(400, `Revise ${label}. Ingrese un entero entre ${min} y ${max}.`);
  return number;
}
function option(value, choices, label) {
  if (!choices.includes(value)) throw fail(400, 'Seleccione ' + label + ' de la lista.');
  return value;
}
function flag(value) { return Number([true, 1, '1', 'true', 'on'].includes(value)); }
function picture(category, fuel) {
  if (['Moto','Scooter','Bicicleta','Bicicleta eléctrica'].includes(category)) return 'moto';
  if (fuel === 'Eléctrico') return 'electrico';
  if (['SUV','Crossover','Todoterreno 4x4'].includes(category)) return 'suv';
  if (['Camioneta','Camión ligero','Camión pesado'].includes(category)) return 'camioneta';
  if (['Van de pasajeros','Minibús','Bus','Furgón de carga','Motorhome','Vehículo accesible'].includes(category)) return 'van';
  return 'compacto';
}

const listingSelect = `SELECT p.*, u.nombre AS vendedor, e.razon_social AS empresa_nombre,
    (p.empresa_id IS NULL OR e.activo=1) AS catalogo_activo,
    f.actualizado AS foto_actualizada,
    EXISTS(SELECT 1 FROM pedidos_mercado o WHERE o.publicacion_id=p.id AND o.tipo='venta' AND o.folio IS NOT NULL) AS retirado
    FROM publicaciones p JOIN usuarios u ON u.id=p.vendedor_id LEFT JOIN empresas_mercado e ON e.id=p.empresa_id LEFT JOIN fotos_mercado f ON f.publicacion_id=p.id`;
function dbListing(db, id) {
  return db.prepare(listingSelect + ' WHERE p.id=?').get(id);
}
function viewListing(row, owner = false) {
  const { patente, catalogo_activo, foto_actualizada, foto_es_referencial, foto_credito, ...publicFields } = row;
  const copy = vehicleCopy(row);
  const foto = foto_actualizada ? '/fotos-renta/' + row.id + '?v=' + foto_actualizada : '/mercado/' + row.foto_ejemplo + '.jpg';
  const foto_referencial = !foto_actualizada || Boolean(foto_es_referencial ?? copy.referential);
  return { ...publicFields, descripcion:copy.description, referencia_tarifa:0, foto, foto_referencial,
    foto_credito:foto_referencial && foto_actualizada ? (foto_credito ?? copy.credit) : '',
    vendedor:owner ? row.vendedor : 'Rental MVV', ...(owner ? { patente } : {}) };
}
function ensureAdmin(user) {
  if (user?.rol !== 'admin') throw fail(403, 'Esta función está reservada al administrador.');
}
function ownerOf(db, user, id) {
  ensureAdmin(user);
  const listing = dbListing(db, id);
  if (!listing) throw fail(404, 'La publicación no está disponible.');
  return listing;
}
function saveListing(db, user, b, id) {
  ensureAdmin(user);
  const previous = id ? ownerOf(db, user, id) : null;
  if (previous?.retirado) throw fail(409, 'Este vehículo ya fue vendido y se conserva en el historial.');
  const marca = text(b.marca, 'la marca', 40);
  const modelo = text(b.modelo, 'el modelo', 60);
  const patente = text(b.patente ?? previous?.patente ?? '', 'la patente', 10, 0).replace(/[ -]/g, '').toUpperCase();
  if (patente && !/^[A-Z0-9]{3,8}$/.test(patente)) throw fail(400, 'Ingrese una patente válida, sin puntos ni caracteres especiales.');
  const categoria = option(b.categoria, categories, 'una categoría');
  const comuna = text(b.comuna, 'la comuna o ciudad de entrega', 65, 2);
  const transmision = option(b.transmision, ['Manual','Automática','Semiautomática','No aplica','Por confirmar'], 'una transmisión');
  const combustible = option(b.combustible, ['Bencina','Gasolina','Diésel','Híbrido','Eléctrico','Gas','No aplica','Por confirmar'], 'el tipo de energía');
  const renta = flag(b.renta), venta = flag(b.venta);
  const arrendado = renta ? flag(b.arrendado ?? previous?.arrendado) : 0;
  if (!renta && !venta) throw fail(400, 'Elija si ofrecerá el vehículo para arriendo, venta o ambos.');
  const tarifa = renta ? number(b.tarifa, 'la tarifa diaria en CLP', arrendado ? 0 : 500, 3_000_000) : 0;
  const usd = renta ? number(b.tarifa_usd ?? previous?.tarifa_usd ?? 0, 'la tarifa informativa en USD', 0, 100_000) : 0;
  const precio = venta ? number(b.precio, 'el precio de venta', 1000, 500_000_000) : 0;
  const garantia = renta ? number(b.garantia ?? 0, 'la garantía', 0, 5_000_000) : 0;
  const kilometros = renta ? number(b.kilometros ?? 0, 'el kilometraje por día', 0, 3000) : 0;
  const foto = b.foto_ejemplo ? option(b.foto_ejemplo, photos, 'una fotografía referencial') : picture(categoria, combustible);
  const vendedor = previous?.vendedor_id ?? user.id;
  const rawEmpresa = b.empresa_id ?? previous?.empresa_id ?? null;
  const empresa = rawEmpresa ? number(rawEmpresa, 'la empresa', 1, 1_000_000_000) : null;
  if (empresa && empresa !== previous?.empresa_id && !db.prepare('SELECT 1 FROM empresas_mercado WHERE id=? AND activo=1').get(empresa)) {
    throw fail(400, 'Seleccione una empresa activa.');
  }
  const rawDescription = text(b.descripcion ?? '', 'la descripción', 1600, 0);
  const previousCopy = previous && vehicleCopy(previous);
  const referential = b.foto_referencial === undefined ? previous?.foto_es_referencial ?? null : flag(b.foto_referencial);
  const credit = b.foto_credito === undefined
    ? previous?.foto_credito ?? previousCopy?.credit ?? null
    : text(b.foto_credito, 'los créditos de la foto', 1000, 0);
  const values = [empresa, patente, marca, modelo, number(b.anio, 'el año', 1900, new Date().getFullYear() + 2),
    categoria, comuna, transmision, combustible, number(b.asientos ?? 1, 'los asientos', 0, 90),
    rawDescription, foto, renta, venta, tarifa, usd, 0, precio, garantia, kilometros, flag(b.publicado)];
  return atomic(db, () => {
    if (patente && db.prepare('SELECT 1 FROM publicaciones WHERE patente=? AND id<>?').get(patente, id ?? 0)) {
      throw fail(409, 'Ya hay una publicación para esa patente.');
    }
    const now = Date.now();
    if (id) {
      db.prepare(`UPDATE publicaciones SET empresa_id=?,patente=?,marca=?,modelo=?,anio=?,categoria=?,comuna=?,transmision=?,combustible=?,
        asientos=?,descripcion=?,foto_ejemplo=?,renta=?,venta=?,tarifa=?,tarifa_usd=?,referencia_tarifa=?,precio=?,garantia=?,kilometros=?,publicado=?,actualizado=? WHERE id=?`)
        .run(...values, now, id);
    } else {
      id = Number(db.prepare(`INSERT INTO publicaciones(vendedor_id,empresa_id,patente,marca,modelo,anio,categoria,comuna,transmision,combustible,
        asientos,descripcion,foto_ejemplo,renta,venta,tarifa,tarifa_usd,referencia_tarifa,precio,garantia,kilometros,publicado,creado,actualizado)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(vendedor, ...values, now, now).lastInsertRowid);
    }
    db.prepare('UPDATE publicaciones SET revision_pendiente=0, arrendado=?, foto_es_referencial=?, foto_credito=? WHERE id=?')
      .run(arrendado,referential,credit,id);
    auth.log(db, user, previous ? 'Editó publicación comercial' : 'Creó publicación comercial', String(id));
    return viewListing(dbListing(db, id), true);
  });
}

function dates(from, to) {
  const parse = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
    const ms = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? ms : NaN;
  };
  const days = (parse(to) - parse(from)) / ONE_DAY;
  if (!Number.isInteger(days) || days < 1 || days > 90 || from < today() ||
      parse(from) - parse(today()) > 365 * ONE_DAY) {
    throw fail(400, 'Seleccione fechas vigentes de retiro y devolución. El arriendo debe durar entre 1 y 90 días.');
  }
  return { from, to, days };
}

function busy(db, id, type, from, to, ignore = '') {
  if (db.prepare('SELECT arrendado FROM publicaciones WHERE id=?').get(id)?.arrendado) return true;
  return !!db.prepare(`SELECT 1 FROM pedidos_mercado
    WHERE publicacion_id=? AND id<>?
    AND (estado='pagada' OR (estado='reembolsada' AND folio IS NOT NULL) OR (estado IN ('reservada','pago_pendiente','rechazada') AND vence>?))
    AND (tipo='venta' OR (?='venta' AND (hasta>? OR entrega='entregado'))
      OR (desde<date(?,?) AND hasta>date(?,?)))
    LIMIT 1`).get(id, ignore, Date.now(), type, today(), to ?? '', '+' + preparationDays + ' days', from ?? '', '-' + preparationDays + ' days');
}

function catalog(db, query) {
  if (query.tipo) option(query.tipo, ['arriendo','venta'], 'una operación');
  if (query.tipo !== 'venta' && query.comuna) coveredCommune(query.comuna);
  const period = query.tipo !== 'venta' && (query.desde || query.hasta) ? dates(query.desde, query.hasta) : null;
  const search = searchable(text(query.q ?? '', 'la búsqueda', 80, 0));
  const published = db.prepare(`SELECT * FROM (${listingSelect}) AS p
    WHERE p.publicado=1 AND p.catalogo_activo=1 AND p.retirado=0 ORDER BY p.id DESC LIMIT 300`).all();
  const visible = published.filter(row => {
    if (query.categoria && row.categoria !== query.categoria) return false;
    if (query.empresa && String(row.empresa_id || '') !== String(query.empresa)) return false;
    if (search && !searchable([row.marca,row.modelo,row.categoria].join(' ')).includes(search)) return false;
    if (query.tipo === 'venta') return row.venta && !busy(db, row.id, 'venta');
    if (query.tipo === 'arriendo' && !row.renta) return false;
    if (row.arrendado) return !period;
    if (period) return row.renta && !busy(db, row.id, 'arriendo', period.from, period.to);
    if (query.tipo !== 'arriendo') return true;
    const start = today();
    const tomorrow = new Date(Date.parse(start + 'T00:00Z') + ONE_DAY).toISOString().slice(0,10);
    return !busy(db, row.id, 'arriendo', start, tomorrow);
  });
  const distinct = new Map();
  const price = row => query.tipo === 'venta' ? row.precio : row.tarifa;
  const quotable = row => !row.arrendado && price(row) > 0;
  for (const row of visible) {
    const { key:family, label } = listingFamily(row);
    const key = row.arrendado ? 'arrendado:' + row.id : searchable(row.marca).replace(/[^a-z0-9]/g,'') + ':' + family;
    if (!distinct.has(key)) distinct.set(key,{ rows:[], label });
    distinct.get(key).rows.push(row);
  }
  const grouped = [...distinct.values()].map(({rows,label}) => {
    rows.sort((a,b) => Number(quotable(b))-Number(quotable(a)) || price(a)-price(b) || b.anio-a.anio || a.id-b.id);
    return { ...viewListing(rows[0]), nombre_catalogo:rows.length > 1 && label ? label : '',
      unidades_disponibles:rows.filter(quotable).length, opciones:rows.map(row => ({ id:row.id, modelo:row.modelo, anio:row.anio, arrendado:row.arrendado,
        empresa:row.empresa_nombre, valor:price(row) })) };
  }).sort((a,b) => a.arrendado - b.arrendado);
  return { vehiculos: grouped, categorias: categories,
    comunas,
    cotizacion_directa:true, entrega_arriendo:entregaArriendo,
    hay_venta: published.some(row => row.venta && !busy(db,row.id,'venta')),
    empresas: [...new Map(published.filter(row=>row.empresa_id && row.empresa_nombre).map(row=>[row.empresa_id,{id:row.empresa_id,nombre:row.empresa_nombre}])).values()],
    proveedores: payments.available().map(id => ({ id, nombre: payments.gateways[id] })), modo: payments.mode, hoy: today() };
}

function coveredCommune(value) {
  if (!comunas.includes(value)) throw fail(400,'Seleccione una comuna de la Región Metropolitana incluida en la cobertura.');
  return value;
}

function publicListing(db, id) {
  const row = dbListing(db, id);
  if (!row?.publicado || !row.catalogo_activo || row.retirado) throw fail(404, 'La publicación ya no está disponible.');
  return { ...viewListing(row), entrega_arriendo:entregaArriendo };
}

function customerDetails(body) {
  const fields = [
    ['nombre', nombrePedido, 'Ingresa tu nombre completo. Usa letras, espacios, apóstrofos o guiones.'],
    ['telefono', telefonoPedido, 'Ingresa un teléfono de 8 a 15 dígitos o un número internacional válido.']
  ];
  return Object.fromEntries(fields.map(([field, validate, message]) => {
    const input = validate(body[field]);
    if (!input) throw Object.assign(fail(400,message), { codigo:'PEDIDO_' + field.toUpperCase() });
    return [field,input];
  }));
}

function listingAvailability(db,id,query) {
  const listing = publicListing(db,id);
  const type = option(query.tipo,['arriendo','venta'],'la operación');
  const { from,to } = type === 'arriendo' ? dates(query.desde,query.hasta) : {};
  return { disponible:!!(type === 'arriendo' ? listing.renta && listing.tarifa : listing.venta && listing.precio) &&
    !busy(db,id,type,from,to) };
}

async function requestRental(db, user, body) {
  if (user.rol !== 'lector' || !user.email_verificado || !validEmail(user.email)) {
    throw fail(403, 'Inicie sesión como Cliente con un correo verificado para solicitar una cotización.');
  }
  const customer = customerDetails(body);
  return quoteGuest(db, {...body,...customer,email:user.email,tipo:body.tipo ?? 'arriendo',
    tipo_entrega:body.tipo_entrega ?? 'retiro_sucursal'},user);
}

function requestDetails(row) {
  const day = value => value.split('-').reverse().join('-');
  return [['Folio',row.id],['Vehículo',row.vehiculo],['Operación',row.tipo === 'arriendo' ? 'Arriendo' : 'Compra'],
    ['Comuna',row.comuna], ['Entrega',entregas[row.tipo_entrega] || entregas.retiro_sucursal],
    ...(row.tipo === 'arriendo' ? [['Retiro',day(row.desde)],['Devolución',day(row.hasta)]] : [])];
}

function quoteFor(db,user,id) {
  const row = db.prepare('SELECT * FROM solicitudes_arriendo WHERE id=?' + requestScope(user))
    .get(...(user.rol === 'admin' ? [id] : [id,user.id,user.id]));
  if (!row) throw fail(404,'La solicitud no está disponible en su cuenta.');
  return row;
}

function requestScope(user) {
  return user.rol === 'admin' ? '' : ' AND (cliente_id=? OR id IN (SELECT folio FROM cotizaciones_invitado WHERE cuenta_id=?))';
}

function currentOffer(db,row) {
  return db.prepare('SELECT * FROM ofertas_mercado WHERE solicitud_id=? AND version=?').get(row.id,row.cotizacion_version);
}

function guestCode(db, folio, version) {
  const { secreto } = db.prepare('SELECT secreto FROM clave_cotizaciones_invitado WHERE id=1').get();
  return createHmac('sha256',secreto).update(`${folio}:${version}`).digest('base64url');
}

function rentalDelivery(tipo, comuna, entrega, body) {
  if (tipo !== 'arriendo') return { calle:'',numero:'',cargo_entrega:0 };
  if (entrega === 'retiro_sucursal') {
    if (comuna !== entregaArriendo.sucursal) throw fail(400,'El retiro en sucursal está disponible solo en Vitacura.');
    return { calle:'',numero:'',cargo_entrega:0 };
  }
  const calle = text(body.calle,'la calle de entrega',100,2);
  const numero = text(body.numero,'el número de la dirección',12,1);
  if (!/^\d{1,8}(?:[ -]?[A-Za-z])?$/.test(numero) || !/[1-9]/.test(numero)) throw fail(400,'Ingrese un número de dirección válido, por ejemplo 123 o 123 A.');
  return {calle, numero:numero.toUpperCase(), cargo_entrega:entregaArriendo.domicilio_clp};
}

async function quoteGuest(db, body, account) {
  if (!mail.configured) throw fail(503,'El envío de cotizaciones no está disponible temporalmente.');
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!validEmail(email)) throw fail(400,'Ingrese un correo válido para recibir la cotización.');
  const id = number(body.publicacion_id,'el vehículo',1,Number.MAX_SAFE_INTEGER);
  const tipo = option(body.tipo,['arriendo','venta'],'la operación');
  const comuna = coveredCommune(body.comuna);
  const entrega = option(body.tipo_entrega,Object.keys(entregas),'el tipo de entrega');
  const {calle,numero,cargo_entrega} = rentalDelivery(tipo,comuna,entrega,body);
  const fromValue = tipo === 'arriendo' ? body.desde : '';
  const toValue = tipo === 'arriendo' ? body.hasta : '';
  const key = body.intento ?? null;
  if (key !== null && (typeof key !== 'string' || !/^[a-f0-9]{32}$/.test(key))) throw fail(400,'El identificador del intento no es válido.');
  const fingerprint = createHash('sha256').update(JSON.stringify([account?.id,email,id,tipo,comuna,entrega,calle,numero,fromValue,toValue])).digest('hex');
  const folio = atomic(db, () => {
    const attempted = key && db.prepare(`SELECT i.huella,i.folio,s.cotizacion_vence
      FROM intentos_cotizacion i JOIN solicitudes_arriendo s ON s.id=i.folio WHERE i.clave=?`).get(key);
    if (attempted) {
      if (attempted.huella !== fingerprint) throw fail(409,'Los datos cambiaron. Envía la cotización con un nuevo intento.');
      if (attempted.cotizacion_vence <= Date.now()) {
        throw Object.assign(fail(409,'La cotización venció. Vuelve a pulsar el botón para cotizar con la tarifa vigente.'), { codigo:'COTIZACION_VENCIDA' });
      }
      return attempted.folio;
    }
    const now = Date.now();
    const { from,to,days } = tipo === 'arriendo' ? dates(fromValue,toValue) : {from:'',to:'',days:1};
    const listing = publicListing(db,id);
    if (!(tipo === 'arriendo' ? listing.renta : listing.venta) || busy(db,id,tipo,from,to)) throw fail(409,'El vehículo ya no está disponible para esta cotización.');
    const tarifa = number(tipo === 'arriendo' ? listing.tarifa * days : listing.precio,'el precio del vehículo',1000,500_000_000);
    const total = number(tarifa + cargo_entrega,'el total en pesos chilenos',1000,500_000_000);
    const garantia = tipo === 'arriendo' ? listing.garantia : 0;
    const prior = db.prepare(`SELECT s.id FROM cotizaciones_invitado g JOIN solicitudes_arriendo s ON s.id=g.folio
      JOIN ofertas_mercado o ON o.solicitud_id=s.id AND o.version=g.version
      WHERE s.correo=? AND s.publicacion_id=? AND s.comuna=? AND s.desde=? AND s.hasta=? AND o.tipo_entrega=?
      AND g.calle=? AND g.numero=? AND g.cargo_entrega=?
      AND s.tipo=? AND g.cuenta_id IS ? AND o.total=? AND o.garantia=? AND o.vence>? AND g.utilizada IS NULL LIMIT 1`)
      .get(email,id,comuna,from,to,entrega,calle,numero,cargo_entrega,tipo,account?.id ?? null,total,garantia,now);
    const remember = folio => {
      if (key) db.prepare('INSERT INTO intentos_cotizacion VALUES(?,?,?)').run(key,fingerprint,folio);
      return folio;
    };
    if (prior) return remember(prior.id);
    const pendingId = Number(db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,activo) VALUES(?,'Cotización sin cuenta','lector','',0)")
      .run('invitado-'+randomBytes(12).toString('hex')).lastInsertRowid);
    const folio = 'SA-' + randomBytes(12).toString('hex');
    const vence = now + 48*60*60_000;
    db.prepare(`INSERT INTO solicitudes_arriendo
      (id,publicacion_id,cliente_id,vendedor_id,vehiculo,nombre,correo,telefono,comuna,desde,hasta,creado,tipo,empresa_id,tipo_entrega,cotizacion_total,cotizacion_vence,cotizacion_version)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
      .run(folio,id,pendingId,listing.vendedor_id,listing.marca+' '+listing.modelo,account ? body.nombre : '',email,account ? body.telefono : '',comuna,from,to,now,tipo,listing.empresa_id || null,entrega,total,vence);
    db.prepare(`INSERT INTO ofertas_mercado VALUES(?,?,1,?,?,?,?,?,?,?,'',0,?,?,?)`)
      .run('OF-'+randomBytes(12).toString('hex'),folio,id,tipo,comuna,from,to,entrega,total,garantia,vence,now);
    db.prepare('INSERT INTO cotizaciones_invitado(folio,version,calle,numero,cargo_entrega,cuenta_id) VALUES(?,1,?,?,?,?)')
      .run(folio,calle,numero,cargo_entrega,account?.id ?? null);
    notices.enqueue(db,folio,'cotizacion',1);
    return remember(folio);
  });
  const timeout = new AbortController();
  try {
    await Promise.race([
      requestDispatcher(db).deliver({folio,kind:'cotizacion',version:1}),
      delay(7000, undefined, { signal:timeout.signal, ref:false })
    ]);
  } finally { timeout.abort(); }
  return { id:folio, correo_enviado:notices.statuses(db,folio,1).some(row=>row.tipo==='cotizacion' && row.estado==='enviada') };
}

function guestOffer(db, body) {
  const token = typeof body.token === 'string' && /^(SA-[a-f0-9]{24})\.([\w-]{43})$/.exec(body.token);
  const guest = token && db.prepare('SELECT * FROM cotizaciones_invitado WHERE folio=?').get(token[1]);
  if (!guest || !timingSafeEqual(Buffer.from(token[2]),Buffer.from(guestCode(db,guest.folio,guest.version)))) throw fail(404,'El enlace de cotización no es válido.');
  const row = db.prepare('SELECT * FROM solicitudes_arriendo WHERE id=?').get(guest.folio);
  const offer = currentOffer(db,row);
  if (guest.utilizada) throw fail(409,'El enlace ya fue utilizado. Consulte el pedido desde la misma sesión.');
  if (!offer || offer.version !== guest.version || offer.vence <= Date.now()) throw fail(409,'La cotización venció. Solicite una nueva desde la ficha del vehículo.');
  return { row,offer,delivery:{calle:guest.calle,numero:guest.numero,cargo_entrega:guest.cargo_entrega} };
}

function guestQuoteView(db, body) {
  const { row,offer,delivery } = guestOffer(db,body);
  return { vehiculo:row.vehiculo, folio:row.id, oferta:{...offer,...delivery},
    proveedores:payments.available().map(id=>({id,nombre:payments.gateways[id]})), modo:payments.mode };
}

function confirmGuest(db, current, body) {
  const { nombre,telefono } = customerDetails(body);
  return atomic(db, () => {
    const { row,offer } = guestOffer(db,body);
    const saved = db.prepare('SELECT usuario_id FROM compradores_invitados WHERE correo=?').get(row.correo);
    const same = current?.rol === 'lector' && (current.id === saved?.usuario_id || (current.email_verificado && current.email?.toLowerCase() === row.correo));
    if (current && !same) throw fail(403,'Cierre la sesión actual para confirmar esta cotización.');
    let id = same ? current.id : saved?.usuario_id;
    if (!id) {
      id = row.cliente_id;
      db.prepare("UPDATE usuarios SET nombre=?,password_hash='invitado-mercado',email_verificado=1,activo=1 WHERE id=?").run(nombre,id);
      db.prepare('INSERT INTO compradores_invitados VALUES(?,?)').run(row.correo,id);
    }
    if (!same && !db.prepare("SELECT id FROM usuarios WHERE id=? AND activo=1 AND rol='lector'").get(id)) throw fail(403,'La compra no está disponible para este acceso. Contacte a Rental MVV.');
    const order = createOrder(db,{id,rol:'lector'},row,offer);
    // Si ya hay una solicitud para las mismas fechas, el pedido identifica al comprador.
    const buyerForRequest = db.prepare('SELECT 1 FROM solicitudes_arriendo WHERE cliente_id=? AND publicacion_id=? AND comuna=? AND desde=? AND hasta=? AND id<>?')
      .get(id,row.publicacion_id,row.comuna,row.desde,row.hasta,row.id) ? row.cliente_id : id;
    db.prepare('UPDATE solicitudes_arriendo SET cliente_id=?,nombre=?,telefono=?,pedido_id=? WHERE id=?').run(buyerForRequest,nombre,telefono,order.id,row.id);
    if (buyerForRequest !== row.cliente_id) db.prepare("DELETE FROM usuarios WHERE id=? AND activo=0 AND password_hash='' AND usuario LIKE 'invitado-%'").run(row.cliente_id);
    db.prepare('UPDATE cotizaciones_invitado SET utilizada=? WHERE folio=?').run(Date.now(),row.id);
    return { pedido:order, cookie:same ? undefined : auth.crearSesion(db,id).cookie };
  });
}

function requestDispatcher(db) {
  return notices.createDispatcher(db, ({folio,kind,version}) => {
    const row = db.prepare('SELECT * FROM solicitudes_arriendo WHERE id=?').get(folio);
    if (!row) return null;
    if (kind === 'pago_confirmado') {
      const order = row.pedido_id && rawOrder(db,row.pedido_id);
      if (!order?.folio || order.estado !== 'pagada' || !validEmail(row.correo)) return null;
      return { to:row.correo,data:{ pedido:order.id, detalles:[
        ['Pedido',order.id],['Comprobante',order.folio],['Vehículo',order.vehiculo],['Monto pagado en CLP',clp.format(order.total)]
      ] } };
    }
    const account = db.prepare('SELECT email FROM usuarios WHERE id=? AND activo=1 AND email_verificado=1').get(row.cliente_id);
    const offer = kind === 'cotizacion' ? currentOffer(db,row) : null;
    if (kind === 'cotizacion' && (!offer || offer.version !== version || offer.vence <= Date.now())) return null;
    const detalles = requestDetails(offer ? {...row,tipo_entrega:offer.tipo_entrega} : row);
    const guest = offer && db.prepare('SELECT version,utilizada,calle,numero,cargo_entrega FROM cotizaciones_invitado WHERE folio=?').get(folio);
    if (guest && (guest.version !== version || guest.utilizada)) return null;
    let to = guest ? row.correo : account?.email;
    if (kind === 'solicitud_empresa') {
      const company = row.empresa_id && db.prepare('SELECT email FROM empresas_mercado WHERE id=? AND vendedor_id=? AND activo=1').get(row.empresa_id,row.vendedor_id);
      if (row.empresa_id && !company) throw fail(409,'La empresa original debe estar activa para enviar el aviso.');
      to = company?.email || contact;
      detalles.push(['Cliente',row.nombre],['Correo',account?.email || 'No verificado'],['Teléfono',row.telefono]);
    }
    if (offer) {
      const money = value => new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' }).format(value);
      const expiry = new Intl.DateTimeFormat('es-CL',{ dateStyle:'long',timeStyle:'short',timeZone:'America/Santiago' }).format(offer.vence);
      if (guest && offer.tipo === 'arriendo') {
        const days = (Date.parse(offer.hasta) - Date.parse(offer.desde)) / ONE_DAY;
        detalles.push(['Días de arriendo',days],['Tarifa por día',money((offer.total - guest.cargo_entrega) / days)]);
        if (guest.cargo_entrega) detalles.push(['Dirección de entrega',`${guest.calle} ${guest.numero}`],['Cargo por entrega a domicilio',money(guest.cargo_entrega)]);
      }
      detalles.push(['Oferta',offer.id],['Total en CLP',money(offer.total)],['Extras incluidos',offer.extras || 'Sin extras'],
        ['Importe de extras incluido',money(offer.extras_total)],['Garantía separada',money(offer.garantia)],['Vigencia (hora de Santiago)',expiry]);
    }
    if (!validEmail(to)) throw fail(409,'El aviso requiere un destinatario habilitado.');
    return { to,data:{folio,detalles,...(guest ? { enlace_invitado:folio+'.'+guestCode(db,folio,version) } : {})} };
  });
}

function notificationFailures(db,user) {
  if (user.rol !== 'admin') throw fail(403,'Solo el administrador puede revisar avisos fallidos.');
  return notices.failures(db);
}

async function retryNotification(db,user,id,body) {
  ensureAdmin(user);
  const row = quoteFor(db,user,id);
  if (body.tipo === 'cotizacion' && body.version !== row.cotizacion_version) throw fail(409,'Solo puede reenviar la versión vigente.');
  const notice = notices.manualRetry(db,id,body.tipo,body.version);
  await requestDispatcher(db).deliver({folio:id,kind:notice.tipo,version:notice.version});
  return notices.statuses(db,id,row.cotizacion_version).find(item=>item.tipo===notice.tipo);
}

function quoteView(db,user,row) {
  const { cliente_id,vendedor_id,publicacion_id,empresa_id,...view } = row;
  const order = row.pedido_id && rawOrder(db,row.pedido_id);
  const offer = currentOffer(db,row);
  const delivery = offer && db.prepare('SELECT calle,numero,cargo_entrega FROM cotizaciones_invitado WHERE folio=?').get(row.id);
  return { ...view, oferta:offer ? {...offer,...delivery} : null, ...(user.rol === 'admin' ? { notificaciones:notices.statuses(db,row.id,row.cotizacion_version) } : {}),
    puede_pagar:!!offer && offer.vence > Date.now() && payments.available().length > 0,
    pedido_estado:order ? orderView(order,user).estado : null };
}

function rentalRequests(db, user, id) {
  if (id) return quoteView(db,user,quoteFor(db,user,id));
  return db.prepare('SELECT * FROM solicitudes_arriendo WHERE 1=1' + requestScope(user) + ' ORDER BY creado DESC LIMIT 150')
    .all(...(user.rol === 'admin' ? [] : [user.id,user.id])).map(row=>quoteView(db,user,row));
}

async function issueQuote(db,user,id,body) {
  ensureAdmin(user);
  if (!mail.configured) throw fail(503,'El correo está temporalmente deshabilitado.');
  const total = number(body.total,'el total de la cotización en pesos chilenos',1000,500_000_000);
  const extras = text(body.extras ?? '', 'el detalle de extras', 450, 0);
  const extrasTotal = number(body.extras_total ?? 0, 'el total incluido de extras', 0, total);
  if (extrasTotal && !extras) throw fail(400,'Describa los extras incluidos en el total.');
  const guarantee = number(body.garantia ?? 0, 'la garantía separada en pesos chilenos', 0, 5_000_000);
  const row = atomic(db, () => {
    const quote = quoteFor(db,user,id);
    if (db.prepare('SELECT 1 FROM cotizaciones_invitado WHERE folio=?').get(id)) throw fail(409,'Esta oferta se emitió con la tarifa oficial y no admite cambios.');
    const existing = currentOffer(db,quote);
    const prior = quote.pedido_id && rawOrder(db,quote.pedido_id);
    if (prior && !['cancelada','vencida'].includes(orderView(prior,user).estado)) {
      throw fail(409,'La cotización ya tiene un pedido vigente o confirmado.');
    }
    if (quote.tipo === 'arriendo') dates(quote.desde,quote.hasta);
    coveredCommune(quote.comuna);
    const listing = publicListing(db,quote.publicacion_id);
    if (quote.empresa_id !== (listing.empresa_id || null) || quote.vendedor_id !== listing.vendedor_id) {
      throw fail(409,'La unidad cambió de empresa. El cliente debe solicitar otra cotización.');
    }
    if (!(quote.tipo === 'arriendo' ? listing.renta : listing.venta) || busy(db,listing.id,quote.tipo,quote.desde,quote.hasta)) throw fail(409,'El vehículo ya no está disponible para esta cotización.');
    const deadline = Date.now()+48*60*60_000;
    const delivery = option(body.tipo_entrega ?? quote.tipo_entrega,Object.keys(entregas),'el tipo de entrega');
    if (existing && !quote.pedido_id && existing.vence > Date.now() && existing.total === total && existing.extras === extras &&
        existing.extras_total === extrasTotal && existing.garantia === guarantee && existing.tipo_entrega === delivery) return quote;
    if (body.version !== undefined && body.version !== quote.cotizacion_version) {
      throw fail(409,'La cotización cambió. Recargue la solicitud antes de modificarla.');
    }
    db.prepare(`INSERT INTO ofertas_mercado (id,solicitud_id,version,publicacion_id,tipo,comuna,desde,hasta,tipo_entrega,total,extras,extras_total,garantia,vence,emitida)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('OF-'+randomBytes(12).toString('hex'),quote.id,quote.cotizacion_version+1,
        quote.publicacion_id,quote.tipo,quote.comuna,quote.desde,quote.hasta,delivery,total,extras,extrasTotal,guarantee,deadline,Date.now());
    db.prepare('UPDATE solicitudes_arriendo SET cotizacion_total=?,cotizacion_vence=?,cotizacion_version=cotizacion_version+1,pedido_id=NULL WHERE id=?').run(total,deadline,id);
    notices.enqueue(db,id,'cotizacion',quote.cotizacion_version+1);
    return quoteFor(db,user,id);
  });
  await requestDispatcher(db).deliver({folio:id,kind:'cotizacion',version:row.cotizacion_version});
  const correo_enviado = notices.statuses(db,id,row.cotizacion_version).some(item=>item.tipo==='cotizacion'&&item.estado==='enviada');
  return { ...quoteView(db,user,row),correo_enviado };
}

function acceptQuote(db,user,id,body) {
  if (user.rol !== 'lector' || !user.email_verificado) throw fail(403,'Ingrese como Cliente con correo verificado.');
  return atomic(db, () => {
    const quote = quoteFor(db,user,id);
    const offer = currentOffer(db,quote);
    if (!offer) throw fail(409,'Solicite una cotización vigente desde el catálogo.');
    customerDetails(quote);
    if (offer.version !== body.version) throw fail(409,'La cotización cambió. Abra la versión vigente antes de confirmar.');
    if (quote.pedido_id && rawOrder(db,quote.pedido_id)?.oferta_id === offer.id) return getOrder(db,user,quote.pedido_id);
    if (offer.vence <= Date.now()) throw fail(409,'La cotización venció. Solicite un nuevo valor a la empresa.');
    const order = createOrder(db,user,quote,offer);
    db.prepare('UPDATE solicitudes_arriendo SET pedido_id=? WHERE id=?').run(order.id,id);
    db.prepare('UPDATE cotizaciones_invitado SET utilizada=? WHERE folio=?').run(Date.now(),id);
    return order;
  });
}

function createOrder(db, user, request, offer) {
  if (payments.available().length === 0) throw fail(503, 'Los pagos están en preparación. Por ahora puede consultar el catálogo.');
  const listingId = offer.publicacion_id;
  const type = offer.tipo;
  const period = type === 'arriendo' ? dates(offer.desde, offer.hasta) : { from:null, to:null, days:1 };
  const { from, to, days } = period;
  const id = 'CF-' + randomBytes(12).toString('hex');
  const listing = publicListing(db, listingId);
  if ((type === 'arriendo' && !listing.renta) || (type === 'venta' && !listing.venta)) throw fail(409, 'El vehículo no ofrece esa modalidad.');
  const commune = coveredCommune(offer.comuna);
  const now = Date.now();
  if (busy(db, listingId, type, from, to)) throw fail(409, 'El vehículo ya está reservado en las fechas indicadas o se está procesando su venta.');
  const open = db.prepare("SELECT COUNT(*) AS count FROM pedidos_mercado WHERE comprador_id=? AND vence>? AND estado IN ('reservada','pago_pendiente','rechazada')").get(user.id, now).count;
  if (open >= 4) throw fail(429, 'Ya tiene cuatro pedidos pendientes. Complete o cancele uno para continuar.');
  const cargoEntrega = db.prepare('SELECT cargo_entrega FROM cotizaciones_invitado WHERE folio=?').get(request.id)?.cargo_entrega || 0;
  db.prepare(`INSERT INTO pedidos_mercado(id,publicacion_id,vendedor_id,comprador_id,tipo,vehiculo,comuna,desde,hasta,dias,unitario,total,garantia,estado,creado,vence,oferta_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'reservada',?,?,?)`).run(id, listing.id, listing.vendedor_id, user.id, type,
    request.vehiculo, commune, from, to, days, Math.round((offer.total - cargoEntrega) / days), offer.total, offer.garantia, now, Math.min(now+hold,offer.vence),offer.id);
  return getOrder(db, user, id);
}

const orderSelect = `SELECT o.*, coalesce(nullif(request.nombre,''),buyer.nombre) AS comprador,seller.nombre AS vendedor,
  request.correo AS correo_comprador,request.telefono AS telefono_comprador,
  offer.solicitud_id,offer.tipo_entrega,offer.extras,offer.extras_total,guest.calle,guest.numero,guest.cargo_entrega,
  EXISTS(SELECT 1 FROM pedidos_mercado previo WHERE previo.publicacion_id=o.publicacion_id AND previo.id<>o.id
    AND previo.tipo='arriendo' AND previo.entrega='entregado' AND (o.tipo='venta' OR previo.desde<=o.desde)) AS unidad_fuera
  FROM pedidos_mercado o
  JOIN usuarios buyer ON buyer.id=o.comprador_id JOIN usuarios seller ON seller.id=o.vendedor_id
  LEFT JOIN ofertas_mercado offer ON offer.id=o.oferta_id
  LEFT JOIN solicitudes_arriendo request ON request.id=offer.solicitud_id
  LEFT JOIN cotizaciones_invitado guest ON guest.folio=offer.solicitud_id`;
const pending = ['reservada','pago_pendiente','rechazada'];
function rawOrder(db, id) { return db.prepare(orderSelect + ' WHERE o.id=?').get(id); }
function scopedOrder(db, user, id, buyerOnly = false) {
  const order = rawOrder(db, id);
  const allowed = order && (buyerOnly ? order.comprador_id === user.id : user.rol === 'admin' ||
    order.comprador_id === user.id);
  if (!allowed) throw fail(404, 'El pedido no está disponible en su cuenta.');
  return order;
}
function orderView(order, user) {
  const { checkout_url, checkout_token, checkout_inicio, comprador_id, vendedor_id, unidad_fuera, correo_comprador, telefono_comprador, ...data } = order;
  const open = pending.includes(data.estado) && data.vence > Date.now();
  if (!open && pending.includes(data.estado)) data.estado = 'vencida';
  const canManage = data.estado === 'pagada' && user.rol === 'admin';
  const canRecordReturn = user.rol === 'admin' && !!data.folio && data.tipo === 'arriendo' && data.entrega === 'entregado';
  const operationalReview = canManage && data.entrega === 'pendiente' && unidad_fuera && (data.tipo === 'venta' || data.desde <= today());
  return { ...data, ...(user.rol === 'admin' ? { correo_comprador,telefono_comprador } : {}), puede_pagar: comprador_id === user.id && !!data.oferta_id && open && payments.available().length > 0,
    puede_cancelar: comprador_id === user.id && open && (!checkout_inicio || payments.mode === 'demo'),
    revision_operativa:!!operationalReview,
    puede_entregar: canManage && data.entrega === 'pendiente' && !unidad_fuera,
    puede_devolver: canRecordReturn };
}
function getOrder(db, user, id) { return orderView(scopedOrder(db, user, id), user); }
function allOrders(db, user) {
  const scope = user.rol === 'admin' ? '' : ' WHERE o.comprador_id=?';
  return db.prepare(orderSelect + scope + ' ORDER BY o.creado DESC LIMIT 150').all(...(scope ? [user.id] : []))
    .map(order => orderView(order, user));
}

function operationsQueue(db,user) {
  ensureAdmin(user);
  return db.prepare(orderSelect + " WHERE (o.estado='pagada' AND o.entrega='pendiente') OR (o.folio IS NOT NULL AND o.tipo='arriendo' AND o.entrega='entregado') ORDER BY coalesce(o.desde,''),o.creado")
    .all().map(order => orderView(order,user));
}

function paymentCase(db, order, provider, transaction, reason) {
  const added = db.prepare(`INSERT OR IGNORE INTO casos_pagos_mercado(pedido_id,proveedor,transaccion,motivo,creado)
    VALUES (?,?,?,?,?)`).run(order.id,provider,transaction,reason,Date.now());
  if (added.changes) auth.log(db,null,'Caso de pago por revisar',order.id + ' · ' + reason);
}

function paymentCases(db,user) {
  if (user.rol !== 'admin') throw fail(403,'Solo el administrador puede revisar casos de pago.');
  recordExpiredCheckouts(db);
  return db.prepare(`SELECT c.id,c.pedido_id,c.proveedor,c.transaccion,c.motivo,c.creado,c.resuelto,c.resolucion,
    o.oferta_id,f.solicitud_id FROM casos_pagos_mercado c
    JOIN pedidos_mercado o ON o.id=c.pedido_id LEFT JOIN ofertas_mercado f ON f.id=o.oferta_id
    ORDER BY c.resuelto IS NOT NULL,c.creado DESC LIMIT 150`).all();
}

function recordExpiredCheckouts(db) {
  if (!['sandbox','live'].includes(payments.mode)) return;
  const expired = db.prepare(`SELECT id,proveedor,referencia FROM pedidos_mercado o
    WHERE checkout_inicio IS NOT NULL AND proveedor IS NOT NULL AND vence<=? AND estado='pago_pendiente'
    AND NOT EXISTS (SELECT 1 FROM casos_pagos_mercado c WHERE c.pedido_id=o.id AND c.motivo='plazo_sin_confirmar')
    LIMIT 150`).all(Date.now());
  for (const row of expired) paymentCase(db,row,row.proveedor,row.referencia || '','plazo_sin_confirmar');
}

function resolvePaymentCase(db,user,id,body) {
  if (user.rol !== 'admin') throw fail(403,'Solo el administrador puede cerrar casos de pago.');
  const resolution = option(body.resolucion,['sin_cobro','reembolso_gestionado','conciliado'],'una resolución');
  return atomic(db, () => {
    const row = db.prepare('UPDATE casos_pagos_mercado SET resuelto=?,responsable_id=?,resolucion=? WHERE id=? AND resuelto IS NULL RETURNING pedido_id')
      .get(Date.now(),user.id,resolution,id);
    if (!row) throw fail(409,'El caso ya fue cerrado o no existe.');
    auth.log(db,user,'Cerró caso de pago',row.pedido_id + ' · ' + resolution);
    return { ok:true };
  });
}

function writeOutcome(db, provider, payment) {
  if (!/^CF-[a-f0-9]{24}$/.test(payment.ref) || !/^[A-Za-z0-9_-]{1,80}$/.test(payment.id)) return false;
  if ((payments.mode === 'live' && payment.live !== true) || (payments.mode === 'sandbox' && payment.live !== false)) return false;
  const order = rawOrder(db, payment.ref);
  if (!order || order.proveedor !== provider) return false;
  if (!['approved','rejected','cancelled','refunded','charged_back'].includes(payment.state)) return true;
  let notificationFolio;
  const processed = atomic(db, () => {
    const current = rawOrder(db, order.id);
    if (payment.state === 'approved' && payment.refundedAmount > 0) {
      paymentCase(db,current,provider,payment.id,payment.refundedAmount < current.total ? 'reembolso_parcial' : 'reembolso');
      if (pending.includes(current.estado)) db.prepare("UPDATE pedidos_mercado SET estado='revision' WHERE id=?").run(current.id);
      return true;
    }
    const event = db.prepare('INSERT OR IGNORE INTO eventos_pago_mercado VALUES (?,?,?,?,?)')
      .run(provider, payment.id, payment.state, current.id, Date.now());
    if (!event.changes) {
      const prior = db.prepare('SELECT pedido_id FROM eventos_pago_mercado WHERE proveedor=? AND referencia=? AND estado=?')
        .get(provider,payment.id,payment.state);
      if (prior && prior.pedido_id !== current.id) paymentCase(db,current,provider,payment.id,'referencia_compartida');
      return true;
    }
    if (['refunded','charged_back'].includes(payment.state)) {
      paymentCase(db,current,provider,payment.id,payment.state === 'refunded' ? 'reembolso' : 'contracargo');
      if (current.referencia === payment.id && ['pagada','revision'].includes(current.estado)) {
        db.prepare("UPDATE pedidos_mercado SET estado='reembolsada' WHERE id=?").run(current.id);
      }
      return true;
    }
    if (payment.state !== 'approved') {
      if (pending.includes(current.estado)) db.prepare("UPDATE pedidos_mercado SET estado='rechazada' WHERE id=?").run(current.id);
      return true;
    }
    const valid = payment.amount === current.total && payment.currency === 'CLP' &&
      (payment.confirmedAmount == null || payment.confirmedAmount === current.total) &&
      (payment.confirmedCurrency == null || payment.confirmedCurrency === 'CLP');
    const duplicate = db.prepare('SELECT id FROM pedidos_mercado WHERE proveedor=? AND referencia=? AND id<>?').get(provider,payment.id,current.id);
    if (duplicate) { paymentCase(db,current,provider,payment.id,'referencia_compartida'); return true; }
    if (current.estado === 'pagada' && current.referencia === payment.id) return true;
    if (current.referencia && current.referencia !== payment.id) {
      paymentCase(db,current,provider,payment.id,'pago_adicional');
      return true;
    }
    const now = Date.now();
    const late = now >= current.vence || (Number.isFinite(payment.approvedAt) && payment.approvedAt >= current.vence);
    const available = !busy(db,current.publicacion_id,current.tipo,current.desde,current.hasta,current.id);
    const confirm = valid && !late && available && !!current.oferta_id && pending.includes(current.estado);
    db.prepare('UPDATE pedidos_mercado SET estado=?,referencia=?,folio=?,pagado=? WHERE id=?')
      .run(confirm ? 'pagada' : 'revision', payment.id, confirm ? 'R-' + current.id.slice(3).toUpperCase() : null, valid ? now : null, current.id);
    if (!confirm) {
      const reason = !valid ? 'importe_o_moneda' : late ? 'pago_vencido' : !available ? 'unidad_no_disponible' : 'pedido_no_confirmable';
      paymentCase(db,current,provider,payment.id,reason);
    }
    if (confirm && current.solicitud_id) {
      notificationFolio = current.solicitud_id;
      notices.enqueue(db,notificationFolio,'pago_confirmado');
    }
    auth.log(db, null, confirm ? 'Pago comercial confirmado' : 'Pago comercial por revisar', current.id);
    return true;
  });
  if (notificationFolio && mail.configured) {
    void requestDispatcher(db).deliver({folio:notificationFolio,kind:'pago_confirmado',version:0})
      .catch(() => console.warn('El aviso de pago quedó en la cola de correo.'));
  }
  return processed;
}

async function startPayment(db, user, id, body) {
  const provider = option(body.proveedor, payments.available(), 'una forma de pago habilitada');
  const guest = db.prepare(`SELECT s.correo FROM pedidos_mercado p JOIN ofertas_mercado o ON o.id=p.oferta_id
    JOIN solicitudes_arriendo s ON s.id=o.solicitud_id JOIN cotizaciones_invitado g ON g.folio=s.id
    WHERE p.id=? AND p.comprador_id=?`).get(id,user.id);
  const buyerEmail = guest?.correo || (user.email_verificado ? user.email : '');
  let email = '';
  if (provider === 'flow' && payments.mode !== 'demo') {
    email = buyerEmail;
    if (!validEmail(email)) throw fail(400, 'Flow necesita un correo válido para continuar.');
  }
  const order = atomic(db, () => {
    const order = scopedOrder(db, user, id, true);
    if (!order.oferta_id) throw fail(409,'Este pedido no está vinculado a una oferta aprobada. Solicite una cotización nueva.');
    if (!pending.includes(order.estado) || order.vence <= Date.now()) throw fail(409, 'Este pedido ya no admite un pago. Revise su estado.');
    if (order.proveedor && order.proveedor !== provider) throw fail(409, 'Este pedido ya tiene un medio de pago elegido. Use ese medio mientras el pedido esté vigente o consulte con soporte.');
    if (order.checkout_url) return order;
    const now = Date.now();
    if (order.checkout_inicio && payments.mode !== 'demo') {
      throw fail(409, 'El pago se está procesando. Revise el estado del pedido o contacte al administrador antes de volver a pagar.');
    }
    if (payments.mode !== 'demo') payments.assertCanOpen(order);
    db.prepare("UPDATE pedidos_mercado SET proveedor=?,checkout_inicio=?,estado='pago_pendiente' WHERE id=?").run(provider, now, id);
    return rawOrder(db, id);
  });
  if (payments.mode === 'demo') return { simulado:true, pedido:orderView(order,user) };
  if (order.checkout_url) return { url:order.checkout_url };
  let checkout;
  try { checkout = await payments.start(order, provider, email || buyerEmail); }
  catch (error) {
    paymentCase(db,order,provider,'','inicio_incierto');
    throw error;
  }
  if (!db.prepare(`UPDATE pedidos_mercado SET checkout_url=?, checkout_token=? WHERE id=? AND checkout_inicio=?
    AND estado='pago_pendiente' AND vence>?`).run(checkout.url, checkout.token, id, order.checkout_inicio, Date.now()).changes) {
    throw fail(409, 'El pedido cambió mientras se abría el pago. Revise Mis pedidos.');
  }
  return { url:checkout.url };
}

function simulate(db, user, id, body) {
  if (payments.mode !== 'demo') throw fail(404, 'La simulación solo está disponible en el entorno local de prueba.');
  const order = scopedOrder(db, user, id, true);
  const state = option(body.resultado, ['approved','rejected'], 'un resultado de prueba');
  if (order.estado === 'pagada') return getOrder(db,user,id);
  if (!order.proveedor || !pending.includes(order.estado) || order.vence <= Date.now()) {
    throw fail(409, 'Inicie el pago del pedido antes de continuar.');
  }
  writeOutcome(db, order.proveedor, { ref:id, id:'DEMO-' + id + '-' + randomBytes(6).toString('hex'), amount:order.total, currency:'CLP', state, live:false });
  return getOrder(db,user,id);
}

function cancel(db, user, id) {
  const order = scopedOrder(db,user,id,true);
  if (!pending.includes(order.estado) || order.vence <= Date.now()) throw fail(409, 'Solo puede cancelar pedidos pendientes y vigentes.');
  if (order.checkout_inicio && payments.mode !== 'demo') throw fail(409,'El checkout ya está abierto. Espere a que venza o consulte con soporte.');
  db.prepare("UPDATE pedidos_mercado SET estado='cancelada' WHERE id=?").run(id);
  return getOrder(db,user,id);
}

async function refreshPayment(db, user, id, body) {
  const order = scopedOrder(db,user,id);
  if (['demo','disabled'].includes(payments.mode) || !order.proveedor || !payments.available().includes(order.proveedor)) return orderView(order,user);
  const verified = order.proveedor === 'flow' && order.checkout_token ? await payments.flowStatus(order.checkout_token)
    : order.proveedor === 'mercadopago' && (body.payment_id || order.referencia)
      ? await payments.mpStatus(body.payment_id || order.referencia) : null;
  if (verified && verified.ref === id) writeOutcome(db,order.proveedor,verified);
  return getOrder(db,user,id);
}

function receipt(db, user, id) {
  const order = scopedOrder(db,user,id);
  if (order.estado !== 'pagada' || !order.folio) throw fail(409, 'El comprobante estará disponible cuando la pasarela confirme el pago.');
  return orderView(order,user);
}


const receiptHash = token => createHash('sha256').update(token).digest('hex');
const receiptToken = /^[A-Za-z0-9_-]{43}$/;

async function requestReceiptLink(db, {email,pedido}) {
  if (!mail.configured) return;
  const order = db.prepare(`SELECT o.id FROM pedidos_mercado o
    JOIN ofertas_mercado f ON f.id=o.oferta_id
    JOIN solicitudes_arriendo s ON s.id=f.solicitud_id
    LEFT JOIN cotizaciones_invitado g ON g.folio=s.id
    JOIN usuarios u ON u.id=o.comprador_id
    WHERE o.estado='pagada' AND o.folio IS NOT NULL
    AND (g.utilizada IS NOT NULL OR (u.email_verificado=1 AND u.email=s.correo COLLATE NOCASE))
    AND s.correo=? COLLATE NOCASE AND (? IS NULL OR o.id=?)
    ORDER BY o.pagado DESC,o.id DESC LIMIT 1`).get(email,pedido,pedido);
  if (!order) return;
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('DELETE FROM enlaces_comprobante WHERE expira<=?').run(now);
  db.prepare('INSERT INTO enlaces_comprobante VALUES(?,?,?)').run(receiptHash(token),order.id,now+receiptLifetime);
  await mail.send(email,'enlace_comprobante',{token,detalles:[['Pedido',order.id]]});
}

function redeemReceipt(db, body) {
  const invalid = () => fail(404,'El enlace venció o ya fue utilizado. Solicita un enlace nuevo.');
  if (typeof body.token !== 'string' || !receiptToken.test(body.token)) throw invalid();
  return atomic(db, () => {
    const now = Date.now();
    const link = db.prepare('DELETE FROM enlaces_comprobante WHERE token_hash=? AND expira>? RETURNING pedido_id')
      .get(receiptHash(body.token),now);
    const order = link && rawOrder(db,link.pedido_id);
    if (!order?.folio || order.estado !== 'pagada') throw invalid();
    const session = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM sesiones_comprobante WHERE expira<=?').run(now);
    db.prepare('INSERT INTO sesiones_comprobante VALUES(?,?,?)').run(receiptHash(session),order.id,now+receiptLifetime);
    const cookie = receiptCookie + '=' + session + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
      receiptLifetime/1000 + (production ? '; Secure' : '');
    return { pedido:order.id, cookie };
  });
}

function recoveredOrder(db, req, id) {
  const validId = typeof id === 'string' && /^CF-[a-f0-9]{24}$/.test(id);
  const pair = (req.headers.cookie || '').split(';').map(value => value.trim().split('=')).find(([name]) => name === receiptCookie);
  if (!validId || !receiptToken.test(pair?.[1] || '')) throw fail(404,'Solicita un enlace para abrir este comprobante.');
  const grant = db.prepare('SELECT 1 FROM sesiones_comprobante WHERE token_hash=? AND pedido_id=? AND expira>?')
    .get(receiptHash(pair[1]),id,Date.now());
  const order = grant && rawOrder(db,id);
  if (!order?.folio || order.estado !== 'pagada') throw fail(404,'El comprobante de este pedido no está disponible.');
  return {...orderView(order,{rol:'comprobante'}),modo:payments.mode};
}

function handoff(db,user,id,body) {
  ensureAdmin(user);
  return atomic(db,() => {
    const order = scopedOrder(db,user,id);
    const view = orderView(order,user);
    const action = option(body.accion,['entregar','devolver'],'una acción');
    if ((action === 'entregar' && !view.puede_entregar) || (action === 'devolver' && !view.puede_devolver)) {
      throw fail(409,'El pedido no está listo para registrar ese movimiento.');
    }
    const state = action === 'entregar' ? 'entregado' : 'devuelto';
    db.prepare('UPDATE pedidos_mercado SET entrega=? WHERE id=?').run(state,id);
    auth.log(db,user,action === 'entregar' ? 'Registró entrega del vehículo' : 'Registró devolución del vehículo',id);
    return getOrder(db,user,id);
  });
}

function jpegFits(bytes) {
  if (bytes.length < 20 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  let offset = 2;
  while (offset < bytes.length - 4 && bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if ([0xc0,0xc1,0xc2].includes(marker)) {
      if (length < 8) return false;
      const height = bytes.readUInt16BE(offset + 3), width = bytes.readUInt16BE(offset + 5);
      return width > 0 && height > 0 && width <= 3000 && height <= 3000;
    }
    offset += length;
  }
  return false;
}
function savePhoto(db,user,id,bytes) {
  const listing = ownerOf(db,user,id);
  if (listing.retirado) throw fail(409, 'La publicación ya fue vendida.');
  if (!jpegFits(bytes)) throw fail(400,'Suba una fotografía JPEG de hasta 3000 × 3000 píxeles.');
  atomic(db, () => {
    db.prepare(`INSERT INTO fotos_mercado VALUES (?,?,?) ON CONFLICT(publicacion_id)
      DO UPDATE SET foto=excluded.foto, actualizado=excluded.actualizado`).run(id,bytes,Date.now());
  });
  return viewListing(dbListing(db,id),true);
}

function photo(db, user, id) {
  const row = dbListing(db,id);
  if (!row || ((!row.publicado || !row.catalogo_activo || row.retirado) && user?.rol !== 'admin')) {
    throw fail(404,'Foto no disponible.');
  }
  const data = db.prepare('SELECT foto FROM fotos_mercado WHERE publicacion_id=?').get(id);
  if (!data?.foto) throw fail(404,'Foto no disponible.');
  return data.foto;
}

function ownListings(db,user) {
  ensureAdmin(user);
  return db.prepare(listingSelect + ' ORDER BY p.id DESC').all().map(row=>viewListing(row,true));
}

function startOperations(db) {
  requestDispatcher(db).start();
  const scan = () => {
    try { recordExpiredCheckouts(db); }
    catch { console.warn('No se pudieron revisar los plazos de pago.'); }
  };
  setInterval(scan,60_000).unref();
  scan();
}

module.exports = { init, categories, comunas, catalog, publicListing, listingAvailability, saveListing, requestRental, rentalRequests, issueQuote, acceptQuote, allOrders, getOrder, paymentCases, resolvePaymentCase,
  quoteGuest, guestQuoteView, confirmGuest,
  startOperations, notificationFailures,retryNotification,
  startPayment, simulate, cancel, refreshPayment, receipt, handoff, writeOutcome, savePhoto, photo, ownListings, operationsQueue, requestReceiptLink, redeemReceipt, recoveredOrder };
