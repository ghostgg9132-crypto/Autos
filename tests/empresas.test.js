'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const auth=require('../src/auth');
const market=require('../src/market');
const accounts=require('../src/accounts');
const companies=require('../src/companies');

test('Empresas: RUT, permisos, asignación y filtros del catálogo',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  auth.initAuth(db);accounts.init(db);market.init(db);
  const insert=db.prepare('INSERT INTO usuarios(usuario,nombre,rol,password_hash,alta_manual) VALUES(?,?,?,?,1)');
  const admin={id:Number(insert.run('admin','Administrador','admin','x').lastInsertRowid),rol:'admin'};
  const seller={id:Number(insert.run('vendedor','Vendedor','editor','x').lastInsertRowid),rol:'editor'};
  const other={id:Number(insert.run('otro','Otro vendedor','editor','x').lastInsertRowid),rol:'editor'};
  const client={id:Number(insert.run('cliente','Cliente','lector','x').lastInsertRowid),rol:'lector'};
  const company={razon_social:'Empresa de prueba SPA',rut:'77269259-5',vendedor_id:seller.id,email:'empresa@example.com'};
  assert.throws(()=>companies.save(db,seller,company),e=>e.status===403);
  assert.throws(()=>companies.list(db,client),e=>e.status===403);
  assert.throws(()=>companies.save(db,admin,{...company,rut:'77269259-0'}),/RUT válido/);
  assert.throws(()=>companies.save(db,admin,{...company,email:'invalido'}),/correo/);
  const saved=companies.save(db,admin,company);
  assert.equal(saved.rut,'77.269.259-5');
  assert.throws(()=>companies.save(db,admin,company),/Ya existe/);
  assert.equal(companies.list(db,seller).length,1);
  assert.equal(companies.list(db,other).length,0);
  const listing={marca:'Toyota',modelo:'Prueba',anio:2024,categoria:'SUV',comuna:'Santiago',transmision:'Manual',combustible:'Bencina',asientos:5,renta:true,tarifa:20000,garantia:0,kilometros:0,publicado:true};
  assert.throws(()=>market.saveListing(db,seller,listing),/Seleccione una empresa/);
  assert.throws(()=>market.saveListing(db,other,{...listing,empresa_id:saved.id}),e=>e.status===403);
  const created=market.saveListing(db,seller,{...listing,empresa_id:saved.id});
  assert.equal(created.empresa_nombre,company.razon_social);
  assert.equal(created.revision_pendiente,1);
  assert.equal(market.catalog(db,{empresa:String(saved.id)}).vehiculos.length,0);
  market.saveListing(db,admin,{...listing,empresa_id:saved.id},created.id);
  assert.equal(market.catalog(db,{empresa:String(saved.id)}).vehiculos.length,1);
  assert.equal(market.catalog(db,{comuna:'Vitacura',tipo:'arriendo'}).vehiculos.length,1);
  assert.equal(market.catalog(db,{empresa:'9999'}).vehiculos.length,0);
  assert.throws(()=>companies.save(db,admin,{...company,vendedor_id:other.id},saved.id),/publicaciones asociadas/);
 } finally {db.close();}
});
