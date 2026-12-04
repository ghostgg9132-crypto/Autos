'use strict';

const { readFileSync } = require('node:fs');
const { open } = require('./db');
const companies = require('./companies');
const market = require('./market');

const db = open();
try {
  const admin = db.prepare("SELECT id, rol FROM usuarios WHERE rol='admin' AND activo=1 AND registro_pendiente=0 AND (email_verificado=1 OR alta_manual=1) ORDER BY (usuario='gtorres') DESC, id LIMIT 1").get();
  if (!admin) throw new Error('Se requiere un administrador activo.');
  const photo = readFileSync(require.resolve('../public/mercado/bmw-640i-2013.jpg'));
  const prior = db.prepare("SELECT id FROM publicaciones WHERE marca='BMW' AND modelo='640i 3.0 TwinPower Turbo' AND anio=2013").get();
  if (prior) throw new Error('El BMW ya está registrado. Revise su ficha en el panel.');
  const company = db.prepare("SELECT id,vendedor_id FROM empresas_mercado WHERE rut='independiente' AND activo=1").get() ||
    companies.save(db,admin,{razon_social:'Independiente',independiente:true,vendedor_id:admin.id});
  const listing = market.saveListing(db,admin,{
    marca:'BMW', modelo:'640i 3.0 TwinPower Turbo', anio:2013, categoria:'Coupé',
    comuna:'Vitacura', transmision:'Automática', combustible:'Bencina', asientos:4,
    descripcion:'Coupé de dos puertas, motor de seis cilindros en línea y transmisión automática de ocho marchas. Imagen referencial: BMW 640i Coupé.',
    renta:true, venta:false, arrendado:true, tarifa:0, publicado:false,
    empresa_id:company.id, vendedor_id:company.vendedor_id
  });
  market.savePhoto(db,admin,listing.id,photo);
  market.saveListing(db,admin,{...listing,publicado:true},listing.id);
  console.log('BMW publicado como Arrendado. Ficha ' + listing.id);
} finally {
  db.close();
}
