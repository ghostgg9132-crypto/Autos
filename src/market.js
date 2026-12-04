const { randomBytes } = require('node:crypto');
const auth = require('./auth');
const payments = require('./market-payments');
const { validEmail, contact } = require('./config');
const mail = require('./mail');
const companies = require('./companies');
const { photoKey } = require('./fleet-reference/reference');

const categories = ['Citycar','Hatchback','Sedán','SUV','Crossover','Station wagon','Coupé','Convertible','Deportivo','Lujo',
  'Camioneta','Todoterreno 4x4','Van de pasajeros','Minibús','Bus','Furgón de carga','Camión ligero','Camión pesado',
  'Motorhome','Vehículo accesible','Moto','Scooter','Bicicleta','Bicicleta eléctrica','Otro'];
const santiago = ['Alhué','Buin','Calera de Tango','Cerrillos','Cerro Navia','Colina','Conchalí','Curacaví','El Bosque','El Monte',
  'Estación Central','Huechuraba','Independencia','Isla de Maipo','La Cisterna','La Florida','La Granja','La Pintana','La Reina',
  'Lampa','Las Condes','Lo Barnechea','Lo Espejo','Lo Prado','Macul','Maipú','María Pinto','Melipilla','Ñuñoa','Padre Hurtado',
  'Paine','Pedro Aguirre Cerda','Peñaflor','Peñalolén','Pirque','Providencia','Pudahuel','Puente Alto','Quilicura','Quinta Normal',
  'Recoleta','Renca','San Bernardo','San Joaquín','San José de Maipo','San Miguel','San Pedro','San Ramón','Santiago','Talagante',
  'Tiltil','Vitacura'];
const comunas = [...santiago,
  'Valparaíso','Viña del Mar','La Serena','Coquimbo','Iquique','Antofagasta','Calama','Copiapó','Rancagua','Talca','Chillán',
  'Concepción','Talcahuano','Temuco','Valdivia','Osorno','Puerto Montt','Puerto Varas','Coyhaique','Punta Arenas','Arica'];
const photos = ['compacto','suv','camioneta','van','electrico','moto'];
const states = ['reservada','pago_pendiente','pagada','vencida','cancelada','revision','reembolsada','rechazada'];
const ONE_DAY = 86_400_000;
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
  `);
  companies.init(db);
  const requestColumns = new Set(db.prepare('PRAGMA table_info(solicitudes_arriendo)').all().map(column => column.name));
  for (const [column, definition] of Object.entries({
    tipo:"TEXT NOT NULL DEFAULT 'arriendo'", cotizacion_total:'INTEGER', cotizacion_vence:'INTEGER',
    cotizacion_version:'INTEGER NOT NULL DEFAULT 0', pedido_id:'TEXT REFERENCES pedidos_mercado(id)'
  })) {
    if (!requestColumns.has(column)) db.exec(`ALTER TABLE solicitudes_arriendo ADD COLUMN ${column} ${definition}`);
  }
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
  if (!db.prepare('PRAGMA table_info(pedidos_mercado)').all().some(column => column.name === 'entrega')) {
    db.exec("ALTER TABLE pedidos_mercado ADD COLUMN entrega TEXT NOT NULL DEFAULT 'pendiente'");
  }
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
    (u.activo=1 AND u.rol IN ('admin','editor') AND u.registro_pendiente=0 AND (u.email_verificado=1 OR u.alta_manual=1) AND (p.empresa_id IS NULL OR e.activo=1)) AS vendedor_activo,
    f.actualizado AS foto_actualizada,
    EXISTS(SELECT 1 FROM pedidos_mercado o WHERE o.publicacion_id=p.id AND o.tipo='venta' AND o.folio IS NOT NULL) AS retirado
    FROM publicaciones p JOIN usuarios u ON u.id=p.vendedor_id LEFT JOIN empresas_mercado e ON e.id=p.empresa_id LEFT JOIN fotos_mercado f ON f.publicacion_id=p.id`;
function dbListing(db, id) {
  return db.prepare(listingSelect + ' WHERE p.id=?').get(id);
}
function viewListing(row, owner = false) {
  const { patente, vendedor_activo, foto_actualizada, ...publicFields } = row;
  const foto = foto_actualizada ? '/fotos-renta/' + row.id + '?v=' + foto_actualizada : '/mercado/' + row.foto_ejemplo + '.jpg';
  return { ...publicFields, vendedor: owner ? row.vendedor : row.empresa_nombre || row.vendedor, foto, foto_referencial: !foto_actualizada || (row.descripcion.startsWith('PRUEBA:') || row.descripcion.includes('Imagen referencial:')), ...(owner ? { patente } : {}) };
}
function ensureSeller(user) {
  if (!['admin','editor'].includes(user.rol)) throw fail(403, 'Esta función está reservada para Vendedor y Administrador.');
}
function ownerOf(db, user, id) {
  ensureSeller(user);
  const listing = dbListing(db, id);
  if (!listing || (user.rol !== 'admin' && listing.vendedor_id !== user.id)) throw fail(404, 'La publicación no está disponible en su cuenta.');
  return listing;
}
function saveListing(db, user, b, id) {
  ensureSeller(user);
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
  if (!renta && !venta) throw fail(400, 'Elija si ofrecerá el vehículo para arriendo, venta o ambos.');
  const reference = renta ? flag(b.referencia_tarifa ?? previous?.referencia_tarifa) : 0;
  const tarifa = renta ? number(b.tarifa, 'la tarifa diaria en CLP', 500, 3_000_000) : 0;
  const usd = renta ? number(b.tarifa_usd ?? previous?.tarifa_usd ?? 0, 'la tarifa informativa en USD', 0, 100_000) : 0;
  const precio = venta ? number(b.precio, 'el precio de venta', 1000, 500_000_000) : 0;
  const garantia = renta ? number(b.garantia ?? 0, 'la garantía', 0, 5_000_000) : 0;
  const kilometros = renta ? number(b.kilometros ?? 0, 'el kilometraje por día', 0, 3000) : 0;
  const foto = b.foto_ejemplo ? option(b.foto_ejemplo, photos, 'una fotografía referencial') : picture(categoria, combustible);
  const vendedor = previous?.vendedor_id ?? (user.rol === 'admin' && b.vendedor_id ? number(b.vendedor_id, 'el vendedor', 1, 1_000_000_000) : user.id);
  const rawEmpresa = b.empresa_id ?? previous?.empresa_id ?? null;
  const empresa = rawEmpresa ? number(rawEmpresa, 'la empresa', 1, 1_000_000_000) : null;
  if (empresa && !db.prepare('SELECT 1 FROM empresas_mercado WHERE id=? AND vendedor_id=? AND activo=1').get(empresa, vendedor)) {
    throw fail(403, 'La empresa no está activa o no pertenece al vendedor seleccionado. Pida al administrador que revise la asignación.');
  }
  if (!empresa && db.prepare('SELECT 1 FROM empresas_mercado LIMIT 1').get()) {
    throw fail(400, 'Seleccione una empresa asignada al vendedor. Si no aparece ninguna, pida al administrador que la registre y asigne.');
  }
  const values = [empresa, patente, marca, modelo, number(b.anio, 'el año', 1900, new Date().getFullYear() + 2),
    categoria, comuna, transmision, combustible, number(b.asientos ?? 1, 'los asientos', 0, 90),
    text(b.descripcion ?? '', 'la descripción', 1600, 0), foto, renta, venta, tarifa, usd, reference, precio, garantia, kilometros, user.rol === 'admin' ? flag(b.publicado) : 0];
  return atomic(db, () => {
    if (!db.prepare("SELECT id FROM usuarios WHERE id=? AND activo=1 AND rol IN ('admin','editor') AND registro_pendiente=0 AND (email_verificado=1 OR alta_manual=1)").get(vendedor)) {
      throw fail(400, 'Seleccione un vendedor activo.');
    }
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
    db.prepare('UPDATE publicaciones SET revision_pendiente=? WHERE id=?').run(user.rol === 'editor' ? flag(b.publicado) : 0, id);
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
  return !!db.prepare(`SELECT 1 FROM pedidos_mercado
    WHERE publicacion_id=? AND id<>?
    AND (estado='pagada' OR (estado IN ('reservada','pago_pendiente','rechazada') AND vence>?))
    AND (tipo='venta' OR (?='venta' AND hasta>?) OR (desde<? AND hasta>?))
    LIMIT 1`).get(id, ignore, Date.now(), type, today(), to ?? '', from ?? '');
}

function catalog(db, query) {
  if (query.tipo) option(query.tipo, ['arriendo','venta'], 'una operación');
  const period = query.desde || query.hasta ? dates(query.desde, query.hasta) : null;
  const search = searchable(text(query.q ?? '', 'la búsqueda', 80, 0));
  const published = db.prepare(`SELECT * FROM (${listingSelect}) AS p
    WHERE p.publicado=1 AND p.vendedor_activo=1 AND p.retirado=0 ORDER BY p.id DESC LIMIT 300`).all();
  const visible = published.filter(row => {
    if (query.categoria && row.categoria !== query.categoria) return false;
    if (query.empresa && String(row.empresa_id || '') !== String(query.empresa)) return false;
    if (query.comuna && !santiago.includes(query.comuna) && row.comuna !== query.comuna) return false;
    if (search && !searchable([row.marca,row.modelo,row.comuna,row.categoria].join(' ')).includes(search)) return false;
    if (query.tipo === 'venta') return row.venta && !busy(db, row.id, 'venta');
    if (query.tipo === 'arriendo' && !row.renta) return false;
    if (period) return row.renta && !busy(db, row.id, 'arriendo', period.from, period.to);
    if (query.tipo !== 'arriendo') return true;
    const start = today();
    const tomorrow = new Date(Date.parse(start + 'T00:00Z') + ONE_DAY).toISOString().slice(0,10);
    return !busy(db, row.id, 'arriendo', start, tomorrow);
  });
  const distinct = new Map();
  const price = row => query.tipo === 'venta' ? row.precio : row.tarifa;
  for (const row of visible) {
    const { key:family, label } = listingFamily(row);
    const key = searchable(row.marca).replace(/[^a-z0-9]/g,'') + ':' + family;
    if (!distinct.has(key)) distinct.set(key,{ rows:[], label });
    distinct.get(key).rows.push(row);
  }
  const grouped = [...distinct.values()].map(({rows,label}) => {
    rows.sort((a,b) => price(a)-price(b) || b.anio-a.anio || a.id-b.id);
    return { ...viewListing(rows[0]), nombre_catalogo:rows.length > 1 && label ? label : '',
      unidades_disponibles:rows.length, opciones:rows.map(row => ({ id:row.id, modelo:row.modelo, anio:row.anio,
        empresa:row.empresa_nombre, valor:price(row) })) };
  });
  return { vehiculos: grouped, categorias: categories,
    comunas: [...new Set([...comunas, ...published.map(row => row.comuna)])].sort((a,b) => a.localeCompare(b,'es')),
    empresas: [...new Map(published.filter(row=>row.empresa_id && row.empresa_nombre).map(row=>[row.empresa_id,{id:row.empresa_id,nombre:row.empresa_nombre}])).values()],
    proveedores: payments.available().map(id => ({ id, nombre: payments.gateways[id] })), modo: payments.mode, hoy: today() };
}

function publicListing(db, id) {
  const row = dbListing(db, id);
  if (!row?.publicado || !row.vendedor_activo || row.retirado) throw fail(404, 'La publicación ya no está disponible.');
  return viewListing(row);
}

async function requestRental(db, user, body) {
  if (user.rol !== 'lector' || !user.email_verificado || !validEmail(user.email)) {
    throw fail(403, 'Inicie sesión como Cliente con un correo verificado para solicitar una cotización.');
  }
  if (!mail.configured) throw fail(503, 'El envío de solicitudes no está disponible temporalmente.');
  const id = number(body.publicacion_id, 'el vehículo', 1, Number.MAX_SAFE_INTEGER);
  const type = option(body.tipo ?? 'arriendo', ['arriendo','venta'], 'la operación');
  const { from, to } = type === 'arriendo' ? dates(body.desde, body.hasta) : { from:'',to:'' };
  const name = text(body.nombre, 'el nombre completo', 120, 2);
  const tel = text(body.telefono, 'el teléfono', 24, 7);
  if (!/^\+?[0-9() -]+$/.test(tel) || !/^\d{8,15}$/.test(tel.replace(/\D/g,''))) throw fail(400, 'Ingrese un teléfono de 8 a 15 dígitos.');
  const saved = atomic(db, () => {
    const listing = publicListing(db, id);
    const commune = type === 'arriendo' ? option(body.comuna || listing.comuna, [...santiago, listing.comuna], 'la comuna de entrega') : listing.comuna;
    if (!(type === 'arriendo' ? listing.renta : listing.venta) || busy(db,id,type,from,to)) throw fail(409, 'El vehículo ya no está disponible para la operación solicitada.');
    const company = db.prepare('SELECT email FROM empresas_mercado WHERE id=?').get(listing.empresa_id)?.email || contact;
    if (!validEmail(company)) throw fail(503, 'La empresa todavía no tiene correo de contacto para solicitudes.');
    const code = 'SA-' + randomBytes(12).toString('hex');
    const vehicle = listing.marca + ' ' + listing.modelo;
    const inserted = db.prepare(`INSERT INTO solicitudes_arriendo
      (id,publicacion_id,cliente_id,vendedor_id,vehiculo,nombre,correo,telefono,comuna,desde,hasta,creado,tipo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(cliente_id,publicacion_id,comuna,desde,hasta) DO NOTHING`)
      .run(code,id,user.id,listing.vendedor_id,vehicle,name,user.email,tel,commune,from,to,Date.now(),type);
    const prior = inserted.changes ? null : db.prepare('SELECT id FROM solicitudes_arriendo WHERE cliente_id=? AND publicacion_id=? AND comuna=? AND desde=? AND hasta=?').get(user.id,id,commune,from,to);
    return { code: prior?.id || code, duplicate: Boolean(prior), company, vehicle, commune };
  });
  if (saved.duplicate) return { id:saved.code, duplicada:true };
  const detalles = requestDetails({ id:saved.code, vehiculo:saved.vehicle, comuna:saved.commune, tipo:type, desde:from, hasta:to });
  const results = await Promise.allSettled([
    mail.send(user.email, 'solicitud_cliente', { folio:saved.code, detalles }),
    mail.send(saved.company, 'solicitud_empresa', { folio:saved.code, detalles:[...detalles,['Cliente',name],['Correo',user.email],['Teléfono',tel]] }),
  ]);
  const sent = results.every(result => result.status === 'fulfilled');
  if (!sent) console.error('No se enviaron todos los avisos de solicitud:', saved.code);
  return { id:saved.code, correos_enviados:sent };
}

function requestDetails(row) {
  const day = value => value.split('-').reverse().join('-');
  return [['Folio',row.id],['Vehículo',row.vehiculo],['Operación',row.tipo === 'arriendo' ? 'Arriendo' : 'Compra'],
    ['Comuna',row.comuna], ...(row.tipo === 'arriendo' ? [['Retiro',day(row.desde)],['Devolución',day(row.hasta)]] : [])];
}

function quoteFor(db,user,id) {
  const row = db.prepare('SELECT * FROM solicitudes_arriendo WHERE id=?').get(id);
  if (!row || !(user.rol === 'admin' || (user.rol === 'editor' ? row.vendedor_id === user.id : row.cliente_id === user.id))) {
    throw fail(404,'La solicitud no está disponible en su cuenta.');
  }
  return row;
}

function quoteView(db,user,row) {
  const { cliente_id,vendedor_id,publicacion_id,...view } = row;
  const order = row.pedido_id && rawOrder(db,row.pedido_id);
  return { ...view, puede_pagar:payments.available().length > 0,
    pedido_estado:order ? orderView(order,user).estado : null };
}

function rentalRequests(db, user, id) {
  if (id) return quoteView(db,user,quoteFor(db,user,id));
  const scope = user.rol === 'admin' ? '' : user.rol === 'editor' ? ' WHERE vendedor_id=?' : ' WHERE cliente_id=?';
  return db.prepare('SELECT * FROM solicitudes_arriendo' + scope + ' ORDER BY creado DESC LIMIT 150')
    .all(...(scope ? [user.id] : [])).map(row=>quoteView(db,user,row));
}

async function issueQuote(db,user,id,body) {
  ensureSeller(user);
  if (!mail.configured) throw fail(503,'El correo está temporalmente deshabilitado.');
  const total = number(body.total,'el total de la cotización en pesos chilenos',1000,500_000_000);
  const row = atomic(db, () => {
    const quote = quoteFor(db,user,id);
    const prior = quote.pedido_id && rawOrder(db,quote.pedido_id);
    if (prior && !['cancelada','vencida'].includes(orderView(prior,user).estado)) {
      throw fail(409,'La cotización ya tiene un pedido vigente o confirmado.');
    }
    if (quote.tipo === 'arriendo') dates(quote.desde,quote.hasta);
    const listing = publicListing(db,quote.publicacion_id);
    if (!(quote.tipo === 'arriendo' ? listing.renta : listing.venta) || busy(db,listing.id,quote.tipo,quote.desde,quote.hasta)) throw fail(409,'El vehículo ya no está disponible para esta cotización.');
    const deadline = Date.now()+48*60*60_000;
    db.prepare('UPDATE solicitudes_arriendo SET cotizacion_total=?,cotizacion_vence=?,cotizacion_version=cotizacion_version+1,pedido_id=NULL WHERE id=?').run(total,deadline,id);
    return quoteFor(db,user,id);
  });
  const currency = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' }).format(row.cotizacion_total);
  const expiry = new Intl.DateTimeFormat('es-CL',{ dateStyle:'long',timeStyle:'short',timeZone:'America/Santiago' }).format(row.cotizacion_vence);
  const detalles = [...requestDetails(row),['Total en CLP',currency],['Vigencia (hora de Santiago)',expiry]];
  let correo_enviado = true;
  try {
    const account = db.prepare('SELECT email FROM usuarios WHERE id=? AND activo=1 AND email_verificado=1').get(row.cliente_id);
    if (!account?.email) throw fail(409,'El cliente debe verificar su correo.');
    await mail.send(account.email,'cotizacion',{ folio:id,detalles });
  } catch { correo_enviado = false; }
  return { ...quoteView(db,user,row),correo_enviado };
}

function acceptQuote(db,user,id,body) {
  if (user.rol !== 'lector' || !user.email_verificado) throw fail(403,'Ingrese como Cliente con correo verificado.');
  return atomic(db, () => {
    const quote = quoteFor(db,user,id);
    if (!quote.cotizacion_total || quote.cotizacion_version !== body.version) throw fail(409,'La cotización cambió. Abra la versión vigente antes de confirmar.');
    if (quote.pedido_id) return getOrder(db,user,quote.pedido_id);
    if (quote.cotizacion_vence <= Date.now()) throw fail(409,'La cotización venció. Solicite un nuevo valor a la empresa.');
    const order = createOrder(db,user,{ publicacion_id:quote.publicacion_id,tipo:quote.tipo,desde:quote.desde,hasta:quote.hasta,comuna:quote.comuna },quote.cotizacion_total);
    db.prepare('UPDATE solicitudes_arriendo SET pedido_id=? WHERE id=?').run(order.id,id);
    return order;
  });
}

function reserve(db, user, body) {
  return atomic(db, () => createOrder(db,user,body));
}

function createOrder(db, user, body, quoteTotal) {
  if (user.rol !== 'lector') throw fail(403, 'Ingrese con una cuenta de Cliente para comprar o arrendar.');
  if (payments.available().length === 0) throw fail(503, 'Los pagos están en preparación. Por ahora puede consultar el catálogo.');
  const listingId = number(body.publicacion_id, 'el vehículo', 1, Number.MAX_SAFE_INTEGER);
  const type = option(body.tipo, ['arriendo','venta'], 'la operación');
  const period = type === 'arriendo' ? dates(body.desde, body.hasta) : { from:null, to:null, days:1 };
  const { from, to, days } = period;
  const id = 'CF-' + randomBytes(12).toString('hex');
  const listing = publicListing(db, listingId);
  if ((type === 'arriendo' && !listing.renta) || (type === 'venta' && !listing.venta)) throw fail(409, 'El vehículo no ofrece esa modalidad.');
  const commune = type === 'arriendo' ? option(body.comuna || listing.comuna, [...santiago, listing.comuna], 'la comuna de entrega') : listing.comuna;
  if (!quoteTotal && type === 'arriendo' && listing.referencia_tarifa) throw fail(409, 'Solicite una cotización definitiva antes de reservar este vehículo.');
  const now = Date.now();
  const existing = db.prepare(`SELECT id FROM pedidos_mercado WHERE comprador_id=? AND publicacion_id=? AND tipo=?
    AND comuna=? AND desde IS ? AND hasta IS ? AND vence>? AND estado IN ('reservada','pago_pendiente','rechazada')`).get(user.id, listingId, type, commune, from, to, now);
  if (existing && !quoteTotal) return getOrder(db, user, existing.id);
  if (busy(db, listingId, type, from, to)) throw fail(409, 'El vehículo ya está reservado en las fechas indicadas o se está procesando su venta.');
  const open = db.prepare("SELECT COUNT(*) AS count FROM pedidos_mercado WHERE comprador_id=? AND vence>? AND estado IN ('reservada','pago_pendiente','rechazada')").get(user.id, now).count;
  if (open >= 4) throw fail(429, 'Ya tiene cuatro pedidos pendientes. Complete o cancele uno para continuar.');
  const unit = quoteTotal ? Math.round(quoteTotal / days) : type === 'arriendo' ? listing.tarifa : listing.precio;
  db.prepare(`INSERT INTO pedidos_mercado(id,publicacion_id,vendedor_id,comprador_id,tipo,vehiculo,comuna,desde,hasta,dias,unitario,total,garantia,estado,creado,vence)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'reservada',?,?)`).run(id, listing.id, listing.vendedor_id, user.id, type,
    listing.marca + ' ' + listing.modelo, commune, from, to, days, unit, quoteTotal ?? unit * days, type === 'arriendo' ? listing.garantia : 0, now, now + hold);
  return getOrder(db, user, id);
}

const orderSelect = `SELECT o.*, buyer.nombre AS comprador,seller.nombre AS vendedor FROM pedidos_mercado o
  JOIN usuarios buyer ON buyer.id=o.comprador_id JOIN usuarios seller ON seller.id=o.vendedor_id`;
const pending = ['reservada','pago_pendiente','rechazada'];
function rawOrder(db, id) { return db.prepare(orderSelect + ' WHERE o.id=?').get(id); }
function scopedOrder(db, user, id, buyerOnly = false) {
  const order = rawOrder(db, id);
  const allowed = order && (buyerOnly ? order.comprador_id === user.id : user.rol === 'admin' ||
    (user.rol === 'editor' && order.vendedor_id === user.id) || order.comprador_id === user.id);
  if (!allowed) throw fail(404, 'El pedido no está disponible en su cuenta.');
  return order;
}
function orderView(order, user) {
  const { checkout_url, checkout_token, checkout_inicio, comprador_id, vendedor_id, ...data } = order;
  const open = pending.includes(data.estado) && data.vence > Date.now();
  if (!open && pending.includes(data.estado)) data.estado = 'vencida';
  const canManage = data.estado === 'pagada' && (user.rol === 'admin' || (user.rol === 'editor' && vendedor_id === user.id));
  return { ...data, puede_pagar: comprador_id === user.id && open && payments.available().length > 0,
    puede_cancelar: comprador_id === user.id && open,
    puede_entregar: canManage && data.entrega === 'pendiente',
    puede_devolver: canManage && data.tipo === 'arriendo' && data.entrega === 'entregado' };
}
function getOrder(db, user, id) { return orderView(scopedOrder(db, user, id), user); }
function allOrders(db, user) {
  const scope = user.rol === 'admin' ? '' : user.rol === 'editor' ? ' WHERE o.vendedor_id=?' : ' WHERE o.comprador_id=?';
  return db.prepare(orderSelect + scope + ' ORDER BY o.creado DESC LIMIT 150').all(...(scope ? [user.id] : []))
    .map(order => orderView(order, user));
}

function writeOutcome(db, provider, payment) {
  if (!/^CF-[a-f0-9]{24}$/.test(payment.ref) || !/^[A-Za-z0-9_-]{1,80}$/.test(payment.id)) return false;
  if ((payments.mode === 'live' && payment.live !== true) || (payments.mode === 'sandbox' && payment.live !== false)) return false;
  const order = rawOrder(db, payment.ref);
  if (!order || order.proveedor !== provider) return false;
  if (!['approved','rejected','cancelled','refunded','charged_back'].includes(payment.state)) return true;
  return atomic(db, () => {
    const current = rawOrder(db, order.id);
    const event = db.prepare('INSERT OR IGNORE INTO eventos_pago_mercado VALUES (?,?,?,?,?)')
      .run(provider, payment.id, payment.state, current.id, Date.now());
    if (!event.changes) return true;
    if (['refunded','charged_back'].includes(payment.state)) {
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
    if (duplicate) return true;
    if (current.estado === 'pagada' && current.referencia === payment.id) return true;
    if (current.referencia && current.referencia !== payment.id) {
      auth.log(db, null, 'Pago adicional por revisar', current.id);
      return true;
    }
    const confirm = valid && pending.includes(current.estado) && current.vence > Date.now() &&
      !busy(db,current.publicacion_id,current.tipo,current.desde,current.hasta,current.id);
    const now = Date.now();
    db.prepare('UPDATE pedidos_mercado SET estado=?,referencia=?,folio=?,pagado=? WHERE id=?')
      .run(confirm ? 'pagada' : 'revision', payment.id, confirm ? 'R-' + current.id.slice(3).toUpperCase() : null, valid ? now : null, current.id);
    auth.log(db, null, confirm ? 'Pago comercial confirmado' : 'Pago comercial por revisar', current.id);
    return true;
  });
}

async function startPayment(db, user, id, body) {
  const provider = option(body.proveedor, payments.available(), 'una forma de pago habilitada');
  let email = '';
  if (provider === 'flow' && payments.mode !== 'demo') {
    email = text(body.email || (user.email_verificado ? user.email : ''), 'el correo para el pago', 254).toLowerCase();
    if (!validEmail(email)) throw fail(400, 'Flow necesita un correo válido para continuar.');
  }
  const order = atomic(db, () => {
    const order = scopedOrder(db, user, id, true);
    if (!pending.includes(order.estado) || order.vence <= Date.now()) throw fail(409, 'Este pedido ya no admite un pago. Revise su estado.');
    if (order.proveedor && order.proveedor !== provider) throw fail(409, 'Este pedido ya tiene una pasarela elegida. Si necesita cambiarla, cancele y vuelva a reservar.');
    if (order.checkout_url) return order;
    const now = Date.now();
    if (order.checkout_inicio && payments.mode !== 'demo') {
      throw fail(409, 'El pago se está procesando. Revise el estado del pedido o contacte al administrador antes de volver a pagar.');
    }
    db.prepare("UPDATE pedidos_mercado SET proveedor=?,checkout_inicio=?,estado='pago_pendiente' WHERE id=?").run(provider, now, id);
    return rawOrder(db, id);
  });
  if (payments.mode === 'demo') return { simulado:true, pedido:orderView(order,user) };
  if (order.checkout_url) return { url:order.checkout_url };
  const checkout = await payments.start(order, provider, email || (user.email_verificado ? user.email : ''));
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
  writeOutcome(db, order.proveedor, { ref:id, id:'DEMO-' + id, amount:order.total, currency:'CLP', state, live:false });
  return getOrder(db,user,id);
}

function cancel(db, user, id) {
  const order = scopedOrder(db,user,id,true);
  if (!pending.includes(order.estado) || order.vence <= Date.now()) throw fail(409, 'Solo puede cancelar pedidos pendientes y vigentes.');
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

function handoff(db,user,id,body) {
  ensureSeller(user);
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
    if (user.rol === 'editor' && listing.publicado) db.prepare('UPDATE publicaciones SET publicado=0,revision_pendiente=1 WHERE id=?').run(id);
  });
  return viewListing(dbListing(db,id),true);
}

function photo(db, user, id) {
  const row = dbListing(db,id);
  if (!row || ((!row.publicado || !row.vendedor_activo || row.retirado) && user?.id !== row.vendedor_id && user?.rol !== 'admin')) {
    throw fail(404,'Foto no disponible.');
  }
  const data = db.prepare('SELECT foto FROM fotos_mercado WHERE publicacion_id=?').get(id);
  if (!data?.foto) throw fail(404,'Foto no disponible.');
  return data.foto;
}

function ownListings(db,user) {
  ensureSeller(user);
  return db.prepare(listingSelect + (user.rol === 'admin' ? '' : ' WHERE p.vendedor_id=?') + ' ORDER BY p.id DESC LIMIT 300')
    .all(...(user.rol === 'admin' ? [] : [user.id])).map(row=>viewListing(row,true));
}
function sellers(db,user) {
  if (user.rol !== 'admin') throw fail(403,'Solo el administrador puede gestionar vendedores.');
  return db.prepare("SELECT id,nombre FROM usuarios WHERE rol IN ('admin','editor') AND activo=1 AND registro_pendiente=0 AND (email_verificado=1 OR alta_manual=1) AND length(password_hash)>0 ORDER BY nombre").all();
}

module.exports = { init, categories, comunas, catalog, publicListing, saveListing, reserve, requestRental, rentalRequests, issueQuote, acceptQuote, allOrders, getOrder,
  startPayment, simulate, cancel, refreshPayment, receipt, handoff, writeOutcome, savePhoto, photo, ownListings, sellers };
