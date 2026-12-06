'use strict';
const net = require('node:net');
const assert = require('node:assert/strict');
const { setTimeout: pause } = require('node:timers/promises');

function receive(messages, { deliveryDelay, failRecipient } = {}) {
  return net.createServer(socket => {
    socket.setEncoding('utf8');
    socket.on('error', error => { if (error.code !== 'ECONNRESET') throw error; });
    socket.write('220 SMTP test ready\r\n');
    let buffer = '';
    let lines = null;
    let recipient;
    socket.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (lines && line === '.') {
          messages.push(lines.join('\n'));
          lines = null;
          setTimeout(() => socket.write('250 Message accepted\r\n'),deliveryDelay?.(recipient) || 0);
        } else if (lines) lines.push(line);
        else if (line === 'DATA') {
          lines = [];
          socket.write('354 Finish with a dot\r\n');
        } else if (line === 'QUIT') socket.end('221 Goodbye\r\n');
        else if (/^RCPT TO\b/i.test(line)) {
          recipient = line;
          socket.write(failRecipient?.(line) ? '450 Recipient temporarily unavailable\r\n' : '250 SMTP test ready\r\n');
        } else if (/^(EHLO|HELO|MAIL FROM)\b/i.test(line)) socket.write('250 SMTP test ready\r\n');
        else socket.write('502 Not supported\r\n');
      }
    });
  });
}


function decodeMessage(raw) {
  return raw.replace(/=\n/g,'').replace(/(?:=[A-F0-9]{2})+/g,hex=>Buffer.from(hex.replace(/=/g,''),'hex').toString('utf8'));
}

async function matchingMail(messages, match) {
  for (let attempt=0; attempt<120; attempt++) {
    const result = messages.map(decodeMessage).find(match);
    if (result) return result;
    await pause(25);
  }
  assert.fail('No llegó el correo de la aplicación al receptor SMTP de prueba.');
}

module.exports = { receive, decodeMessage, matchingMail };
