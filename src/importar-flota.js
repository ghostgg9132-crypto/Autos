'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./db');
const auth = require('./auth');
const market = require('./market');
const companies = require('./companies');
const { rut } = require('../public/js/validacion');
const { displayRate, photoKey, category } = require('./fleet-reference/reference');

const assetRoot = path.join(__dirname, 'fleet-reference');
const photos = new Map(require('./fleet-reference/fuentes-imagenes.json').map(entry => [entry.id, entry]));
const types = { 'FURGON': 'Furgón', 'CAMIONETA': 'Camioneta', 'MOTO': 'Moto', 'STATION WAGON': 'Auto', 'AUTOMOVIL': 'Auto' };
const exchangeInCents = 102461;
const ratesDate = '03/12/2026';

function run() {
  const administrator = process.argv[2];
  if (!administrator || process.argv.length !== 3) throw new Error('Uso: node src/importar-flota.js <administrador> < datos-privados.json');
  if (!path.isAbsolute(process.env.DB_PATH || '')) throw new Error('Configure DB_PATH como ruta absoluta.');
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!Array.isArray(payload) || !payload.length || payload.length > 400) throw new Error('Seleccione un listado de 1 a 400 unidades.');
  const plates = new Set();
  const prepared = payload.map((v, index) => {
    const plate = typeof v.patente === 'string' ? v.patente.toUpperCase() : '';
    if (!/^[A-Z0-9]{6}$/.test(plate) || plates.has(plate) || !types[v.tipo] || !rut(v.rut_empresa) ||
        ![v.empresa, v.marca, v.modelo, v.num_motor].every(s => typeof s === 'string' && s.length < 140 && s.trim()) ||
        !Number.isInteger(v.anio) || v.anio < 1900 || v.anio > new Date().getFullYear() + 2) {
      throw new Error('Revise la unidad en la fila ' + (index + 1) + '.');
    }
    plates.add(plate);
    const image = photos.get(photoKey(v));
    if (!image) throw new Error('No se encontró imagen referencial para la fila ' + (index + 1) + '.');
    const { usd, poster } = displayRate(v);
    const clp = Math.round(usd * exchangeInCents / 100);
    return { ...v, plate, image, usd, clp, poster };
  });

  const db = open();
  try {
    auth.initAuth(db);
    market.init(db);
    const actor = db.prepare("SELECT id, usuario, rol FROM usuarios WHERE usuario=? AND rol='admin' AND activo=1 AND registro_pendiente=0").get(administrator);
    if (!actor) throw new Error('Seleccione un administrador habilitado para hacerse cargo del catálogo.');
    const insert = db.prepare(`INSERT INTO publicaciones(vendedor_id,empresa_id,patente,marca,modelo,anio,categoria,comuna,
      transmision,combustible,asientos,descripcion,foto_ejemplo,renta,venta,tarifa,tarifa_usd,referencia_tarifa,precio,garantia,kilometros,publicado,creado,actualizado)
      VALUES(?,?,?,?,?,?,?,?,?,?,0,?,'compacto',1,0,?,?,1,0,0,0,1,?,?)`);
    const insertPhoto = db.prepare('INSERT INTO fotos_mercado(publicacion_id,foto,actualizado) VALUES(?,?,?)');
    const insertVehicle = db.prepare(`INSERT INTO vehiculos(patente,marca,modelo,anio,tipo,num_motor,notas,estado)
      VALUES(?,?,?,?,?,?,?,'Activo') ON CONFLICT(patente) DO NOTHING`);
    const lookup = db.prepare('SELECT id,vendedor_id FROM empresas_mercado WHERE rut=?');
    const published = db.prepare('SELECT 1 FROM publicaciones WHERE patente=?');
    const oldEmpresa = new Map();
    let added = 0;
    let inventory = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const unit of prepared) {
        const rutEmpresa = rut(unit.rut_empresa);
        let owner = oldEmpresa.get(rutEmpresa);
        if (!owner) {
          owner = lookup.get(rutEmpresa) || companies.save(db, actor, {
            razon_social: unit.empresa, rut: rutEmpresa, vendedor_id: actor.id
          });
          oldEmpresa.set(rutEmpresa, owner);
        }
        if (!published.get(unit.plate)) {
          const { image } = unit;
          const imageCredit = image.autor
            ? image.autor + ' · ' + image.licencia_nombre + ' · ' + image.fuente + ' · ' + image.licencia + '. ' + image.nota
            : 'Ilustración generada; no representa la unidad en arriendo.';
          const amountCredit = unit.poster ? 'Tarifa en USD del folleto de MVV.' : 'Estimación de arriendo según categoría y ofertas comparables en Chile.';
          const description = 'Confirma ubicación, disponibilidad y condiciones con el vendedor. ' + amountCredit +
            ' Equivalencia referencial según dólar observado del ' + ratesDate + '. Imagen referencial: ' + imageCredit;
          const photo = fs.readFileSync(path.join(assetRoot, image.archivo));
          const now = Date.now();
          const listing = insert.run(owner.vendedor_id, owner.id, unit.plate, unit.marca, unit.modelo, unit.anio, category(unit),
            'Entrega por confirmar', /\b(AUT|CVT)\b/.test(unit.modelo) ? 'Automática' : 'Por confirmar',
            /\b(HDI|XDI)\b/.test(unit.modelo) ? 'Diésel' : 'Por confirmar', description, unit.clp, unit.usd, now, now);
          insertPhoto.run(listing.lastInsertRowid, photo, now);
          added++;
        }
        const notes = unit.empresa + ' · RUT ' + rutEmpresa + (unit.motor_requiere_revision ? ' · Revisar número de motor de la planilla.' : '');
        inventory += insertVehicle.run(unit.plate, unit.marca, unit.modelo, unit.anio, types[unit.tipo],
          unit.motor_requiere_revision ? null : unit.num_motor, notes).changes;
      }
      if (added || inventory) auth.log(db, actor, 'Importó inventario y catálogo', added + ' publicaciones, ' + inventory + ' vehículos');
      db.exec('COMMIT');
      console.log(JSON.stringify({ publicacionesNuevas: added, inventarioNuevo: inventory, empresas: oldEmpresa.size }));
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}

try { run(); } catch (error) { console.error(error.message); process.exitCode = 1; }
