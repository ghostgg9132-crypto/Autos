'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: pause } = require('node:timers/promises');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const root = path.resolve(__dirname, '..');
const loopback = '127.0.0.1';

function receive(messages) {
  return net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.write('220 SMTP test ready\r\n');
    let buffer = '';
    let lines = null;
    socket.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (lines && line === '.') {
          messages.push(lines.join('\n'));
          lines = null;
          socket.write('250 Message accepted\r\n');
        } else if (lines) lines.push(line);
        else if (line === 'DATA') {
          lines = [];
          socket.write('354 Finish with a dot\r\n');
        } else if (line === 'QUIT') socket.end('221 Goodbye\r\n');
        else if (/^(EHLO|HELO|MAIL FROM|RCPT TO)\b/i.test(line)) socket.write('250 SMTP test ready\r\n');
        else socket.write('502 Not supported\r\n');
      }
    });
  });
}

async function forMessage(messages, index) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (messages[index]) return messages[index].replace(/=\n/g, '').replace(/(?:=[A-F0-9]{2})+/g, hex =>
      Buffer.from(hex.replace(/=/g, ''), 'hex').toString('utf8'));
    await pause(25);
  }
  assert.fail('No llegó el correo de la aplicación al receptor SMTP de prueba.');
}

test('Correo HTML, recuperación, bienvenida única y cotizaciones con pagos simulados', { timeout: 28000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flota-smtp-'));
  const messages = [];
  const sink = receive(messages);
  const choosePort = net.createServer();
  const email = 'cliente@flota.example';
  const oldPassword = 'Clave anterior para correo de prueba';
  const newPassword = 'Clave nueva para correo de prueba';
  let app;
  try {
    sink.listen(0, loopback);
    choosePort.listen(0, loopback);
    await Promise.all([once(sink, 'listening'), once(choosePort, 'listening')]);
    const port = choosePort.address().port;
    await new Promise(resolve => choosePort.close(resolve));
    const url = 'http://' + loopback + ':' + port;
    const env = {
      ...process.env, NODE_ENV: 'development', APP_URL: url, APP_DOMAIN: '', HOST: loopback, PORT: String(port),
      DB_PATH: path.join(dir, 'accounts.db'), TRUST_PROXY: '0', PAYMENT_MODE: 'demo',
      TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '', EMAIL_ENABLED: '1', SMTP_LOCAL_CAPTURE: '1',
      SMTP_HOST: loopback, SMTP_PORT: String(sink.address().port), SMTP_FROM: 'acceso@flota.example',
      CONTACT_EMAIL: 'contacto@flota.example'
    };
    const seed = spawnSync(process.execPath, ['-e',
      'const auth=require("./src/auth"); const db=require("./src/db").open(); auth.initAuth(db); require("./src/accounts").init(db); db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,email,email_verificado,ultimo_acceso) VALUES(?,?,?,?,?,1,CURRENT_TIMESTAMP)").run("cliente","Cliente","lector",auth.hashPassword(process.argv[1]),process.argv[2]); db.close();',
      oldPassword, email], { cwd: root, env, encoding: 'utf8', timeout: 6000 });
    assert.equal(seed.status, 0, seed.stderr);

    app = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(app, 'close');
    await new Promise((resolve, reject) => {
      app.stdout.on('data', chunk => { if (String(chunk).includes('escucha')) resolve(); });
      app.stderr.on('data', chunk => { if (String(chunk).includes('Error:')) reject(Error(String(chunk))); });
      closed.then(([code]) => reject(Error('El servidor de prueba se cerró: ' + code)));
    });

    const request = async (route, status, body, cookie) => {
      const response = await fetch(url + route, {
        method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(4000),
        headers: { ...(body ? { 'Content-Type': 'application/json', Origin: url } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      assert.equal(response.status, status, route);
      return response;
    };
    assert.equal((await (await request('/api/publico', 200)).json()).correo_habilitado, true);
    const original = await request('/api/login', 200, { usuario: email, password: oldPassword });
    const session = original.headers.get('set-cookie').split(';')[0];
    const missing = await request('/api/cuenta/recuperar', 200, { email: 'sin-cuenta@flota.example' });
    const known = await request('/api/cuenta/recuperar', 200, { email });
    assert.deepEqual(await missing.json(), await known.json());

    const delivered = await forMessage(messages, 0);
    assert.match(delivered, /^To: cliente@flota\.example$/m);
    assert.match(delivered, /vence en 30 minutos/i);
    assert.match(delivered, /Content-Type: text\/html/);
    assert.match(delivered, /bgcolor="#045b4f"/);
    const [link] = delivered.match(/http:\/\/[^\s]+\/acceso#recuperar=[\w-]{43}/) || [];
    assert.ok(link, 'El mensaje entregado incluye el enlace de recuperación.');
    const address = new URL(link);
    assert.equal(address.origin, url);
    const token = address.hash.split('=')[1];
    await request(address.pathname, 200);
    const body = { tipo: 'recuperar', token, nueva: newPassword, repetir: newPassword };
    await request('/api/cuenta/confirmar', 400, { ...body, repetir: 'Contraseña que no coincide' });
    await request('/api/cuenta/confirmar', 200, body);
    await request('/api/cuenta/confirmar', 400, body);
    await request('/api/me', 401, undefined, session);
    await request('/api/login', 401, { usuario: email, password: oldPassword });
    await request('/api/login', 200, { usuario: email, password: newPassword });
    const updated = await forMessage(messages, 1);
    assert.match(updated, /La contraseña de su cuenta se actualizó/);
    const fleet = spawnSync(process.execPath, ['-e',
      `const db=require("./src/db").open();
       const market=require("./src/market");
       const auth=require("./src/auth");
       const id=Number(db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,alta_manual) VALUES(?,?,?,?,1)")
         .run("empresa","Empresa","admin",auth.hashPassword(process.argv[1])).lastInsertRowid);
       const companies=require("./src/companies");
       const create=db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,alta_manual) VALUES(?,?,'editor',?,1)");
       const rentSeller=Number(create.run("arriendo","Vendedor Uno",auth.hashPassword(process.argv[1])).lastInsertRowid);
       const saleSeller=Number(create.run("venta","Vendedor Dos",auth.hashPassword(process.argv[1])).lastInsertRowid);
       const admin={id,rol:"admin"};
       const rentCompany=companies.save(db,admin,{razon_social:"Empresa de arriendo",rut:"77269259-5",vendedor_id:rentSeller,email:"contacto@flota.example"});
       const saleCompany=companies.save(db,admin,{razon_social:"Empresa de venta",rut:"77952125-7",vendedor_id:saleSeller,email:"ventas@flota.example"});
       const common={marca:"Toyota",anio:2022,categoria:"Sedán",comuna:"Santiago",transmision:"Manual",combustible:"Bencina",publicado:true};
       market.saveListing(db,admin,{...common,vendedor_id:rentSeller,empresa_id:rentCompany.id,modelo:"Yaris",renta:true,referencia_tarifa:true,tarifa:35000});
       market.saveListing(db,admin,{...common,vendedor_id:saleSeller,empresa_id:saleCompany.id,modelo:"Corolla",venta:true,precio:10000000});
       market.saveListing(db,admin,{...common,vendedor_id:saleSeller,empresa_id:saleCompany.id,modelo:"Camry",venta:true,precio:12000000});
       db.close();`,
      oldPassword], { cwd:root, env, encoding:'utf8', timeout:6000 });
    assert.equal(fleet.status, 0, fleet.stderr);
    const catalog = await (await request('/api/mercado/catalogo?tipo=arriendo&comuna=Vitacura',200)).json();
    const day = offset => new Date(Date.parse(catalog.hoy + 'T00:00Z') + 86_400_000 * offset).toISOString().slice(0,10);
    const rental = { publicacion_id:catalog.vehiculos[0].id, nombre:'Cliente de prueba', telefono:'+56912345678',
      comuna:'Vitacura', desde:day(1), hasta:day(2) };
    await request('/api/mercado/solicitudes',401,rental);
    const fresh = (await request('/api/login',200,{usuario:email,password:newPassword})).headers.get('set-cookie').split(';')[0];
    await request('/api/mercado/solicitudes',400,{ ...rental, telefono:'invalido' },fresh);
    await request('/api/mercado/solicitudes',400,{ ...rental, comuna:'Puerto Montt' },fresh);
    const saved = await (await request('/api/mercado/solicitudes',200,rental,fresh)).json();
    assert.equal(saved.correos_enviados,true);
    const notices = await Promise.all([forMessage(messages,2),forMessage(messages,3)]);
    assert.ok(notices.some(text => text.includes('To: cliente@flota.example') && text.includes(saved.id)));
    assert.ok(notices.some(text => text.includes('To: contacto@flota.example') && text.includes(saved.id)));
    assert.deepEqual(await (await request('/api/mercado/solicitudes',200,rental,fresh)).json(),{ id:saved.id, duplicada:true });
    assert.equal((await (await request('/api/mercado/solicitudes',200,undefined,fresh)).json())[0].comuna,'Vitacura');
    assert.equal(messages.length, 4);

    const admin = (await request('/api/login',200,{usuario:'empresa',password:oldPassword})).headers.get('set-cookie').split(';')[0];
    const rentSeller = (await request('/api/login',200,{usuario:'arriendo',password:oldPassword})).headers.get('set-cookie').split(';')[0];
    const saleSeller = (await request('/api/login',200,{usuario:'venta',password:oldPassword})).headers.get('set-cookie').split(';')[0];
    const route = '/api/mercado/solicitudes/' + saved.id;
    await request(route + '/confirmar',409,{version:0},fresh);
    await request(route,404,undefined,saleSeller);
    await request(route + '/cotizar',404,{total:40999},saleSeller);
    await request('/api/mercado/solicitudes',200,undefined,rentSeller);
    await request(route + '/cotizar',403,{total:40999},fresh);
    const publishedQuote = await (await request(route + '/cotizar',200,{total:40999,tipo_entrega:'entrega_domicilio',
      extras:'Silla de seguridad',extras_total:3999,garantia:50000},rentSeller)).json();
    assert.equal(publishedQuote.correo_enviado,true);
    const quotation = await forMessage(messages,4);
    assert.match(quotation,/Content-Type: text\/html/);
    assert.match(quotation,/Silla de seguridad/);
    assert.ok(quotation.includes('/mi-cuenta?tab=solicitudes&cotizacion=' + saved.id));
    const redirect = await fetch(url + '/mi-cuenta?tab=solicitudes&cotizacion=' + saved.id,{redirect:'manual'});
    assert.equal(redirect.headers.get('location'),'/acceso?cotizacion=' + saved.id);
    const onSale = await (await request('/api/mercado/catalogo?tipo=venta',200)).json();
    const sale = await (await request('/api/mercado/solicitudes',200,{ ...rental, publicacion_id:onSale.vehiculos[0].id,
      tipo:'venta', desde:'', hasta:'' },fresh)).json();
    const saleScope = '/api/mercado/solicitudes/' + sale.id;
    assert.equal((await (await request(saleScope,200,undefined,admin)).json()).tipo,'venta');
    assert.equal(sale.correos_enviados,true);
    await request(route + '/confirmar',409,{version:0},fresh);
    const { cotizacion_version:version } = publishedQuote;
    const confirmed = await (await request(route + '/confirmar',200,{version,total:10},fresh)).json();
    assert.equal(confirmed.total,40999);
    assert.equal(confirmed.garantia,50000);
    assert.equal(confirmed.solicitud_id,saved.id);
    assert.equal(confirmed.oferta_id,publishedQuote.oferta.id);
    assert.equal(confirmed.tipo_entrega,'entrega_domicilio');
    assert.equal(confirmed.extras_total,3999);
    assert.equal((await (await request(route + '/confirmar',200,{version},fresh)).json()).id,confirmed.id);
    const pay = await (await request('/api/mercado/pedidos/' + confirmed.id + '/pago',200,{proveedor:'flow'},fresh)).json();
    assert.equal(pay.simulado,true);
    await request('/api/mercado/pedidos/' + confirmed.id + '/simular',200,{resultado:'approved'},fresh);
    const receipt = await (await request('/api/mercado/pedidos/' + confirmed.id + '/comprobante',200,undefined,fresh)).json();
    assert.equal(receipt.total,40999);
    assert.equal(receipt.oferta_id,publishedQuote.oferta.id);
    assert.ok(receipt.folio);
    await request(saleScope,404,undefined,rentSeller);
    const saleQuote = await (await request(saleScope + '/cotizar',200,{total:9999999},saleSeller)).json();
    assert.equal(saleQuote.correo_enviado,true);
    const saleOrder = await (await request(saleScope + '/confirmar',200,{version:saleQuote.cotizacion_version},fresh)).json();
    assert.equal(saleOrder.total,9999999);
    assert.equal((await (await request('/api/mercado/pedidos/' + saleOrder.id + '/pago',200,{proveedor:'mercadopago'},fresh)).json()).simulado,true);
    await request('/api/mercado/pedidos/' + saleOrder.id + '/simular',200,{resultado:'approved'},fresh);
    const saleReceipt = await (await request('/api/mercado/pedidos/' + saleOrder.id + '/comprobante',200,undefined,fresh)).json();
    assert.equal(saleReceipt.total,9999999);

    const firstEmail = 'nuevo@flota.example';
    const draft = { vehiculo:String(rental.publicacion_id),tipo:'arriendo',comuna:'Vitacura',desde:day(3),hasta:day(5),tipo_entrega:'entrega_domicilio' };
    await request('/api/cuenta/registro',400,{email:firstEmail,perfil:'editor'});
    await request('/api/cuenta/registro',202,{email:firstEmail,perfil:'lector',borrador:{...draft,telefono:rental.telefono}});
    const signup = await forMessage(messages,8);
    assert.match(signup,/^To: nuevo@flota\.example$/m);
    assert.match(signup,/Content-Type: text\/html/);
    assert.doesNotMatch(signup,/Vitacura|56912345678/);
    const firstToken = signup.match(/#registro=([\w-]{43})/)[1];
    const activation = {tipo:'registro',token:firstToken,nombre:'Nuevo cliente',nueva:newPassword,repetir:newPassword};
    const { borrador:restored } = await (await request('/api/cuenta/confirmar',200,activation)).json();
    const { expira,...selection } = restored;
    assert.deepEqual(selection,draft);
    assert.ok(expira > Date.now() && expira <= Date.now() + 86_400_000);
    await request('/api/cuenta/confirmar',400,activation);
    assert.equal(messages.length,9);
    const newcomer = (await request('/api/login',200,{usuario:firstEmail,password:newPassword})).headers.get('set-cookie').split(';')[0];
    await request(route,404,undefined,newcomer);
    const welcome = await forMessage(messages,9);
    assert.match(welcome,/Bienvenido a Rental MVV/);
    assert.match(welcome,/^From: Rental MVV /m);
    assert.match(welcome,/Content-Type: text\/html/);
    await request('/api/login',200,{usuario:firstEmail,password:newPassword});
    await pause(120);
    assert.equal(messages.length,10);

    const guestEmail = 'invitado@flota.example';
    const guestRequest = {publicacion_id:rental.publicacion_id,tipo:'arriendo',comuna:'Providencia',
      desde:day(8),hasta:day(10),tipo_entrega:'entrega_domicilio',calle:'Avenida de Prueba',numero:'124 A',email:guestEmail,total:1};
    await request('/api/mercado/cotizar-invitado',400,{...guestRequest,comuna:'Arica'});
    await request('/api/mercado/cotizar-invitado',400,{...guestRequest,tipo_entrega:'retiro_sucursal'});
    await request('/api/mercado/cotizar-invitado',400,{...guestRequest,calle:''});
    await request('/api/mercado/cotizar-invitado',400,{...guestRequest,numero:''});
    const guest = await (await request('/api/mercado/cotizar-invitado',200,guestRequest)).json();
    assert.equal(guest.correo_enviado,true);
    const guestEmailBody = await forMessage(messages,10);
    assert.match(guestEmailBody,/^To: invitado@flota\.example$/m);
    assert.match(guestEmailBody,/\$120\.000/);
    assert.match(guestEmailBody,/\$50\.000/);
    assert.match(guestEmailBody,/Avenida de Prueba 124 A/);
    const guestToken = guestEmailBody.match(/#cotizacion=(SA-[\da-f]{24}\.[\w-]{43})/)[1];
    const repeated = await (await request('/api/mercado/cotizar-invitado',200,guestRequest)).json();
    assert.equal(repeated.id,guest.id);
    assert.equal(messages.length,11);
    await request('/api/mercado/oferta-invitado',404,{token:guestToken+'x'});
    const offer = await (await request('/api/mercado/oferta-invitado',200,{token:guestToken})).json();
    assert.equal(offer.oferta.total,120000);
    assert.equal(offer.oferta.cargo_entrega,50000);
    assert.equal(offer.oferta.calle,'Avenida de Prueba');
    assert.equal(offer.oferta.numero,'124 A');
    assert.ok(!JSON.stringify(offer).includes(guestEmail));
    await request('/api/mercado/confirmar-invitado',400,{token:guestToken,nombre:'Invitado',telefono:'123'});
    await request('/api/mercado/confirmar-invitado',403,{token:guestToken,nombre:'Invitado',telefono:'+56912345678'},newcomer);
    const guestConfirmation = {token:guestToken,nombre:'Invitado',telefono:'+56912345678',total:2};
    const guestOrderResponse = await request('/api/mercado/confirmar-invitado',200,guestConfirmation);
    const guestSession = guestOrderResponse.headers.get('set-cookie').split(';')[0];
    const guestOrder = await guestOrderResponse.json();
    assert.equal(guestOrder.total,120000);
    assert.equal(guestOrder.unitario,35000);
    assert.equal(guestOrder.cargo_entrega,50000);
    assert.equal(guestOrder.solicitud_id,guest.id);
    await request('/api/mercado/confirmar-invitado',409,guestConfirmation);
    const guestPath = '/api/mercado/pedidos/'+guestOrder.id;
    await request(guestPath,404,undefined,newcomer);
    await request(guestPath+'/pago',200,{proveedor:'flow'},guestSession);
    await request(guestPath+'/simular',200,{resultado:'approved'},guestSession);
    const guestReceipt = await (await request(guestPath+'/comprobante',200,undefined,guestSession)).json();
    assert.equal(guestReceipt.total,120000);
    assert.equal(guestReceipt.cargo_entrega,50000);
    assert.equal(guestReceipt.calle,'Avenida de Prueba');
    assert.match(guestReceipt.folio,/^R-/);

    const remaining = await (await request('/api/mercado/catalogo?tipo=venta',200)).json();
    const vehicle = remaining.vehiculos[0];
    await request('/api/mercado/cotizar-invitado',200,{...guestRequest,publicacion_id:vehicle.id,tipo:'venta'});
    const saleEmailBody = await forMessage(messages,11);
    const saleToken = saleEmailBody.match(/#cotizacion=(SA-[\da-f]{24}\.[\w-]{43})/)[1];
    const guestSale = await (await request('/api/mercado/confirmar-invitado',200,{...guestConfirmation,token:saleToken},guestSession)).json();
    const guestSalePath = '/api/mercado/pedidos/'+guestSale.id;
    await request(guestSalePath+'/pago',200,{proveedor:'mercadopago'},guestSession);
    await request(guestSalePath+'/simular',200,{resultado:'approved'},guestSession);
    const guestSaleReceipt = await (await request(guestSalePath+'/comprobante',200,undefined,guestSession)).json();
    assert.equal(guestSaleReceipt.total,vehicle.precio);
    assert.equal(guestSaleReceipt.tipo,'venta');
    assert.equal(guestSaleReceipt.cargo_entrega,0);

    await request('/api/mercado/cotizar-invitado',200,{...guestRequest,desde:day(12),hasta:day(14),comuna:'Vitacura',tipo_entrega:'retiro_sucursal'});
    const pickupEmailBody = await forMessage(messages,12);
    assert.match(pickupEmailBody,/\$70\.000/);
    const pickupToken = pickupEmailBody.match(/#cotizacion=(SA-[\da-f]{24}\.[\w-]{43})/)[1];
    const pickup = await (await request('/api/mercado/oferta-invitado',200,{token:pickupToken})).json();
    assert.equal(pickup.oferta.cargo_entrega,0);
    assert.equal(pickup.oferta.calle,'');
  } finally {
    if (app && app.exitCode === null) {
      const closed = once(app, 'close');
      app.kill();
      await closed;
    }
    for (const server of [sink, choosePort]) if (server.listening) await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
