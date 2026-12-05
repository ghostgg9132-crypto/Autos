'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const outbox = require('../src/market-notifications');

const folio = 'SA-' + '1'.repeat(24);
const buyer = 'cliente@flota.example';
const company = 'empresa@flota.example';

function fixtureDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE solicitudes_arriendo(id TEXT PRIMARY KEY)');
  db.prepare('INSERT INTO solicitudes_arriendo(id) VALUES(?)').run(folio);
  outbox.init(db);
  return db;
}

function captureSmtp(messages, rejectCompany) {
  return createServer(socket => {
    socket.setEncoding('utf8');
    socket.write('220 Capturador SMTP\r\n');
    let chunkBuffer = '';
    let lines = null;
    let envelope = '';
    socket.on('data', chunk => {
      chunkBuffer += chunk;
      let end;
      while ((end = chunkBuffer.indexOf('\r\n')) >= 0) {
        const line = chunkBuffer.slice(0,end);
        chunkBuffer = chunkBuffer.slice(end+2);
        if (lines) {
          if (line !== '.') lines.push(line);
          else {
            messages.push({ to:envelope,text:lines.join('\n') });
            lines = null;
            socket.write('250 Recibido\r\n');
          }
        } else if (line.startsWith('RCPT TO:')) {
          envelope = line.slice(8).replace(/[<>]/g,'').trim();
          socket.write(rejectCompany() && envelope === company ? '451 Error temporal\r\n' : '250 Correcto\r\n');
        } else if (line === 'DATA') {
          lines = [];
          socket.write('354 Envie mensaje\r\n');
        } else if (line === 'QUIT') socket.end('221 Adios\r\n');
        else if (/^(EHLO|HELO|MAIL FROM)\b/.test(line)) socket.write('250 Correcto\r\n');
        else socket.write('502 No admitido\r\n');
      }
    });
  });
}

test('El aviso rechazado por SMTP se recupera sin duplicar folio ni correo al cliente', async t => {
  const db = fixtureDb();
  const messages = [];
  let smtpUnavailable = true;
  const smtp = captureSmtp(messages,() => smtpUnavailable);
  smtp.listen(0,'127.0.0.1');
  await once(smtp,'listening');
  t.after(async () => {
    await new Promise(resolve => smtp.close(resolve));
    db.close();
  });
  Object.assign(process.env,{ NODE_ENV:'development', APP_URL:'http://127.0.0.1:4088', APP_DOMAIN:'',
    EMAIL_ENABLED:'1', SMTP_LOCAL_CAPTURE:'1', SMTP_HOST:'127.0.0.1', SMTP_PORT:String(smtp.address().port),
    SMTP_FROM:'acceso@flota.example', CONTACT_EMAIL:'contacto@flota.example' });
  t.mock.method(console,'error',()=>{});
  let tick = Date.now();
  const resolver = ({ kind }) => ({ to:kind === 'solicitud_cliente' ? buyer : company,
    data:{ folio,detalles:[['Folio',folio]] } });
  const dispatcher = outbox.createDispatcher(db,resolver,{ now:() => tick });
  outbox.enqueue(db,folio,'solicitud_cliente');
  outbox.enqueue(db,folio,'solicitud_empresa');

  await dispatcher.deliver({folio});
  assert.deepEqual(messages.map(message=>message.to),[buyer]);
  assert.deepEqual(outbox.statuses(db,folio).map(row=>[row.estado,row.intentos]),[['enviada',1],['pendiente',1]]);
  assert.throws(()=>outbox.manualRetry(db,folio,'solicitud_cliente'),{ status:409 });

  smtpUnavailable = false;
  outbox.enqueue(db,folio,'solicitud_cliente');
  outbox.enqueue(db,folio,'solicitud_empresa');
  await dispatcher.deliver({folio});
  assert.deepEqual(messages.map(message=>message.to),[buyer]);
  tick += 30_000;
  const retryWorker = outbox.createDispatcher(db,resolver,{ now:() => tick });
  await Promise.all([dispatcher.deliver({folio}),retryWorker.deliver({folio})]);
  assert.deepEqual(messages.map(message=>message.to),[buyer,company]);
  assert.ok(messages.every(message=>message.text.replace(/=\n/g,'').includes(folio)));
  const headers = messages[1].text.split('\n\n',1)[0].replace(/\n[ \t]+/g,' ');
  assert.match(headers,/^Message-ID: <rentacar-sa-[a-f0-9]{24}-solicitud_empresa-0@127\.0\.0\.1>$/mi);
  assert.deepEqual(outbox.statuses(db,folio).map(row=>[row.estado,row.intentos]),[['enviada',1],['enviada',2]]);
});

test('Los intentos son limitados y los metadatos de soporte omiten datos sensibles', async t => {
  const db = fixtureDb();
  t.after(()=>db.close());
  const warnings = t.mock.method(console,'warn',()=>{});
  let tick = Date.now();
  let unavailable = true;
  const dispatch = outbox.createDispatcher(db,() => ({to:company,data:{}}),{
    now:() => tick,
    send:async () => { if (unavailable) throw new Error('Rechazo con correo y token en el mensaje bruto'); }
  });
  outbox.enqueue(db,folio,'solicitud_empresa');
  for (let attempt=0; attempt<4; attempt++) {
    await dispatch.deliver({folio});
    tick = outbox.statuses(db,folio)[0].intento_siguiente || tick;
  }
  assert.equal(outbox.failures(db)[0].estado,'fallida');
  assert.equal(outbox.failures(db)[0].intentos,4);
  assert.equal(warnings.mock.callCount(),1);
  assert.doesNotMatch(JSON.stringify([outbox.failures(db),warnings.mock.calls.map(call=>call.arguments)]),/flota\.example|token|mensaje bruto/);
  outbox.manualRetry(db,folio,'solicitud_empresa');
  assert.throws(()=>outbox.manualRetry(db,folio,'solicitud_empresa'),{status:409});
  await dispatch.deliver({folio});
  unavailable = false;
  outbox.manualRetry(db,folio,'solicitud_empresa');
  await dispatch.deliver({folio});
  assert.equal(outbox.failures(db).length,0);
  assert.equal(outbox.statuses(db,folio)[0].intentos,6);
  assert.throws(()=>outbox.manualRetry(db,folio,'solicitud_empresa'),{status:409});
});

test('Una cotización nueva invalida los avisos anteriores pendientes', async t => {
  const db = fixtureDb();
  t.after(()=>db.close());
  const resolved = [];
  const dispatch = outbox.createDispatcher(db,({version}) => {
    resolved.push(version);
    return {to:buyer,data:{}};
  },{send:async()=>{}});
  outbox.enqueue(db,folio,'cotizacion',1);
  outbox.enqueue(db,folio,'cotizacion',2);
  await dispatch.deliver({folio});
  assert.deepEqual(resolved,[2]);
  assert.equal(outbox.statuses(db,folio,1)[0].estado,'omitida');
  assert.equal(outbox.statuses(db,folio,2)[0].estado,'enviada');
});

test('Un acuse SMTP incierto queda en soporte sin repetir el envío', async t => {
  const db = fixtureDb();
  t.after(() => db.close());
  let calls = 0;
  const dispatcher = outbox.createDispatcher(db,() => ({ to:'prueba@example.com',data:{} }), {
    send:async () => {
      calls++;
      throw Object.assign(new Error('Conexión cerrada al esperar el acuse'),{deliveryUncertain:true});
    }
  });
  outbox.enqueue(db,folio,'cotizacion',1);
  await dispatcher.deliver();
  outbox.enqueue(db,folio,'cotizacion',1);
  await dispatcher.deliver();
  const [notice] = outbox.failures(db);
  assert.equal(notice.causa,'ENVIO_SIN_CONFIRMACION');
  assert.equal(notice.puede_reintentar,false);
  assert.throws(()=>outbox.manualRetry(db,folio,'cotizacion',1),{status:409});
  assert.equal(calls,1);
});
