const { production } = require('./config');
const { open } = require('./db');
const { backup, DatabaseSync } = require('node:sqlite');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const magic = Buffer.from('FLOTA01\0');
const headerLength = magic.length + 12;
const tagLength = 16;

function backupKey(required) {
  const value = process.env.BACKUP_ENCRYPTION_KEY || '';
  if (!value && !required) return null;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Configure BACKUP_ENCRYPTION_KEY con 32 bytes codificados en base64.');
  return Buffer.from(value, 'base64');
}

function checkSqlite(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('La copia no pasó la verificación de integridad.');
  } finally { db.close(); }
}

async function encrypt(input, output, key) {
  const nonce = randomBytes(12);
  const header = Buffer.concat([magic, nonce]);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(header);
  fs.writeFileSync(output, header, { flag: 'wx', mode: 0o600 });
  await pipeline(fs.createReadStream(input), cipher, fs.createWriteStream(output, { flags: 'a' }));
  fs.appendFileSync(output, cipher.getAuthTag());
}

async function decrypt(input, output, key) {
  const fd = fs.openSync(input, 'r');
  const header = Buffer.alloc(headerLength);
  const tag = Buffer.alloc(tagLength);
  let end;
  try {
    end = fs.fstatSync(fd).size - tagLength;
    if (end <= headerLength || fs.readSync(fd, header, 0, headerLength, 0) !== headerLength ||
        fs.readSync(fd, tag, 0, tagLength, end) !== tagLength || !magic.equals(header.subarray(0, magic.length))) {
      throw new Error('Formato de respaldo inválido.');
    }
  } finally { fs.closeSync(fd); }
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(magic.length));
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(input, { start: headerLength, end: end - 1 }), decipher,
      fs.createWriteStream(output, { flags: 'wx', mode: 0o600 }));
  } catch { throw new Error('El respaldo no pudo autenticarse. Revise la clave y la integridad del archivo.'); }
}

async function withTemp(dir, operation) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = fs.mkdtempSync(path.join(dir, '.flota-respaldo-'));
  try { await operation(temp); }
  finally {
    for (const name of fs.readdirSync(temp)) fs.unlinkSync(path.join(temp, name));
    fs.rmdirSync(temp);
  }
}

async function run() {
  const [first, input, output] = process.argv.slice(2);
  if (first === '--restaurar') {
    if (!input || !output) throw new Error('Use --restaurar <respaldo.db.enc> <copia-nueva.db>.');
    const key = backupKey(true);
    const destination = path.resolve(output);
    if (fs.existsSync(destination)) throw new Error('La ruta de restauración debe ser nueva.');
    await withTemp(path.dirname(destination), async (temp) => {
      const partial = path.join(temp, 'restaurada.db');
      await decrypt(path.resolve(input), partial, key);
      checkSqlite(partial);
      fs.linkSync(partial, destination);
    });
    console.log('Copia restaurada y verificada en ' + destination);
    return;
  }
  const key = backupKey(production);
  const dir = path.resolve(first || 'backups');
  const destination = path.join(dir, 'flota-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db' + (key ? '.enc' : ''));
  await withTemp(dir, async (temp) => {
    const partial = path.join(temp, 'flota.db');
    const db = open();
    try { await backup(db, partial); } finally { db.close(); }
    checkSqlite(partial);
    fs.chmodSync(partial, 0o600);
    const encrypted = partial + '.enc';
    if (key) await encrypt(partial, encrypted, key);
    fs.linkSync(key ? encrypted : partial, destination);
  });
  console.log('Respaldo verificado en ' + destination);
}
run().catch((error) => { console.error(error.message); process.exitCode = 1; });
