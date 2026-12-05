const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createHmac } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { DatabaseSync } = require('node:sqlite');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const testPassword = 'Clave exclusivamente de prueba 2026';
const market = '/api/mercado';
const route = (order, suffix = '') => market + '/pedidos/' + order.id + suffix;

function dateAfter(today, days) {
  const base = new Date(today + 'T12:00:00.000Z');
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

async function testServer() {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-flota-mercado-'));
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  const origin = 'http://127.0.0.1:' + port;
  const env = { ...process.env, NODE_ENV: 'development', EMAIL_ENABLED: '0', PAYMENT_MODE: 'demo',
    APP_URL: origin, APP_DOMAIN: '', PORT: String(port), HOST: '127.0.0.1', DB_PATH: path.join(dbDir, 'mercado-test.db'),
    TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '', CONTACT_EMAIL: '', MARKET_DEMO_PASSWORD: testPassword };
  let child, closed;
  const teardown = async () => {
    if (child) {
      child.kill();
      await closed;
    }
    fs.rmSync(dbDir, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    const seed = spawnSync(process.execPath, ['src/market-seed.js'], { cwd: root, env, encoding: 'utf8', timeout: 15000 });
    assert.equal(seed.status, 0, seed.stderr || String(seed.error || ''));
    const customers = new DatabaseSync(env.DB_PATH);
    try {
      customers.exec("UPDATE usuarios SET email_verificado=1 WHERE rol='lector'");
      customers.exec("UPDATE publicaciones SET vendedor_id=(SELECT id FROM usuarios WHERE usuario='vendedor-demo') WHERE modelo='Morning'");
    }
    finally { customers.close(); }
    const again = spawnSync(process.execPath, ['src/market-seed.js'], { cwd: root, env, encoding: 'utf8', timeout: 15000 });
    assert.notEqual(again.status, 0, 'La carga CLI debe rechazar una base existente.');
    child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
    closed = once(child, 'close');
    let errors = '';
    child.stderr.on('data', (chunk) => { errors += chunk; });
    let ready = false;
    for (let attempt = 0; attempt < 45; attempt++) {
      if (child.exitCode !== null) break;
      try {
        const health = await fetch(origin + '/salud', { signal: AbortSignal.timeout(650) });
        if (health.ok) {
          ready = true;
          break;
        }
      } catch {}
      await wait(80);
    }
    assert.ok(ready, 'El servidor no empezó a escuchar. ' + errors);
    return { origin, env, teardown };
  } catch (error) {
    await teardown();
    throw error;
  }
}

test('Catálogo, permisos por cuenta y pagos de arriendo y compra', { timeout: 55000 }, async (t) => {
  const { origin, env, teardown } = await testServer();
  t.after(teardown);

  async function call(url, { cookie, body, method, code = 200, headers } = {}) {
    const reqHeaders = { ...(body !== undefined ? { 'Content-Type': 'application/json', Origin: origin } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...headers };
    const response = await fetch(origin + url, {
      method: method || (body === undefined ? 'GET' : 'POST'), redirect: 'manual', headers: reqHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.text();
    if (code !== null) assert.equal(response.status, code, url + ' ' + JSON.stringify(data));
    return { data, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const { data: catalog } = await call(market + '/catalogo?tipo=arriendo');
  assert.equal(catalog.modo, 'demo');
  assert.ok(catalog.vehiculos.length >= 8);
  assert.ok(catalog.categorias.length >= 15);
  assert.deepEqual(catalog.proveedores.map(provider => provider.id).sort(), ['flow', 'mercadopago']);
  const morning = catalog.vehiculos.find(car => car.marca === 'Kia' && car.modelo === 'Morning');
  const corolla = catalog.vehiculos.find(car => car.marca === 'Toyota' && car.modelo === 'Corolla Cross');
  const listingOtherSeller = catalog.vehiculos.find(car => car.marca === 'Ford' && car.modelo === 'Ranger');
  assert.ok(morning && corolla && listingOtherSeller);
  const { data: detail } = await call(market + '/vehiculos/' + morning.id);
  assert.equal(detail.id, morning.id);
  assert.ok(!Object.hasOwn(detail, 'patente'), 'La ficha pública no debe ofrecer el identificador privado del vehículo.');
  const search = await call(market + '/catalogo?tipo=arriendo&comuna=' + encodeURIComponent(morning.comuna) + '&q=morning');
  assert.deepEqual(search.data.vehiculos.map(car => car.id), [morning.id]);

  const login = async (usuario, expected) => {
    const { cookie } = await call('/api/login', { body: { usuario, password: testPassword } });
    assert.ok(cookie);
    const me = await call('/api/me', { cookie });
    assert.equal(me.data.rol, expected);
    return cookie;
  };
  const [admin, seller, buyer, otherBuyer] = await Promise.all([
    login('admin-demo', 'admin'), login('vendedor-demo', 'editor'),
    login('cliente-demo', 'lector'), login('cliente-sur', 'lector'),
  ]);

  await call(market + '/pedidos', { code: 401 });
  await call(market + '/vehiculos', { cookie: buyer, body: {}, code: 403 });
  await call(market + '/vehiculos/' + listingOtherSeller.id, { cookie: seller, method: 'PUT', body: {}, code: 403 });
  await call('/api/usuarios', { cookie: seller, code: 403 });
  await call('/api/panel', { cookie: seller, code: 403 });
  await call('/api/conductores', { cookie: buyer, code: 403 });
  await call(market + '/mis-publicaciones', { cookie: seller, code:403 });
  const byAdmin = await call(market + '/mis-publicaciones', { cookie: admin });
  const legacyListing = byAdmin.data.find(car => car.id === morning.id);
  const editedLegacy = await call(market + '/vehiculos/' + morning.id, { cookie:admin, method:'PUT', body:{...legacyListing,tarifa:morning.tarifa} });
  assert.equal(editedLegacy.data.vendedor_id,legacyListing.vendedor_id);
  assert.equal((await call('/api/me',{cookie:seller})).data.rol,'editor');
  assert.ok(byAdmin.data.some(car => car.id === listingOtherSeller.id));

  const newListing = { marca: 'Hyundai', modelo: 'Creta de prueba', anio: 2024, categoria: 'SUV', comuna: 'Ñuñoa',
    transmision: 'Automática', combustible: 'Bencina', asientos: 5, patente: 'ZZZX99', renta: true, venta: true,
    tarifa: 39900, precio: 13990000, garantia: 160000, kilometros: 220, publicado: false };
  await call(market + '/vehiculos', { body:newListing, code:401 });
  await call(market + '/vehiculos', { cookie:seller, body:newListing, code:403 });
  const created = await call(market + '/vehiculos', { cookie: admin, body: newListing });
  await call(market + '/vehiculos/' + created.data.id, { code: 404 });
  const uploadUrl = origin + market + '/vehiculos/' + created.data.id + '/foto';
  const jpeg = fs.readFileSync(path.join(root, 'public', 'flota.jpg'));
  const upload = await fetch(uploadUrl, { method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg', Origin: origin, Cookie: admin }, body: jpeg });
  assert.equal(upload.status, 200, 'Admin puede cargar la foto de la unidad.');
  const withPhoto = await upload.json();
  assert.equal(withPhoto.foto_referencial, false);
  assert.equal((await fetch(origin + withPhoto.foto)).status, 404, 'La foto de un borrador debe permanecer privada.');
  const uploadAsCustomer = await fetch(uploadUrl, { method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg', Origin: origin, Cookie: buyer }, body: jpeg });
  assert.equal(uploadAsCustomer.status, 403);
  await call(market + '/vehiculos/' + created.data.id, {
    cookie:seller, method:'PUT', body:{...newListing,publicado:true}, code:403,
  });
  const editorPhoto = await fetch(uploadUrl, { method:'PUT',
    headers:{'Content-Type':'image/jpeg',Origin:origin,Cookie:seller},body:jpeg });
  assert.equal(editorPhoto.status,403);
  const { data:company } = await call(market+'/empresas',{cookie:admin,body:{
    razon_social:'Empresa de revisión de prueba',rut:'77269259-5',
  }});
  newListing.empresa_id = company.id;
  const published = await call(market + '/vehiculos/' + created.data.id, {
    cookie: admin, method: 'PUT', body: { ...newListing, publicado: true, tarifa: 38900 },
  });
  assert.equal(published.data.tarifa,38900);
  assert.equal(published.data.revision_pendiente,0);
  const publicState = await call(market + '/vehiculos/' + created.data.id);
  assert.equal(publicState.data.precio, 13990000);
  assert.ok(!Object.hasOwn(publicState.data, 'patente'));
  const publicPhoto = await fetch(origin + publicState.data.foto);
  assert.equal(publicPhoto.status, 200);
  assert.equal(publicPhoto.headers.get('content-type'), 'image/jpeg');
  assert.equal(publicPhoto.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await publicPhoto.arrayBuffer()), jpeg);

  const period = { desde: dateAfter(catalog.hoy, 5), hasta: dateAfter(catalog.hoy, 8) };
  const rent = { tipo: 'arriendo', publicacion_id: morning.id, comuna:'Vitacura', ...period, total: 1 };
  await call(market + '/pedidos', { cookie: seller, body: rent, code: 409 });
  await call(market + '/pedidos', { cookie: buyer, body: rent, code: 403, headers: { Origin: 'https://otro.example' } });
  await call(market + '/pedidos', { cookie: buyer, body: rent, code: 409 });
  await call(market + '/catalogo?tipo=arriendo&comuna=Arica',{code:400});
  const salesWithOldFilters = await call(market + '/catalogo?tipo=venta&comuna=Arica&desde=invalida');
  assert.ok(salesWithOldFilters.data.vehiculos.length && salesWithOldFilters.data.vehiculos.every(row=>row.venta));
  const [providencia,vitacura] = await Promise.all(['Providencia','Vitacura'].map(comuna =>
    call(market + '/catalogo?' + new URLSearchParams({tipo:'arriendo',comuna,...period}))));
  assert.deepEqual(providencia.data.vehiculos.map(row=>row.id),vitacura.data.vehiculos.map(row=>row.id));

  let fixtureQuote = 0;
  async function offer(cookie, data, total) {
    const { data:user } = await call('/api/me',{cookie});
    const storage = new DatabaseSync(env.DB_PATH);
    const suffix = (++fixtureQuote).toString(16).padStart(24,'0');
    const id = 'SA-' + suffix;
    try {
      const listing = storage.prepare('SELECT * FROM publicaciones WHERE id=?').get(data.publicacion_id);
      const delivery = 'retiro_sucursal';
      const from = data.desde || '';
      const to = data.hasta || '';
      storage.prepare(`INSERT INTO solicitudes_arriendo(id,publicacion_id,cliente_id,vendedor_id,vehiculo,nombre,correo,telefono,comuna,
        desde,hasta,creado,tipo,cotizacion_total,cotizacion_vence,cotizacion_version,empresa_id,tipo_entrega)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(id,listing.id,user.id,listing.vendedor_id,listing.marca+' '+listing.modelo,user.nombre,
          user.email,'+56912345678',data.comuna,from,to,Date.now(),data.tipo,total,Date.now()+3600000,listing.empresa_id,delivery);
      storage.prepare(`INSERT INTO ofertas_mercado VALUES(?,?,1,?,?,?,?,?,?,?,'',0,0,?,?)`)
        .run('OF-'+suffix,id,listing.id,data.tipo,data.comuna,from,to,delivery,total,Date.now()+3600000,Date.now());
    } finally { storage.close(); }
    return id;
  }
  const confirm = (cookie,id,code=200) => call(market+'/solicitudes/'+id+'/confirmar',{cookie,body:{version:1,total:1},code});
  const quotedRent = 3*morning.tarifa;
  const [offerBuyer,offerOther] = await Promise.all([offer(buyer,rent,quotedRent),offer(otherBuyer,rent,quotedRent)]);

  const parallel = await Promise.all([
    confirm(buyer,offerBuyer,null),
    confirm(otherBuyer,offerOther,null),
  ]);
  assert.deepEqual(parallel.map(result => result.status).sort(), [200, 409], JSON.stringify(parallel));
  const winner = parallel.findIndex(result => result.status === 200);
  const reserved = parallel[winner].data;
  const owner = [buyer, otherBuyer][winner];
  const stranger = [buyer, otherBuyer][1 - winner];
  assert.equal(reserved.total, 3 * morning.tarifa);
  await call(route(reserved), { cookie: stranger, code: 404 });
  await call(route(reserved, '/comprobante'), { cookie: owner, code: 409 });
  await call(route(reserved, '/pago'), { cookie: stranger, body: { proveedor: 'mercadopago' }, code: 404 });

  const openPay = await call(route(reserved, '/pago'), {
    cookie: owner, body: { proveedor: 'mercadopago', total: 1 },
  });
  assert.equal(openPay.data.simulado, true);
  await call(route(reserved, '/simular'), { cookie: seller, body: { resultado: 'approved' }, code: 404 });
  const rejected = await call(route(reserved, '/simular'), { cookie: owner, body: { resultado: 'rejected' } });
  assert.equal(rejected.data.estado, 'rechazada');
  await call(route(reserved, '/comprobante'), { cookie: owner, code: 409 });
  await call(route(reserved, '/pago'), { cookie: owner, body: { proveedor: 'flow' }, code: 409 });
  await call(route(reserved, '/pago'), { cookie: owner, body: { proveedor: 'mercadopago' } });
  const paid = await call(route(reserved, '/simular'), { cookie: owner, body: { resultado: 'approved', amount: 1 } });
  assert.equal(paid.data.estado, 'pagada');
  assert.equal(paid.data.total, reserved.total);
  const receipt = await call(route(reserved, '/comprobante'), { cookie: owner });
  assert.equal(receipt.data.id, reserved.id);
  assert.equal(receipt.data.total, 3 * morning.tarifa);
  assert.equal(receipt.data.proveedor, 'mercadopago');
  await call(route(reserved, '/comprobante'), { cookie: stranger, code: 404 });
  const retry = await call(route(reserved, '/simular'), { cookie: owner, body: { resultado: 'approved' } });
  assert.equal(retry.data.estado, 'pagada');
  const unchanged = await call(route(reserved, '/comprobante'), { cookie: owner });
  assert.deepEqual(unchanged.data, receipt.data);
  await call(route(reserved, '/cancelar'), { cookie: owner, body: {}, code: 409 });
  await call(route(reserved, '/entrega'), { cookie: owner, body: { accion: 'entregar' }, code: 403 });
  await call(route(reserved,'/entrega'),{cookie:seller,body:{accion:'entregar'},code:403});
  await call(market+'/operaciones',{cookie:seller,code:403});
  const queue = await call(market+'/operaciones',{cookie:admin});
  assert.equal(queue.data.filter(order=>order.id===reserved.id).length,1);
  const delivered = await call(route(reserved, '/entrega'), { cookie: admin, body: { accion: 'entregar' } });
  assert.equal(delivered.data.entrega, 'entregado');
  const availabilityPath = market+'/vehiculos/'+morning.id+'/disponibilidad?'+new URLSearchParams({
    tipo:'arriendo',desde:period.hasta,hasta:dateAfter(catalog.hoy,10)
  });
  assert.equal((await call(availabilityPath)).data.disponible,true);
  const margin = spawnSync(process.execPath,['-e', `
    const db = require('./src/db').open();
    try {
      const market = require('./src/market');
      const query = {tipo:'arriendo',desde:process.argv[2],hasta:process.argv[3]};
      if (market.listingAvailability(db,Number(process.argv[1]),query).disponible) process.exitCode=1;
      if (!market.listingAvailability(db,Number(process.argv[1]),{...query,desde:process.argv[4]}).disponible) process.exitCode=2;
    } finally { db.close(); }
  `,String(morning.id),period.hasta,dateAfter(catalog.hoy,10),dateAfter(catalog.hoy,9)],
    {cwd:root,env:{...env,RENTAL_PREPARATION_DAYS:'1'},encoding:'utf8'});
  assert.equal(margin.status,0,margin.stderr);
  const adjacent = (await confirm(stranger,await offer(stranger,{ ...rent, desde:period.hasta,hasta:dateAfter(catalog.hoy,10) },2*morning.tarifa))).data;
  await call(route(adjacent,'/pago'),{cookie:stranger,body:{proveedor:'flow'}});
  await call(route(adjacent,'/simular'),{cookie:stranger,body:{resultado:'approved'}});
  const overdue = new DatabaseSync(env.DB_PATH);
  try { overdue.prepare('UPDATE pedidos_mercado SET desde=? WHERE id=?').run(catalog.hoy,adjacent.id);
    overdue.prepare('UPDATE pedidos_mercado SET desde=? WHERE id=?').run(dateAfter(catalog.hoy,-3),reserved.id); }
  finally { overdue.close(); }
  const review = (await call(market+'/operaciones',{cookie:admin})).data.find(order=>order.id===adjacent.id);
  assert.equal(review.revision_operativa,true);
  assert.equal(review.estado,'pagada');
  assert.equal(review.total,adjacent.total);
  assert.equal(review.puede_entregar,false);
  await call(route(adjacent,'/entrega'),{cookie:admin,body:{accion:'entregar'},code:409});
  const returned = await call(route(reserved, '/entrega'), { cookie: admin, body: { accion: 'devolver' } });
  assert.equal(returned.data.entrega, 'devuelto');
  const unblocked = (await call(market+'/operaciones',{cookie:admin})).data.find(order=>order.id===adjacent.id);
  assert.equal(unblocked.revision_operativa,false);
  assert.equal(unblocked.puede_entregar,true);

  const future = { ...rent, desde: dateAfter(catalog.hoy, 15), hasta: dateAfter(catalog.hoy, 18) };
  const pastHold = await confirm(buyer,await offer(buyer,future,quotedRent));
  await call(route(pastHold.data, '/pago'), { cookie: buyer, body: { proveedor: 'flow' } });
  const fixtureDb = new DatabaseSync(env.DB_PATH);
  try {
    fixtureDb.prepare('UPDATE pedidos_mercado SET vence=? WHERE id=?').run(Date.now() - 1000, pastHold.data.id);
  } finally {
    fixtureDb.close();
  }
  const newHold = await confirm(otherBuyer,await offer(otherBuyer,future,quotedRent));
  const lateNotification = spawnSync(process.execPath, ['-e', `
    const db = require('./src/db').open();
    const market = require('./src/market');
    try {
      if (!market.writeOutcome(db,'flow',{ ref:process.argv[1], id:'late-flow-fixture', amount:Number(process.argv[2]),
        currency:'CLP', state:'approved', live:false })) process.exitCode = 1;
    } finally { db.close(); }
  `, pastHold.data.id, String(pastHold.data.total)], { cwd: root, env, encoding: 'utf8', timeout: 6000 });
  assert.equal(lateNotification.status, 0, lateNotification.stderr);
  assert.equal((await call(route(pastHold.data), { cookie: buyer })).data.estado, 'revision');
  await call(route(pastHold.data, '/comprobante'), { cookie: buyer, code: 409 });
  assert.ok((await call(market+'/operaciones',{cookie:admin})).data.every(order=>order.id!==pastHold.data.id));
  const supportCases = await call(market+'/soporte/pagos',{cookie:admin});
  assert.ok(supportCases.data.some(item=>item.pedido_id===pastHold.data.id && item.motivo==='pago_vencido'));
  await call(market+'/soporte/pagos',{cookie:seller,code:403});
  assert.equal((await call(route(newHold.data), { cookie: otherBuyer })).data.estado, 'reservada');
  await call(route(newHold.data, '/cancelar'), { cookie: otherBuyer, body: {} });

  const buy = { tipo: 'venta', publicacion_id: corolla.id, comuna:'Providencia', total: 1 };
  const [saleBuyer,saleOther,saleRental] = await Promise.all([
    offer(buyer,buy,corolla.precio),offer(otherBuyer,buy,corolla.precio),
    offer(otherBuyer,{...rent,publicacion_id:corolla.id},quotedRent)]);
  const purchase = await confirm(buyer,saleBuyer);
  assert.equal(purchase.data.total, corolla.precio);
  await confirm(otherBuyer,saleOther,409);
  await confirm(otherBuyer,saleRental,409);
  assert.equal((await call(route(purchase.data, '/pago'), { cookie: buyer, body: { proveedor: 'flow' } })).data.simulado, true);
  await call(route(purchase.data, '/simular'), { cookie: buyer, body: { resultado: 'approved' } });
  const saleReceipt = await call(route(purchase.data, '/comprobante'), { cookie: buyer });
  assert.equal(saleReceipt.data.total, corolla.precio);
  assert.equal(saleReceipt.data.proveedor, 'flow');
  await confirm(otherBuyer,saleOther,404);
  await confirm(otherBuyer,saleRental,404);
  const afterSale = await call(market + '/catalogo?tipo=venta');
  assert.ok(!afterSale.data.vehiculos.some(car => car.id === corolla.id));
  const paymentHistory = await call(market + '/pedidos', { cookie: buyer });
  const vendorHistory = await call(market + '/pedidos', { cookie: seller });
  const unrelatedHistory = await call(market + '/pedidos', { cookie: otherBuyer });
  assert.ok(paymentHistory.data.some(order => order.id === purchase.data.id));
  assert.ok(!vendorHistory.data.some(order => order.id === purchase.data.id));
  assert.ok(!unrelatedHistory.data.some(order => order.id === purchase.data.id));

  for (const account of [buyer, seller]) {
    const profile = await call('/api/me', { cookie: account });
    const deletion = await call('/api/usuarios/' + profile.data.id, { cookie: admin, method: 'DELETE', code: 409 });
    assert.match(deletion.data.error, /historial/i);
  }
});

test('Adaptadores de Mercado Pago y Flow en sandbox con respuestas controladas', async (t) => {
  const providerEnvironment = { NODE_ENV: 'production', PAYMENT_MODE: 'sandbox', EMAIL_ENABLED: '0',
    APP_URL: 'https://flota.example', APP_DOMAIN: '', CONTACT_EMAIL: '',
    MERCADOPAGO_TEST_ACCESS_TOKEN: 'TEST-fixture', MERCADOPAGO_TEST_WEBHOOK_SECRET: 'secreto-mp-prueba',
    FLOW_SANDBOX_API_KEY: 'flujo-prueba', FLOW_SANDBOX_SECRET_KEY: 'secreto-flow-prueba' };
  const originals = Object.fromEntries(Object.keys(providerEnvironment).map(key => [key, process.env[key]]));
  Object.assign(process.env, providerEnvironment);
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const payments = require('../src/market-payments');
  assert.deepEqual(payments.available(), ['mercadopago', 'flow']);
  const badMode = spawnSync(process.execPath, ['-e', "require('./src/market-payments')"], {
    cwd: root, env: { ...process.env, ...providerEnvironment, PAYMENT_MODE: 'demo' }, encoding: 'utf8', timeout: 6000,
  });
  assert.notEqual(badMode.status, 0, 'El modo simulado debe rechazarse en producción.');
  assert.match(badMode.stderr, /PAYMENT_MODE=demo/);

  const order = { id: 'CF-0123456789abcdef01234567', publicacion_id: 19, tipo: 'arriendo', vehiculo: 'Kia Morning',
    total: 74800, creado: Date.now(), vence: Date.now() + 30 * 60000 };
  const digest = (secret, value) => createHmac('sha256', secret).update(value).digest('hex');
  function checkFlowSignature(form) {
    const data = Object.fromEntries(form);
    const signature = data.s;
    delete data.s;
    assert.equal(data.apiKey, providerEnvironment.FLOW_SANDBOX_API_KEY);
    assert.equal(signature, digest(providerEnvironment.FLOW_SANDBOX_SECRET_KEY, Object.keys(data).sort().map(key => key + data[key]).join('')));
    return data;
  }
  t.mock.method(globalThis, 'fetch', async (resource, options) => {
    const url = new URL(resource);
    assert.equal(options.redirect, 'error');
    if (url.hostname === 'api.mercadopago.com') {
      assert.equal(options.headers.Authorization, 'Bearer TEST-fixture');
      if (url.pathname === '/checkout/preferences') {
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['X-Idempotency-Key'], order.id);
        const body = JSON.parse(options.body);
        assert.equal(body.external_reference, order.id);
        assert.equal(body.items[0].unit_price, order.total);
        assert.equal(body.items[0].currency_id, 'CLP');
        assert.equal(body.back_urls.success, providerEnvironment.APP_URL + '/mi-cuenta?pedido=' + order.id);
        assert.match(body.notification_url, /^https:\/\/flota\.example\/pagos\/mercadopago/);
        return Response.json({ id: 'preferencia-demo', sandbox_init_point: 'https://sandbox.mercadopago.cl/checkout/v1/redirect' });
      }
      assert.equal(url.pathname, '/v1/payments/93475');
      return Response.json({ id: 93475, external_reference: order.id, transaction_amount: order.total,
        currency_id: 'CLP', status: 'approved', live_mode: false });
    }
    assert.equal(url.hostname, 'sandbox.flow.cl');
    if (url.pathname === '/api/payment/create') {
      assert.equal(options.method, 'POST');
      const body = checkFlowSignature(options.body);
      assert.equal(body.commerceOrder, order.id);
      assert.equal(body.amount, String(order.total));
      assert.equal(body.currency, 'CLP');
      assert.equal(body.email, 'cliente@flota.example');
      assert.equal(body.urlConfirmation, providerEnvironment.APP_URL + '/pagos/flow');
      return Response.json({ url: 'https://sandbox.flow.cl/app/web/pay.php', token: 'orden-flow-demo' });
    }
    assert.equal(url.pathname, '/api/payment/getStatus');
    const parameters = checkFlowSignature(url.searchParams);
    assert.equal(parameters.token, 'orden-flow-demo');
    return Response.json({ flowOrder: 101001, commerceOrder: order.id, amount: order.total, currency: 'CLP', status: 2 });
  });

  const mp = await payments.start(order, 'mercadopago', '');
  assert.equal(mp.token, 'preferencia-demo');
  assert.equal(new URL(mp.url).hostname, 'sandbox.mercadopago.cl');
  const flow = await payments.start(order, 'flow', 'cliente@flota.example');
  assert.equal(new URL(flow.url).searchParams.get('token'), 'orden-flow-demo');
  for (const result of [await payments.mpStatus('93475'), await payments.flowStatus(flow.token)]) {
    assert.equal(result.amount, order.total);
    assert.equal(result.ref, order.id);
    assert.equal(result.currency, 'CLP');
    assert.equal(result.state, 'approved');
    assert.equal(result.live, false);
  }
  const requestUrl = new URL(providerEnvironment.APP_URL + '/pagos/mercadopago?data.id=93475');
  const now = String(Date.now());
  const signature = digest(providerEnvironment.MERCADOPAGO_TEST_WEBHOOK_SECRET, 'id:93475;request-id:fixture-1;ts:' + now + ';');
  const headers = { 'x-request-id': 'fixture-1', 'x-signature': 'ts=' + now + ',v1=' + signature };
  assert.equal(payments.mpSignature({ headers }, requestUrl), '93475');
  assert.equal(payments.mpSignature({ headers: { ...headers, 'x-request-id': 'fixture-2' } }, requestUrl), null);
});
