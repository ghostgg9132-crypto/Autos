const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const localHosts = ['localhost', '127.0.0.1', '[::1]'];
const users = [
  ['admin-demo', 'Administración de prueba', 'admin'],
  ['vendedor-demo', 'Andina Movilidad · Demo', 'editor'],
  ['cliente-demo', 'Cliente de prueba', 'lector'],
  ['vendedor-sur', 'Ruta Austral · Demo', 'editor'],
  ['cliente-sur', 'Cliente de prueba sur', 'lector'],
];

const fleet = [
  ['vendedor-demo', 'Kia', 'Morning', 2024, 'Citycar', 'Santiago', 'Manual', 'Bencina', 5, 'compacto', 24900, 0, 120000, 250,
    'Auto compacto para moverse por Santiago. Entrega en punto acordado dentro de la comuna. Incluye aire acondicionado y conexión Bluetooth.'],
  ['vendedor-demo', 'Toyota', 'Corolla Cross', 2025, 'SUV', 'Santiago', 'Automática', 'Híbrido', 5, 'suv', 44900, 20990000, 200000, 300,
    'SUV familiar híbrido con maletero para escapadas. Incluye cámara de retroceso, climatizador y control de crucero.'],
  ['vendedor-demo', 'Toyota', 'Hilux', 2024, 'Camioneta', 'Antofagasta', 'Manual', 'Diésel', 5, 'camioneta', 59900, 0, 320000, 300,
    'Camioneta doble cabina para trabajo o equipaje voluminoso. Confirme el lugar de retiro al coordinar la entrega.'],
  ['vendedor-demo', 'Hyundai', 'Staria', 2024, 'Van de pasajeros', 'Providencia', 'Automática', 'Diésel', 9, 'van', 79900, 0, 320000, 350,
    'Van para equipos o viajes familiares. Interior amplio, aire acondicionado trasero y espacio para equipaje.'],
  ['vendedor-demo', 'BYD', 'Dolphin', 2025, 'Hatchback', 'Las Condes', 'Automática', 'Eléctrico', 5, 'electrico', 38900, 16990000, 180000, 200,
    'Eléctrico compacto con cable de carga. Consulte los puntos de carga antes de salir de la ciudad.'],
  ['vendedor-demo', 'Nissan', 'Kicks', 2025, 'Crossover', 'Viña del Mar', 'Automática', 'Bencina', 5, 'suv', 0, 15990000, 0, 0,
    'Crossover urbano disponible para venta. Coordine una revisión presencial con el vendedor.'],
  ['vendedor-sur', 'Honda', 'CB500X', 2024, 'Moto', 'Puerto Varas', 'Manual', 'Bencina', 2, 'moto', 31900, 6690000, 150000, 250,
    'Motocicleta de turismo para rutas pavimentadas. Entrega en punto por coordinar en Puerto Varas.'],
  ['vendedor-sur', 'Ford', 'Ranger', 2025, 'Camioneta', 'Temuco', 'Automática', 'Diésel', 5, 'camioneta', 65900, 32990000, 300000, 300,
    'Camioneta doble cabina con control de estabilidad. Útil para viajes regionales y carga ligera.'],
  ['vendedor-sur', 'Peugeot', 'Partner', 2024, 'Furgón de carga', 'Concepción', 'Manual', 'Diésel', 2, null, 49900, 0, 200000, 300,
    'Furgón de dos plazas con zona de carga cerrada. Consulte las dimensiones de carga antes de reservar.'],
  ['vendedor-sur', 'Kia', 'Soluto', 2024, 'Sedán', 'Puerto Montt', 'Manual', 'Bencina', 5, null, 29900, 10590000, 120000, 250,
    'Sedán de cinco plazas, apropiado para traslados urbanos y rutas regionales.'],
  ['vendedor-sur', 'Peugeot', 'Boxer Motorhome', 2023, 'Motorhome', 'Puerto Varas', 'Manual', 'Diésel', 4, null, 125000, 0, 450000, 250,
    'Casa rodante con cocina y camas. Coordine una inducción en el punto de retiro.'],
  ['vendedor-sur', 'Isuzu', 'NQR', 2024, 'Camión ligero', 'Concepción', 'Manual', 'Diésel', 3, null, 105000, 39990000, 500000, 250,
    'Camión liviano para carga programada. Revise la licencia exigida y las dimensiones de la carrocería con el vendedor.'],
];

function validateTarget() {
  if (process.env.NODE_ENV !== 'development' || process.env.PAYMENT_MODE !== 'demo' || process.env.EMAIL_ENABLED !== '0') {
    throw new Error('La carga de muestra requiere NODE_ENV=development, PAYMENT_MODE=demo y EMAIL_ENABLED=0.');
  }
  let selected;
  try {
    selected = new URL(process.env.APP_URL || '');
  } catch {
    throw new Error('Indique APP_URL con la dirección explícita de localhost.');
  }
  const host = process.env.HOST || '127.0.0.1';
  if (!localHosts.includes(selected.hostname) || selected.protocol !== 'http:' || selected.href !== selected.origin + '/' ||
      !['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('La carga de muestra solo puede ejecutarse con un servidor local.');
  }
  const file = process.env.DB_PATH || '';
  if (!path.isAbsolute(file) || path.extname(file) !== '.db') {
    throw new Error('Indique un DB_PATH absoluto que termine en .db y apunte a un archivo nuevo.');
  }
  if (['', '-wal', '-shm', '-journal'].some(extension => fs.existsSync(file + extension))) {
    throw new Error('El archivo de base debe ser nuevo. La carga de muestra no altera una base existente.');
  }
  return file;
}

function seed() {
  const dbFile = validateTarget();
  const { open } = require('./db');
  const auth = require('./auth');
  const accounts = require('./accounts');
  const market = require('./market');
  const suggestedPassword = process.env.MARKET_DEMO_PASSWORD;
  if (suggestedPassword !== undefined) {
    const invalid = auth.validarPassword(suggestedPassword);
    if (invalid) throw new Error(invalid);
  }

  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.closeSync(fs.openSync(dbFile, 'wx', 0o600));
  let db;
  try {
    db = open();
    auth.initAuth(db);
    accounts.init(db);
    market.init(db);

    const insertUser = db.prepare('INSERT INTO usuarios (usuario,nombre,rol,password_hash,email,alta_manual) VALUES (?,?,?,?,?,1)');
    const identities = users.map(([usuario, nombre, rol]) => {
      const password = suggestedPassword ?? 'Flota-demo-' + randomBytes(15).toString('base64url');
      const inserted = insertUser.run(usuario, nombre, rol, auth.hashPassword(password), usuario + '@flota.example');
      return { id: Number(inserted.lastInsertRowid), usuario, nombre, rol, password };
    });
    const byName = new Map(identities.map(user => [user.usuario, user]));
    const listings = (process.env.MARKET_DEMO_EMPTY === '1' ? [] : fleet).map((entry, index) => {
      const [seller, marca, modelo, anio, categoria, comuna, transmision, combustible, asientos, image, tarifa, precio, garantia, kilometros, descripcion] = entry;
      const publicado = true;
      return market.saveListing(db, identities.find(user => user.rol === 'admin'), {
        vendedor_id: byName.get(seller).id,
        marca, modelo, anio, categoria, comuna, transmision, combustible, asientos, descripcion,
        patente: 'ZZZX' + String(index + 1).padStart(2, '0'),
        foto_ejemplo: image || '', renta: tarifa > 0, venta: precio > 0,
        tarifa, precio, garantia, kilometros, publicado,
      });
    });
    return {
      db: dbFile,
      cuentas: identities.map(({ usuario, rol, password }) => ({ usuario, rol, password })),
      publicaciones: listings.length,
    };
  } catch (error) {
    db?.close();
    db = undefined;
    for (const extension of ['', '-wal', '-shm', '-journal']) {
      try { fs.unlinkSync(dbFile + extension); } catch {}
    }
    throw error;
  } finally {
    db?.close();
  }
}

try {
  console.log(JSON.stringify(seed(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
