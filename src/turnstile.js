const { createHash } = require('node:crypto');
const { production, origin } = require('./config');

const sitekey = (process.env.TURNSTILE_SITE_KEY || '').trim();
const secret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
const isTestKey = (value) => /^[123]x0+[A-Z]{2}$/.test(value);
const test = !production && isTestKey(sitekey) && isTestKey(secret);
const hostname = new URL(origin).hostname;
const endpoint = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const error = (status, message, codigo) => Object.assign(new Error(message), { status, codigo });
const rejected = () => error(403, 'Cloudflare no pudo validar esta solicitud. Vuelva a pulsar el botón para iniciar una verificación nueva.', 'TURNSTILE_RECHAZADO');
const unavailable = () => error(503, 'El portal no pudo contactar el servicio de verificación de Cloudflare. Intente nuevamente en unos minutos.', 'TURNSTILE_NO_DISPONIBLE');
let pending = 0;

if (!!sitekey !== !!secret || (production && (!sitekey || isTestKey(sitekey) || isTestKey(secret)))) {
  throw new Error('Configure TURNSTILE_SITE_KEY y TURNSTILE_SECRET_KEY reales para producción.');
}

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS desafios_usados (token_hash TEXT PRIMARY KEY, expira INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS ix_desafios_expira ON desafios_usados(expira);
  `);
}

async function check(db, token, action) {
  if (!sitekey) return;
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048 || /\s/.test(token)) throw rejected();
  const digest = createHash('sha256').update(token).digest('hex');
  if (!test) {
    db.prepare('DELETE FROM desafios_usados WHERE expira <= ?').run(Date.now());
    if (db.prepare('SELECT 1 FROM desafios_usados WHERE token_hash = ?').get(digest)) throw rejected();
  }
  if (pending >= 16) throw unavailable();
  pending++;
  let result;
  try {
    const res = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({ secret, response: token }),
    });
    if (!res.ok) throw unavailable();
    result = await res.json();
    if (typeof result?.success !== 'boolean') throw unavailable();
  } catch {
    throw unavailable();
  } finally {
    pending--;
  }
  if (!result.success) {
    const codes = Array.isArray(result['error-codes']) ? result['error-codes'] : [];
    if (codes.some((code) => ['internal-error', 'invalid-input-secret', 'missing-input-secret'].includes(code))) throw unavailable();
    throw rejected();
  }
  if (test) {
    // Las claves oficiales de prueba devuelven un hostname fijo y omiten action.
    if (result.hostname !== 'example.com') throw rejected();
    return;
  }
  if (result.hostname !== hostname || result.action !== action) throw rejected();
  const consumed = db.prepare('INSERT OR IGNORE INTO desafios_usados VALUES (?,?)').run(digest, Date.now() + 310_000);
  if (!consumed.changes) throw rejected();
}

module.exports = { sitekey, init, check };
