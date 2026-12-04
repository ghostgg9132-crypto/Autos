const { createHmac, timingSafeEqual } = require('node:crypto');
const { origin, production } = require('./config');

const mode = process.env.PAYMENT_MODE || 'disabled';
const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);
const gateways = { mercadopago: 'Mercado Pago', flow: 'Flow' };
const sandbox = mode === 'sandbox';
const live = mode === 'live';
const mpToken = (sandbox ? process.env.MERCADOPAGO_TEST_ACCESS_TOKEN : live && process.env.MERCADOPAGO_ACCESS_TOKEN) || '';
const mpSecret = (sandbox ? process.env.MERCADOPAGO_TEST_WEBHOOK_SECRET : live && process.env.MERCADOPAGO_WEBHOOK_SECRET) || '';
const flowKey = (sandbox ? process.env.FLOW_SANDBOX_API_KEY : live && process.env.FLOW_API_KEY) || '';
const flowSecret = (sandbox ? process.env.FLOW_SANDBOX_SECRET_KEY : live && process.env.FLOW_SECRET_KEY) || '';
const flowBase = mode === 'live' ? 'https://www.flow.cl/api' : 'https://sandbox.flow.cl/api';
const mpBase = 'https://api.mercadopago.com';
const fail = (status, message) => Object.assign(new Error(message), { status });
const apiTimeoutMs = 8500;
const flowCreationBudgetMs = 10_000;
const minimumCheckoutMs = 30_000;

if (!['demo', 'sandbox', 'live', 'disabled'].includes(mode) || (mode === 'demo' && (production || !local))) {
  throw new Error('PAYMENT_MODE=demo se admite únicamente en desarrollo con un origen local.');
}
if (['sandbox', 'live'].includes(mode) && (!origin.startsWith('https://') || local)) {
  throw new Error('Las pasarelas requieren una URL pública HTTPS para las notificaciones.');
}
if (mpToken.startsWith('TEST-') && live) {
  throw new Error('El token de Mercado Pago debe corresponder al ambiente de pago.');
}
if ((sandbox || live) && (
  (process.env.MERCADOPAGO_TEST_ACCESS_TOKEN && process.env.MERCADOPAGO_TEST_ACCESS_TOKEN === process.env.MERCADOPAGO_ACCESS_TOKEN) ||
  (process.env.FLOW_SANDBOX_API_KEY && process.env.FLOW_SANDBOX_API_KEY === process.env.FLOW_API_KEY)
)) {
  throw new Error('Use credenciales distintas para sandbox y producción.');
}

function available() {
  if (mode === 'demo') return Object.keys(gateways);
  if (mode === 'disabled') return [];
  return [mpToken && mpSecret && 'mercadopago', flowKey && flowSecret && 'flow'].filter(Boolean);
}

const hmac = (secret, message) => createHmac('sha256', secret).update(message).digest('hex');
function flowForm(values) {
  const params = { ...values, apiKey: flowKey };
  const message = Object.keys(params).sort().map(key => key + params[key]).join('');
  return new URLSearchParams({ ...params, s: hmac(flowSecret, message) });
}

function mpSignature(req, url) {
  const id = url.searchParams.get('data.id');
  const requestId = req.headers['x-request-id'];
  const raw = req.headers['x-signature'];
  if (!/^\d{1,24}$/.test(id ?? '') || typeof requestId !== 'string' ||
      !/^[a-zA-Z0-9-]{1,150}$/.test(requestId) || typeof raw !== 'string') return null;
  const parts = Object.fromEntries(raw.split(',').map(part => part.trim().split('=')));
  if (!/^\d{10,13}$/.test(parts.ts ?? '') || !/^[\da-f]{64}$/i.test(parts.v1 ?? '')) return null;
  const expected = hmac(mpSecret, `id:${id};request-id:${requestId};ts:${parts.ts};`);
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts.v1, 'hex')) ? id : null;
}

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(apiTimeoutMs), ...options });
    if (response.ok) return await response.json();
  } catch {}
  throw fail(502, 'La pasarela no pudo confirmar la operación. Revise Mis pedidos antes de volver a pagar.');
}

function checkoutUrl(value, hosts) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) {
    throw fail(502, 'La pasarela devolvió una dirección de pago inválida.');
  }
  return url;
}

function assertCanOpen(order) {
  const remainingMs = order.vence - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs < minimumCheckoutMs) {
    throw fail(409, 'Queda muy poco tiempo para abrir el pago. Revise el vencimiento del pedido y solicite otra cotización si corresponde.');
  }
  return remainingMs;
}

async function start(order, provider, email) {
  if (!available().includes(provider) || (!sandbox && !live)) throw fail(503, 'La pasarela no está habilitada en este entorno.');
  const remainingMs = assertCanOpen(order);
  const title = (order.tipo === 'arriendo' ? 'Arriendo de ' : 'Compra de ') + order.vehiculo;
  if (provider === 'mercadopago') {
    const back = origin + '/mi-cuenta?pedido=' + order.id;
    const body = {
      items: [{ id: String(order.publicacion_id), title, quantity: 1, currency_id: 'CLP', unit_price: order.total }],
      external_reference: order.id, back_urls: { success: back, pending: back, failure: back },
      auto_return: 'approved', notification_url: origin + '/pagos/mercadopago?source_news=webhooks',
      binary_mode: true, payment_methods: { excluded_payment_types: ['ticket','atm','bank_transfer'].map(id => ({ id })) },
      expires: true, expiration_date_from: new Date(order.creado).toISOString(),
      expiration_date_to: new Date(order.vence).toISOString(),
    };
    if (email) body.payer = { email };
    const result = await api(mpBase + '/checkout/preferences', {
      method: 'POST', headers: { Authorization: 'Bearer ' + mpToken, 'Content-Type': 'application/json', 'X-Idempotency-Key': order.id },
      body: JSON.stringify(body),
    });
    const url = checkoutUrl(sandbox ? result.sandbox_init_point : result.init_point,
      sandbox ? ['sandbox.mercadopago.cl','sandbox.mercadopago.com'] : ['www.mercadopago.cl','www.mercadopago.com']);
    return { url: url.href, token: String(result.id || '') };
  }
  // Flow cuenta desde que crea la orden, no desde que sale la solicitud del portal.
  const timeout = Math.floor((remainingMs - flowCreationBudgetMs) / 1000);
  const body = flowForm({ commerceOrder: order.id, subject: title, currency: 'CLP', amount: order.total, email,
    urlConfirmation: origin + '/pagos/flow', urlReturn: origin + '/pagos/flow/retorno',
    timeout,
  });
  const result = await api(flowBase + '/payment/create', { method: 'POST', body });
  const url = checkoutUrl(result.url, mode === 'live' ? ['www.flow.cl','flow.cl'] : ['sandbox.flow.cl']);
  const token = String(result.token ?? '');
  if (!/^[a-zA-Z0-9_-]{8,180}$/.test(token)) throw fail(502, 'Flow devolvió un identificador de pago inválido.');
  url.searchParams.set('token', token);
  return { url: url.href, token };
}

function approvalTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

async function mpStatus(id) {
  if (!available().includes('mercadopago') || (!sandbox && !live)) throw fail(503, 'Mercado Pago no está habilitado en este entorno.');
  if (!/^\d{1,24}$/.test(String(id))) throw fail(400, 'Identificador de pago inválido.');
  const result = await api(mpBase + '/v1/payments/' + id, { headers: { Authorization: 'Bearer ' + mpToken } });
  return { id: String(result.id), ref: String(result.external_reference || ''), amount: Number(result.transaction_amount),
    refundedAmount:Number(result.transaction_amount_refunded || 0),
    currency: result.currency_id, state: String(result.status), live: result.live_mode, approvedAt: approvalTime(result.date_approved) };
}

async function flowStatus(token) {
  if (!available().includes('flow') || (!sandbox && !live)) throw fail(503, 'Flow no está habilitado en este entorno.');
  if (!/^[a-zA-Z0-9_-]{8,180}$/.test(token ?? '')) throw fail(400, 'Identificador de Flow inválido.');
  const result = await api(flowBase + '/payment/getStatus?' + flowForm({ token }));
  const states = { 1: 'pending', 2: 'approved', 3: 'rejected', 4: 'cancelled' };
  return { id: String(result.flowOrder ?? ''), ref: String(result.commerceOrder || ''), amount: Number(result.amount),
    currency: result.currency, state: states[result.status] || 'pending', live,
    confirmedAmount: result.paymentData?.amount == null ? null : Number(result.paymentData.amount),
    confirmedCurrency: result.paymentData?.currency || null, approvedAt: approvalTime(result.paymentData?.date) };
}

module.exports = { mode, gateways, available, assertCanOpen, start, mpStatus, flowStatus, mpSignature };
