require('./config');
const auth = require('./auth');
const accounts = require('./accounts');
const { open } = require('./db');

function run() {
  const { ADMIN_EMAIL, ADMIN_NAME, ADMIN_USER = 'admin' } = process.env;
  const args = process.argv.slice(2);
  const reset = args.length === 1 && args[0] === '--restablecer';
  if (args.length && !reset) throw new Error('El único argumento disponible es --restablecer.');
  if (!/^[a-z0-9._-]{3,30}$/.test(ADMIN_USER)) throw new Error('ADMIN_USER debe tener de 3 a 30 letras sin tilde, números, puntos o guiones.');

  const db = open();
  let enlace;
  try {
    auth.initAuth(db);
    accounts.init(db);
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(ADMIN_USER);
      let id = existing?.id;
      if (existing) {
        if (existing.rol !== 'admin' || !existing.activo || existing.registro_pendiente) {
          throw new Error('Ese usuario ya existe y no corresponde a un administrador habilitado.');
        }
        if (existing.password_hash && (existing.email_verificado || existing.alta_manual) && !reset) {
          throw new Error('Ese administrador ya tiene acceso. Para restablecer su contraseña, use --restablecer.');
        }
      } else {
        if (reset) throw new Error('Ese administrador no existe. Quite --restablecer para crearlo.');
        const nombre = ADMIN_NAME?.trim();
        if (!nombre || nombre.length < 2 || nombre.length > 120 || /[\u0000-\u001f\u007f]/.test(nombre)) {
          throw new Error('Configure ADMIN_NAME con un nombre de 2 a 120 caracteres.');
        }
        const email = ADMIN_EMAIL ? accounts.emailFor(db, ADMIN_EMAIL) : null;
        id = Number(db.prepare("INSERT INTO usuarios (usuario,nombre,rol,password_hash,email,alta_manual) VALUES (?,?,'admin','',?,1)")
          .run(ADMIN_USER, nombre, email).lastInsertRowid);
      }
      enlace = accounts.manualLink(db, id);
      auth.log(db, { id, usuario: ADMIN_USER }, existing ? 'Generó enlace de administrador desde consola' : 'Creó administrador desde consola');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
  console.log('Usuario administrador: ' + ADMIN_USER);
  console.log('Abra este enlace privado de un solo uso para elegir su contraseña. Vence en 24 horas.');
  console.log(enlace);
}

try { run(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
