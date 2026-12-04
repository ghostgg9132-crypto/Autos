const crypto = require('node:crypto');
const auth = require('./auth');
const mail = require('./mail');
const { origin, validEmail } = require('./config');
const { temporal } = require('../public/js/borrador-cotizacion');

const bad = (status, message) => Object.assign(new Error(message), { status });
const normalizeEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const registrationMessage = 'Si la dirección admite el registro, recibirá un enlace para verificar su correo. Revise su bandeja de entrada y el correo no deseado. Si ya tiene una cuenta, use «Iniciar sesión» u «Olvidé mi contraseña».';
const resetMessage = 'Si el correo está asociado a una cuenta activa, recibirá un enlace con instrucciones. Revise su bandeja de entrada y el correo no deseado. El enlace para restablecer la contraseña vence en 30 minutos.';
const invalidLink = 'Este enlace ya se usó, venció o no coincide con la solicitud. Use «Solicitar otro enlace» para continuar.';
const ttl = { registro: 24 * 60 * 60 * 1000, activar: 24 * 60 * 60 * 1000, recuperar: 30 * 60 * 1000, cambiar: 30 * 60 * 1000 };

function init(db) {
  const columns = db.prepare('PRAGMA table_info(usuarios)').all().map((c) => c.name);
  if (!columns.includes('email')) db.exec('ALTER TABLE usuarios ADD COLUMN email TEXT');
  if (!columns.includes('email_verificado')) db.exec('ALTER TABLE usuarios ADD COLUMN email_verificado INTEGER NOT NULL DEFAULT 0');
  if (!columns.includes('registro_pendiente')) db.exec('ALTER TABLE usuarios ADD COLUMN registro_pendiente INTEGER NOT NULL DEFAULT 0');
  if (!columns.includes('alta_manual')) db.exec('ALTER TABLE usuarios ADD COLUMN alta_manual INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS ix_usuario_email ON usuarios(email COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS enlaces_cuenta (
      token_hash TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL, email TEXT NOT NULL, expira INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_enlaces_expira ON enlaces_cuenta(expira);
    CREATE TABLE IF NOT EXISTS limites_cuenta (clave TEXT PRIMARY KEY, cuenta INTEGER NOT NULL, expira INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_limites_expira ON limites_cuenta(expira);
    UPDATE usuarios SET registro_pendiente=0
      WHERE rol IN ('lector','editor') AND activo=1 AND email_verificado=1 AND registro_pendiente=1
      AND alta_manual=0 AND password_hash<>'' AND usuario LIKE 'web-%' AND length(usuario)=24
      AND substr(usuario,5) NOT GLOB '*[^a-f0-9]*';
  `);
  if (!db.prepare('PRAGMA table_info(enlaces_cuenta)').all().some(column => column.name === 'borrador_cotizacion')) {
    db.exec('ALTER TABLE enlaces_cuenta ADD COLUMN borrador_cotizacion TEXT');
  }
}

function limit(db, group, key, max, minutes) {
  const now = Date.now();
  db.prepare('DELETE FROM limites_cuenta WHERE expira <= ?').run(now);
  const row = db.prepare(`INSERT INTO limites_cuenta VALUES (?,1,?) ON CONFLICT(clave)
    DO UPDATE SET cuenta = MIN(cuenta + 1, ?) RETURNING cuenta`).get(group + ':' + hash(String(key)), now + minutes * 60000, max + 1);
  return row.cuenta <= max;
}

function emailFor(db, value, id = -1) {
  const email = normalizeEmail(value);
  if (!validEmail(email)) throw bad(400, 'Ingrese un correo válido.');
  if (db.prepare('SELECT 1 FROM usuarios WHERE email = ? COLLATE NOCASE AND id <> ?').get(email, id)) {
    throw bad(409, 'Ese correo ya está asociado a una cuenta.');
  }
  return email;
}

function draftOnLink(serialized) {
  try { return temporal(JSON.parse(serialized)); } catch { return null; }
}

async function sendLink(db, user, kind, draft) {
  if (!mail.configured) throw bad(503, 'El servicio de correo aún no está configurado.');
  if (!user.activo || !user.email) throw bad(400, 'La cuenta debe estar activa y tener un correo.');
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hash(token);
  const now = Date.now();
  db.prepare('DELETE FROM enlaces_cuenta WHERE expira <= ?').run(now);
  const previous = kind === 'registro' && !draft
    ? db.prepare("SELECT borrador_cotizacion FROM enlaces_cuenta WHERE usuario_id=? AND tipo='registro' AND borrador_cotizacion IS NOT NULL ORDER BY expira DESC LIMIT 1").get(user.id)
    : null;
  const selection = kind === 'registro' ? temporal(draft) || draftOnLink(previous?.borrador_cotizacion) : null;
  db.prepare('INSERT INTO enlaces_cuenta (token_hash,usuario_id,tipo,email,expira,borrador_cotizacion) VALUES (?,?,?,?,?,?)')
    .run(tokenHash, user.id, kind, user.email, now + ttl[kind], selection ? JSON.stringify(selection) : null);
  try {
    await mail.send(user.email, kind, { url:origin + '/acceso#' + kind + '=' + token });
  } catch (error) {
    db.prepare('DELETE FROM enlaces_cuenta WHERE token_hash = ?').run(tokenHash);
    throw error;
  }
}

// El llamador agrupa la emisión del enlace con el alta o el registro de la acción.
function manualLink(db, id) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare("DELETE FROM enlaces_cuenta WHERE usuario_id = ?").run(id);
  db.prepare("INSERT INTO enlaces_cuenta (token_hash,usuario_id,tipo,email,expira) VALUES (?,?,'alta_manual','',?)").run(hash(token), id, Date.now() + ttl.activar);
  return origin + '/acceso#alta=' + token;
}


function requestRegistration(db, body) {
  if (!mail.configured) throw bad(503, 'El registro por correo no está disponible en este momento.');
  if (body.perfil !== undefined && body.perfil !== 'lector') throw bad(400, 'El registro público es para cuentas de cliente. Solicite acceso de vendedor al administrador.');
  const email = normalizeEmail(body.email);
  if (!validEmail(email)) throw bad(400, 'Ingrese un correo válido.');
  const draft = temporal(body.borrador);
  if (!limit(db, 'registro-email', email, 3, 30)) return { mensaje: registrationMessage };
  setImmediate(async () => {
    try {
      const existing = db.prepare('SELECT * FROM usuarios WHERE email = ? COLLATE NOCASE').get(email);
      if (existing) {
        if (existing.activo && existing.registro_pendiente && !existing.email_verificado &&
            !existing.alta_manual && /^web-[a-f0-9]{20}$/.test(existing.usuario)) await sendLink(db, existing, 'registro', draft);
        return;
      }
      if (!limit(db, 'registro-global', 'portal', 60, 60)) return;
      db.prepare("DELETE FROM usuarios WHERE registro_pendiente = 1 AND alta_manual = 0 AND email_verificado = 0 AND creado_en < datetime('now','localtime','-7 days') AND id NOT IN (SELECT usuario_id FROM enlaces_cuenta WHERE expira > ?)").run(Date.now());
      const alias = 'web-' + crypto.randomBytes(10).toString('hex');
      const account = db.prepare("INSERT INTO usuarios (usuario,nombre,rol,password_hash,email,registro_pendiente) VALUES (?,'Registro web','lector','',?,1) ON CONFLICT DO NOTHING RETURNING *").get(alias, email);
      if (account) await sendLink(db, account, 'registro', draft);
    } catch (error) {
      if (!error.status) console.error('Error al preparar el registro:', error.code || error.name);
    }
  });
  return { mensaje: registrationMessage };
}

function requestReset(db, body) {
  if (!mail.configured) throw bad(503, 'La recuperación por correo no está disponible en este momento.');
  const email = normalizeEmail(body.email);
  const allowedEmail = validEmail(email) && limit(db, 'recuperar-email', email, 3, 30);
  if (allowedEmail) setImmediate(async () => {
    const user = db.prepare('SELECT * FROM usuarios WHERE email = ? COLLATE NOCASE AND activo = 1').get(email);
    if (user && (user.email_verificado || (user.rol !== 'admin' && !user.alta_manual &&
        !db.prepare("SELECT 1 FROM enlaces_cuenta WHERE usuario_id = ? AND tipo = 'alta_manual'").get(user.id)))) {
      const kind = user.email_verificado ? 'recuperar' : user.registro_pendiente && !user.password_hash ? 'registro' : 'activar';
      await sendLink(db, user, kind).catch(() => {});
    }
  });
  return { mensaje: resetMessage };
}

async function requestChange(db, user, body) {
  if (!limit(db, 'cambiar', user.id, 5, 15)) throw bad(429, 'Espere antes de volver a intentarlo.');
  const account = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(user.id);
  if (!auth.verifyPassword(body.actual, account.password_hash)) throw bad(400, 'La contraseña actual no es correcta.');
  if (!mail.configured || !account.email_verificado) {
    if (body.nueva !== body.repetir) throw bad(400, 'Las contraseñas no coinciden.');
    const error = auth.validarPassword(body.nueva);
    if (error) throw bad(400, error);
    if (body.nueva === body.actual) throw bad(400, 'Elija una contraseña distinta de la actual.');
    guardarPassword(db, account.id, user, body.nueva);
    return { cambiado: true, mensaje: 'Contraseña actualizada. Inicie sesión con la clave nueva.' };
  }
  await sendLink(db, account, 'cambiar');
  return { mensaje: 'Revise su correo para confirmar el cambio de contraseña.' };
}

function guardarPassword(db, id, actor, nueva) {
  const passwordHash = auth.hashPassword(nueva);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE usuarios SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    db.prepare('DELETE FROM enlaces_cuenta WHERE usuario_id = ?').run(id);
    db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(id);
    auth.log(db, actor, 'Actualizó su contraseña');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function complete(db, body) {
  if (typeof body.token !== 'string' || !/^[\w-]{43}$/.test(body.token)) throw bad(400, invalidLink);
  if (body.nueva !== body.repetir) throw bad(400, 'Las contraseñas no coinciden.');
  const error = auth.validarPassword(body.nueva);
  if (error) throw bad(400, error);
  const token = db.prepare(`SELECT l.*, u.usuario, u.rol, u.password_hash, u.email_verificado, u.registro_pendiente FROM enlaces_cuenta l
    JOIN usuarios u ON u.id = l.usuario_id WHERE l.token_hash = ? AND l.expira > ?
    AND u.activo = 1 AND ((l.tipo = 'alta_manual' AND (u.alta_manual = 1 OR u.registro_pendiente = 0)) OR
      (l.tipo <> 'alta_manual' AND u.email = l.email))`).get(hash(body.token), Date.now());
  if (!token || token.tipo !== body.tipo) throw bad(400, invalidLink);
  let nombre = null;
  if (token.tipo === 'registro') {
    if (!token.registro_pendiente || token.email_verificado || token.rol === 'admin' ||
        !/^web-[a-f0-9]{20}$/.test(token.usuario)) throw bad(400, invalidLink);
    nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
    if (nombre.length < 2 || nombre.length > 120 || /[\u0000-\u001f\u007f]/.test(nombre)) {
      throw bad(400, 'Ingrese un nombre de 2 a 120 caracteres.');
    }
  }
  if (auth.verifyPassword(body.nueva, token.password_hash)) throw bad(400, 'Elija una contraseña distinta de la actual.');
  const passwordHash = auth.hashPassword(body.nueva);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('DELETE FROM enlaces_cuenta WHERE token_hash = ? AND expira > ?').run(token.token_hash, Date.now()).changes) throw bad(400, invalidLink);
    if (token.tipo === 'alta_manual') {
      db.prepare('UPDATE usuarios SET password_hash = ?, alta_manual = 1 WHERE id = ?').run(passwordHash, token.usuario_id);
    } else {
      db.prepare("UPDATE usuarios SET password_hash = ?, email_verificado = 1, nombre = COALESCE(?, nombre), registro_pendiente = CASE WHEN ? = 'registro' THEN 0 ELSE registro_pendiente END, rol = CASE WHEN ? = 'registro' THEN 'lector' ELSE rol END WHERE id = ?")
        .run(passwordHash, nombre, token.tipo, token.tipo, token.usuario_id);
    }
    db.prepare('DELETE FROM enlaces_cuenta WHERE usuario_id = ?').run(token.usuario_id);
    db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(token.usuario_id);
    const accion = { registro: 'Verificó su correo y solicitó acceso', activar: 'Verificó su correo y activó la cuenta',
      alta_manual: 'Definió su contraseña con un enlace de administración' };
    auth.log(db, { id: token.usuario_id, usuario: token.usuario }, accion[token.tipo] || 'Actualizó su contraseña por correo');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (token.tipo === 'registro') {
    const draft = draftOnLink(token.borrador_cotizacion);
    return { mensaje: 'Su correo ya está verificado. Ya puede iniciar sesión.', ...(draft ? { borrador:draft } : {}) };
  }
  if (token.tipo === 'alta_manual') return token.registro_pendiente
    ? { mensaje: 'Su contraseña se guardó. Un administrador debe aprobar su cuenta antes de que pueda entrar.', codigo: 'APROBACION_PENDIENTE' }
    : { mensaje: 'Ya puede iniciar sesión con su nombre de usuario.' };
  if (token.tipo === 'activar' && token.registro_pendiente) {
    return { mensaje: 'Su correo ya está verificado y su contraseña se guardó. Un administrador debe aprobar su cuenta para que pueda entrar.', codigo: 'APROBACION_PENDIENTE' };
  }
  void mail.send(token.email, 'actualizada').catch(() => {});
  return { mensaje: token.registro_pendiente ? 'Su contraseña se guardó. Para entrar, todavía debe esperar la aprobación de un administrador.' : 'Contraseña guardada. Ya puede iniciar sesión.' };
}

module.exports = { init, limit, emailFor, bad, sendLink, manualLink, requestChange, requestReset, requestRegistration, complete };
