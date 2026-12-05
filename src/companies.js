const { rut } = require('../public/js/validacion');
const { validEmail } = require('./config');
const fail=(status,message)=>Object.assign(new Error(message),{status});
function init(db){
 db.exec(`CREATE TABLE IF NOT EXISTS empresas_mercado (
  id INTEGER PRIMARY KEY, razon_social TEXT NOT NULL, rut TEXT NOT NULL UNIQUE,
  vendedor_id INTEGER NOT NULL REFERENCES usuarios(id), email TEXT NOT NULL DEFAULT '', telefono TEXT NOT NULL DEFAULT '',
  direccion TEXT NOT NULL DEFAULT '', activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
 ); CREATE INDEX IF NOT EXISTS ix_empresas_vendedor ON empresas_mercado(vendedor_id);`);
 if(!db.prepare('PRAGMA table_info(publicaciones)').all().some(x=>x.name==='empresa_id')) db.exec('ALTER TABLE publicaciones ADD COLUMN empresa_id INTEGER REFERENCES empresas_mercado(id)');
}
function list(db,user){
 if(user.rol!=='admin')throw fail(403,'Solo el administrador puede consultar empresas.');
 return db.prepare(`SELECT e.*,u.nombre AS vendedor FROM empresas_mercado e
   JOIN usuarios u ON u.id=e.vendedor_id ORDER BY e.razon_social`).all();
}
function save(db,user,b,id){
 if(user.rol!=='admin')throw fail(403,'Solo el administrador puede crear o modificar empresas.');
 const nombre=typeof b.razon_social==='string'?b.razon_social.trim().replace(/\s+/g,' '):'';
 if(nombre.length<3||nombre.length>140||/[\x00-\x1f\x7f]/.test(nombre))throw fail(400,'Ingrese una razón social de entre 3 y 140 caracteres.');
 const normalRut=b.independiente===true && nombre==='Independiente' ? 'independiente' : rut(b.rut);
 if(!normalRut)throw fail(400,'Ingrese un RUT válido, incluyendo su dígito verificador.');
 const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
 if(email && !validEmail(email))throw fail(400,'Ingrese un correo de empresa válido o deje el campo vacío.');
 const tel=typeof b.telefono==='string'?b.telefono.trim():'';
 if(tel&&!/^\+?[0-9][0-9 ()-]{6,19}$/.test(tel))throw fail(400,'Ingrese un teléfono válido con 7 a 20 caracteres, o deje el campo vacío.');
 const direccion=typeof b.direccion==='string'?b.direccion.trim():'';
 if(direccion.length>200||/[\x00-\x1f\x7f]/.test(direccion))throw fail(400,'Revise la dirección: permite hasta 200 caracteres.');
 const prior=id?db.prepare('SELECT * FROM empresas_mercado WHERE id=?').get(id):null;
 if(id&&!prior)throw fail(404,'La empresa ya no existe.');
 if(db.prepare('SELECT 1 FROM empresas_mercado WHERE rut=? AND id<>?').get(normalRut,id||0))throw fail(409,'Ya existe una empresa registrada con este RUT.');
 const vendedor=prior?.vendedor_id ?? user.id;
 const activo=b.activo===false||b.activo===0||b.activo==='0'?0:1;
 if(id)db.prepare('UPDATE empresas_mercado SET razon_social=?,rut=?,vendedor_id=?,email=?,telefono=?,direccion=?,activo=? WHERE id=?').run(nombre,normalRut,vendedor,email,tel,direccion,activo,id);
 else id=Number(db.prepare('INSERT INTO empresas_mercado(razon_social,rut,vendedor_id,email,telefono,direccion,activo) VALUES(?,?,?,?,?,?,?)').run(nombre,normalRut,vendedor,email,tel,direccion,activo).lastInsertRowid);
 return db.prepare('SELECT id,razon_social,rut,vendedor_id,email,telefono,direccion,activo FROM empresas_mercado WHERE id=?').get(id);
}
module.exports={init,list,save};
