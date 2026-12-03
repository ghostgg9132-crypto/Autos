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

test('Recuperación por SMTP: enlace, cambio de clave e invalidación de la sesión anterior', { timeout: 20000 }, async () => {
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
      DB_PATH: path.join(dir, 'accounts.db'), TRUST_PROXY: '0', PAYMENT_MODE: 'disabled',
      TURNSTILE_SITE_KEY: '', TURNSTILE_SECRET_KEY: '', EMAIL_ENABLED: '1', SMTP_LOCAL_CAPTURE: '1',
      SMTP_HOST: loopback, SMTP_PORT: String(sink.address().port), SMTP_FROM: 'acceso@flota.example',
      CONTACT_EMAIL: 'contacto@flota.example'
    };
    const seed = spawnSync(process.execPath, ['-e',
      'const auth=require("./src/auth"); const db=require("./src/db").open(); auth.initAuth(db); require("./src/accounts").init(db); db.prepare("INSERT INTO usuarios(usuario,nombre,rol,password_hash,email,email_verificado) VALUES(?,?,?,?,?,1)").run("cliente","Cliente","lector",auth.hashPassword(process.argv[1]),process.argv[2]); db.close();',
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
    assert.match(delivered, /vence en 30 minutos/);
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
    assert.equal(messages.length, 2);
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
