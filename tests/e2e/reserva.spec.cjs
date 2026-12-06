const { test: base, expect } = require('@playwright/test');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: pause } = require('node:timers/promises');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const net = require('node:net');
const { receive, decodeMessage } = require('../helpers/smtp-capture.cjs');

const host = '127.0.0.1';
const email = 'invitado@flota.example';
const root = join(__dirname, '../..');
async function listen(server) {
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
}
const close = server => new Promise(resolve => server.close(resolve));
const test = base.extend({
  portal: async ({}, use) => {
    const dir = await mkdtemp(join(tmpdir(), 'autos-e2e-'));
    const messages = [];
    const smtp = receive(messages);
    const probe = net.createServer();
    let app;
    try {
      const smtpPort = await listen(smtp);
      const port = await listen(probe);
      await close(probe);
      const url = 'http://' + host + ':' + port;
      // Entorno explícito: no heredar credenciales ni apuntar al sitio público.
      const env = {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        NODE_ENV:'development', APP_URL:url, HOST:host, PORT:String(port),
        DB_PATH:join(dir,'qa.db'), PAYMENT_MODE:'demo', TRUST_PROXY:'0',
        EMAIL_ENABLED:'1', SMTP_LOCAL_CAPTURE:'1', SMTP_HOST:host,
        SMTP_PORT:String(smtpPort), SMTP_FROM:'acceso@flota.example',
        CONTACT_EMAIL:'contacto@flota.example',
      };
      for (const [key,value] of Object.entries(env)) if (value == null) delete env[key];
      app = spawn(process.execPath, ['server.js'], { cwd:root, env, stdio:['ignore','pipe','pipe'] });
      let logs = '';
      app.stderr.on('data',chunk=>{ logs += chunk; });
      for (let attempt = 0; ; attempt++) {
        if (app.exitCode !== null || attempt === 100) throw Error('Portal de prueba no disponible: '+logs);
        if (await fetch(url+'/api/publico',{signal:AbortSignal.timeout(1000)}).then(r=>r.ok,()=>false)) break;
        await pause(50);
      }
      execFileSync(process.execPath,['-e',`
        const db=require('./src/db').open();
        const {hashPassword}=require('./src/auth');
        const id=Number(db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,alta_manual) VALUES(?,?,?,?,1)")
          .run('qa-admin','QA Admin','admin',hashPassword('Clave local de prueba 2026')).lastInsertRowid);
        const admin={id,rol:'admin'};
        const market=require('./src/market');
        const empresa=require('./src/companies').save(db,admin,{razon_social:'Rental QA',rut:'77269259-5',vendedor_id:id,email:'contacto@flota.example'});
        for (const [anio,tarifa] of [[2017,35000],[2016,40000]]) market.saveListing(db,admin,{
          empresa_id:empresa.id, marca:'Toyota', modelo:'Yaris QA', anio, tarifa, publicado:true,
          comuna:'Vitacura', categoria:'Sedán', transmision:'Manual', combustible:'Bencina', renta:true,
        });
        db.close();
      `],{cwd:root,env,timeout:6000});
      const catalog = await fetch(url+'/api/mercado/catalogo?tipo=arriendo').then(r=>r.json());
      const day = offset => new Date(Date.parse(catalog.hoy+'T00:00Z') + 86_400_000*offset).toISOString().slice(0,10);
      await use({url,messages,from:day(4),to:day(6)});
    } finally {
      if (app?.pid && app.exitCode === null && app.signalCode === null) {
        const stopped=once(app,'exit');
        app.kill(); await stopped;
      }
      if (probe.listening) await close(probe);
      if (smtp.listening) await close(smtp);
      await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:50});
    }
  },
});

async function booking(page, portal, delivery = false) {
  await page.goto(portal.url+'/?seccion=flota&tipo=arriendo#catalogo');
  await page.getByRole('button',{name:/Ver ficha de Toyota Yaris Sedán/i}).click();
  const form = page.locator('#bookingForm');
  for (const [field,date] of [['Retiro',portal.from],['Devolución',portal.to]]) {
    await form.getByRole('button',{name:new RegExp('^'+field+':')}).click();
    const calendar = page.getByRole('dialog',{name:'Calendario de '+field.toLowerCase()});
    const day = calendar.locator('[data-day="'+date+'"]');
    if (!await day.count()) await calendar.getByRole('button',{name:'Mes siguiente'}).click();
    await day.click();
  }
  if (delivery) {
    await form.getByLabel('Tipo de entrega').selectOption('entrega_domicilio');
    await form.getByLabel('Comuna de entrega').selectOption({label:'Providencia'});
    await form.getByLabel('Calle',{exact:true}).fill('Avenida de Prueba');
    await form.getByLabel('Número',{exact:true}).fill('124 A');
  }
  await form.getByLabel('Correo electrónico').fill(email);
  return form;
}

async function mailToken(messages, key) {
  const pattern = new RegExp('#'+key+'=([\\w.-]+)');
  let token;
  await expect.poll(() => {
    token = messages.map(decodeMessage).filter(m => m.includes(email)).map(m=>m.match(pattern)?.[1]).find(Boolean);
    return token;
  }).toBeTruthy();
  return token;
}

test('Un envío lento muestra progreso y un reintento conserva folio y correo', async ({page,portal}) => {
  const form = await booking(page,portal);
  const attempts = [], folios = [];
  let proceed;
  const gate = new Promise(resolve=>{proceed=resolve;});
  await page.route('**/api/mercado/cotizar-invitado',async route => {
    attempts.push(route.request().postDataJSON().intento);
    const result = await route.fetch();
    folios.push((await result.json()).id);
    if (attempts.length === 1) {
      await gate;
      await route.abort('failed'); // La respuesta se pierde luego de que el servidor guardó.
    } else await route.fulfill({response:result});
  });
  const send = form.getByRole('button',{name:'Enviar cotización a mi correo'});
  try {
    await send.click();
    await expect(form.locator('[data-quote-status]')).toContainText('Estamos enviando');
    await expect(send).toBeDisabled();
    await expect.poll(()=>folios[0]).toMatch(/^SA-/);
  } finally { proceed(); }
  await expect(form.locator('[data-quote-status]')).toContainText('Puedes reintentar');
  await expect(form.getByLabel('Correo electrónico')).toHaveValue(email);
  await send.click();
  await expect(form.locator('[data-quote-status]')).toContainText(folios[0]);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  expect(folios[1]).toBe(folios[0]);
  await mailToken(portal.messages,'cotizacion');
  expect(portal.messages.filter(m=>decodeMessage(m).includes('#cotizacion='))).toHaveLength(1);
});

test('Cambiar de unidad conserva fechas, domicilio y cargo único', async ({page,portal}) => {
  const form = await booking(page,portal,true);
  await expect(form.locator('#localQuote')).toContainText('$120.000');
  await page.locator('#vehicleVariant').selectOption({index:1});
  await expect(page.locator('.vehicle-specs').getByText('2016',{exact:true})).toBeVisible();
  await expect(form.locator('[name=desde]')).toHaveValue(portal.from);
  await expect(form.locator('[name=hasta]')).toHaveValue(portal.to);
  await expect(form.getByLabel('Tipo de entrega')).toHaveValue('entrega_domicilio');
  await expect(form.getByLabel('Comuna de entrega')).toHaveValue('Providencia');
  await expect(form.getByLabel('Calle',{exact:true})).toHaveValue('Avenida de Prueba');
  await expect(form.getByLabel('Número',{exact:true})).toHaveValue('124 A');
  await expect(form.getByLabel('Correo electrónico')).toHaveValue(email);
  await expect(form.locator('#localQuote')).toContainText('$130.000');
});

test('Un invitado recupera el mismo comprobante en una sesión nueva', async ({page,browser,portal}) => {
  const form = await booking(page,portal);
  await form.getByRole('button',{name:'Enviar cotización a mi correo'}).click();
  const quote = await mailToken(portal.messages,'cotizacion');
  await page.goto(portal.url+'/#cotizacion='+quote);
  await page.getByLabel('Nombre completo').fill('Inés de la Fuente');
  await page.getByLabel('Teléfono').fill('+56912345678');
  await page.getByRole('button',{name:'Continuar al pago'}).click();
  await expect(page.getByRole('heading',{name:'Elige cómo pagar'})).toBeVisible();
  await page.getByRole('button',{name:'Continuar al pago'}).click();
  await page.getByRole('button',{name:'Simular pago aprobado'}).click();
  await page.getByRole('button',{name:'Ver comprobante'}).click();
  const first = page.getByRole('dialog',{name:'Comprobante de pago'});
  const folio = (await first.innerText()).match(/R-[A-F0-9]{24}/)?.[0];
  expect(folio).toBeTruthy();
  const fresh = await browser.newContext();
  try {
    const other = await fresh.newPage();
    await other.goto(portal.url+'/?recuperar=1');
    await other.locator('#receiptRecovery').getByLabel('Correo electrónico').fill(email);
    await other.getByRole('button',{name:'Enviar enlace'}).click();
    const token = await mailToken(portal.messages,'comprobante');
    await other.goto(portal.url+'/#comprobante='+token);
    await other.getByRole('button',{name:'Abrir comprobante'}).click();
    await other.getByRole('button',{name:'Ver comprobante'}).click();
    const receipt = other.getByRole('dialog',{name:'Comprobante de pago'});
    await expect(receipt).toContainText(folio);
    await expect(receipt).toContainText('$70.000');
  } finally { await fresh.close(); }
});
