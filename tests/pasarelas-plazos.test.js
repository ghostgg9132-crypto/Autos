'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHmac } = require('node:crypto');

Object.assign(process.env, {
  NODE_ENV:'development', APP_URL:'https://piloto.flota.example', APP_DOMAIN:'',
  PAYMENT_MODE:'sandbox', MERCADOPAGO_TEST_ACCESS_TOKEN:'APP_USR-fixture-sandbox', MERCADOPAGO_TEST_WEBHOOK_SECRET:'fixture',
  FLOW_SANDBOX_API_KEY:'flow-test-key', FLOW_SANDBOX_SECRET_KEY:'flow-test-secret',
  MERCADOPAGO_ACCESS_TOKEN:'APP_USR-fixture-production', FLOW_API_KEY:'flow-unused-live',
});
const payments = require('../src/market-payments');
const now = Date.parse('2026-12-04T15:00:00Z');
const order = { id:'CF-0123456789abcdef01234567', publicacion_id:2, tipo:'arriendo', vehiculo:'Vehículo de prueba',
  total:39_900, creado:now-20_000, vence:now+95_400 };

test('Flow recibe el vencimiento de la orden antes de que se libere el vehículo', async (t) => {
  t.mock.method(Date,'now',() => now);
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(url,'https://sandbox.flow.cl/api/payment/create');
    const fields = Object.fromEntries(options.body);
    const signature = fields.s;
    delete fields.s;
    assert.equal(signature,createHmac('sha256','flow-test-secret')
      .update(Object.keys(fields).sort().map(key => key+fields[key]).join('')).digest('hex'));
    assert.equal(fields.timeout,'85');
    assert.equal(Object.hasOwn(fields,'checkout_timeout'),false);
    const gatewayExpiry = now + 8500 + Number(fields.timeout) * 1000;
    assert.ok(gatewayExpiry <= order.vence);
    assert.equal(fields.apiKey,'flow-test-key');
    return Response.json({ url:'https://sandbox.flow.cl/app/web/pay.php', token:'flow-fixture-token' });
  });
  const checkout = await payments.start(order,'flow','cliente@flota.example');
  assert.equal(new URL(checkout.url).searchParams.get('token'),'flow-fixture-token');
});

test('Mercado Pago usa el cierre exacto de la reserva y omite medios diferidos', async (t) => {
  t.mock.method(Date,'now',() => now);
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(url,'https://api.mercadopago.com/checkout/preferences');
    assert.equal(options.headers.Authorization,'Bearer APP_USR-fixture-sandbox');
    const body = JSON.parse(options.body);
    assert.equal(body.expires,true);
    assert.equal(Date.parse(body.expiration_date_from),order.creado);
    assert.equal(Date.parse(body.expiration_date_to),order.vence);
    assert.equal(body.binary_mode,true);
    assert.deepEqual(body.payment_methods.excluded_payment_types.map(item=>item.id),['ticket','atm','bank_transfer']);
    return Response.json({ id:'pref-fixture', sandbox_init_point:'https://sandbox.mercadopago.cl/checkout/start' });
  });
  assert.equal((await payments.start(order,'mercadopago','')).token,'pref-fixture');
});

test('una reserva vencida o con menos de 30 segundos no inicia una pasarela', async (t) => {
  t.mock.method(Date,'now',() => now);
  const call = t.mock.method(globalThis,'fetch',() => assert.fail('No debe salir una solicitud de pago'));
  for (const provider of ['flow','mercadopago']) {
    for (const vence of [now-1,now,now+29_999]) {
      await assert.rejects(payments.start({...order,vence},provider,'cliente@flota.example'),{status:409});
    }
  }
  assert.equal(call.mock.callCount(),0);
});

test('solo conserva la fecha de aprobación de la pasarela con zona horaria explícita', async (t) => {
  t.mock.method(globalThis,'fetch',async resource => {
    if (new URL(resource).hostname === 'api.mercadopago.com') {
      return Response.json({ id:1, external_reference:order.id, transaction_amount:order.total, currency_id:'CLP',
        status:'approved', live_mode:false, date_approved:'2026-12-04T12:00:00.000-03:00' });
    }
    return Response.json({ flowOrder:1, commerceOrder:order.id, amount:order.total, currency:'CLP', status:2,
      paymentData:{ date:'2026-12-04 12:00:00', amount:order.total, currency:'CLP' } });
  });
  assert.equal((await payments.mpStatus('1')).approvedAt,now);
  assert.equal((await payments.flowStatus('flow-fixture-token')).approvedAt,null);
});
