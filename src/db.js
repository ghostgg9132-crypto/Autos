// Base de datos SQLite embebida (node:sqlite, incluida en Node >= 22.13). Sin dependencias externas.
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'flota.db');

const CATEGORIAS = ['Combustible', 'Mantenimiento', 'Reparaciones', 'Neumáticos', 'Seguros y permisos', 'Otros'];
const TIPOS = ['Auto', 'Camioneta', 'Furgón', 'Camión', 'Moto'];
const COMBUSTIBLES = ['Gasolina', 'Diésel', 'Híbrido', 'Eléctrico', 'GNC'];
const ESTADOS = ['Activo', 'En taller', 'Inactivo'];
const PROPIEDAD = ['Propio', 'Leasing', 'Arrendado'];
const TIPOS_INCIDENTE = ['Multa / infracción', 'Choque / siniestro', 'Falla mecánica', 'Robo o daño', 'Pinchazo / neumático', 'Otro'];
const LICENCIAS = ['A1', 'A2', 'A3', 'A4', 'A5', 'B', 'C', 'D'];
// Documentos con fecha de vencimiento: [columna, nombre, género para "vencido/a"]
const DOCUMENTOS = [
  ['venc_permiso', 'Permiso de circulación', 'o'],
  ['venc_soap', 'SOAP', 'o'],
  ['venc_revision', 'Revisión técnica', 'a'],
  ['venc_seguro', 'Seguro', 'o'],
];

function columnas(db, tabla) { return db.prepare(`PRAGMA table_info(${tabla})`).all().map((c) => c.name); }
function agregarColumnas(db, tabla, defs) {
  const existentes = columnas(db, tabla);
  for (const [col, def] of defs) if (!existentes.includes(col)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${col} ${def}`);
}

function open() {
  if (DB_PATH !== ':memory:') {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(DB_PATH, 'a', 0o600);
    try { if (process.platform !== 'win32') fs.fchmodSync(fd, 0o600); }
    finally { fs.closeSync(fd); }
  }
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS conductores (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre         TEXT NOT NULL,
      rut            TEXT,
      telefono       TEXT,
      email          TEXT,
      licencia_clase TEXT,
      venc_licencia  TEXT,
      sede           TEXT,
      activo         INTEGER NOT NULL DEFAULT 1,
      notas          TEXT,
      creado_en      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS vehiculos (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      patente         TEXT NOT NULL UNIQUE,
      marca           TEXT,
      modelo          TEXT,
      anio            INTEGER,
      tipo            TEXT,
      combustible     TEXT,
      color           TEXT,
      sede            TEXT,
      conductor       TEXT,
      estado          TEXT NOT NULL DEFAULT 'Activo',
      km_actual       INTEGER NOT NULL DEFAULT 0,
      prox_servicio_km INTEGER,
      venc_seguro     TEXT,
      venc_revision   TEXT,
      notas           TEXT,
      creado_en       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS lecturas_km (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE,
      fecha       TEXT NOT NULL,
      km          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_lect_veh ON lecturas_km(vehiculo_id, fecha);

    CREATE TABLE IF NOT EXISTS gastos (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      vehiculo_id INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE,
      fecha       TEXT NOT NULL,
      categoria   TEXT NOT NULL,
      monto       REAL NOT NULL,
      litros      REAL,
      km          INTEGER,
      proveedor   TEXT,
      descripcion TEXT
    );
    CREATE INDEX IF NOT EXISTS ix_gastos_veh ON gastos(vehiculo_id, fecha);
    CREATE INDEX IF NOT EXISTS ix_gastos_fecha ON gastos(fecha);

    CREATE TABLE IF NOT EXISTS incidentes (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      vehiculo_id  INTEGER NOT NULL REFERENCES vehiculos(id) ON DELETE CASCADE,
      conductor_id INTEGER REFERENCES conductores(id) ON DELETE SET NULL,
      fecha        TEXT NOT NULL,
      tipo         TEXT NOT NULL,
      descripcion  TEXT,
      costo        REAL,
      estado       TEXT NOT NULL DEFAULT 'Abierto',
      fecha_cierre TEXT,
      creado_en    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS ix_inc_veh ON incidentes(vehiculo_id, fecha);
  `);

  // Migraciones: columnas nuevas de control (se agregan sin perder datos existentes)
  agregarColumnas(db, 'vehiculos', [
    ['vin', 'TEXT'], ['num_motor', 'TEXT'], ['area', 'TEXT'],
    ['conductor_id', 'INTEGER REFERENCES conductores(id) ON DELETE SET NULL'],
    ['propiedad', 'TEXT'], ['fecha_compra', 'TEXT'], ['valor_compra', 'REAL'],
    ['tarjeta_combustible', 'TEXT'], ['rendimiento_ref', 'REAL'],
    ['intervalo_km', 'INTEGER'], ['intervalo_meses', 'INTEGER'],
    ['km_ult_servicio', 'INTEGER'], ['fecha_ult_servicio', 'TEXT'],
    ['venc_permiso', 'TEXT'], ['venc_soap', 'TEXT'],
  ]);
  agregarColumnas(db, 'gastos', [['preventivo', 'INTEGER NOT NULL DEFAULT 0'], ['comprobante', 'TEXT']]);

  // Migración: conductores escritos como texto → tabla conductores
  const sinVincular = db.prepare("SELECT DISTINCT conductor FROM vehiculos WHERE conductor IS NOT NULL AND conductor <> '' AND conductor_id IS NULL").all();
  for (const { conductor } of sinVincular) {
    let c = db.prepare('SELECT id FROM conductores WHERE nombre = ?').get(conductor);
    if (!c) c = { id: db.prepare('INSERT INTO conductores (nombre) VALUES (?)').run(conductor).lastInsertRowid };
    db.prepare('UPDATE vehiculos SET conductor_id = ? WHERE conductor = ? AND conductor_id IS NULL').run(c.id, conductor);
  }
  db.exec("UPDATE vehiculos SET conductor = NULL WHERE conductor_id IS NOT NULL AND conductor IS NOT NULL");
  return db;
}

module.exports = { open, DB_PATH, CATEGORIAS, TIPOS, COMBUSTIBLES, ESTADOS, PROPIEDAD, TIPOS_INCIDENTE, LICENCIAS, DOCUMENTOS };
