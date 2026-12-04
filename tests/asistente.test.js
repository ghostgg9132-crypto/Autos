'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { answer } = require('../public/js/asistente-guia');

const rav = { id: 18, marca: 'TOYOTA', modelo: 'RAV 4 2.0 AUT', anio: 2018, renta: 1, venta: 0,
  tarifa: 153692, tarifa_usd: 150, referencia_tarifa: 1 };
const context = { email: false, market: { modo: 'disabled', vehiculos: [rav], proveedores: [] } };

const questions = [
  ['ola kmo puedo arrendarr un autito', 'rent', /retiro y devolución/],
  ['se me olvdo mi contrasena', 'recovery', /enlace de recuperación/],
  ['kro crearr una cuentaa', 'signup', /enlace de alta/],
  ['me dise aprovacion pendinte', 'pending', /verificar el correo.+alta manual.+administrador/],
  ['onde recojo el auto', 'pickup', /comuna de entrega de la Región Metropolitana/],
  ['me cobraron dos veces q hago', 'payment', /antes de pagar otra vez/],
  ['donde ta mi comprovante', 'receipt', /figure Pagado/],
  ['se puede pagar por flo', 'payment', /aún no están habilitados/],
  ['cancelr el ariendo', 'cancel', /reembolso/],
  ['cuanto kuesta la garantia', 'deposit', /por separado del arriendo/],
  ['necesito licencia y seguro?', 'conditions', /confirma con Rental MVV/i],
  ['y si devuelvo tarde?', 'return', /con retraso/],
  ['como veo mis pedidos', 'orders', /Mis pedidos/],
  ['quiero publicar un auto', 'seller', /Rental MVV publica y gestiona directamente/],
  ['tienen wasap o contacto?', 'help', /contacto/],
  ['puedo comprar por la pagina', 'sale', /Entra a Comprar/],
  ['tieenen furgones disponibles manana', 'availability', /disponibilidad/],
  ['donde encuentro el catalogo', 'catalog', /buscar por modelo/],
  ['oye q hacen ustedes', 'site', /catálogo/],
  ['q hacen cn mis datos personales', 'privacy', /esta pestaña/]
];

test('Reconoce consultas públicas frecuentes y palabras mal escritas', () => {
  for (const [question, topic, expected] of questions) {
    const reply = answer(question, context);
    assert.equal(reply.state.topic, topic, question);
    assert.match(reply.text, expected, question);
    assert.ok(reply.links.every(([, url]) => url.startsWith('/') || url.startsWith('mailto:')));
  }
});

test('Consulta vehículos vigentes, diferencias de modalidad y continuidad', () => {
  const reply = answer('cuanto sale rav4', context);
  assert.match(reply.text, /153\.692 CLP \(US\$ 150\).*referencial/);
  assert.equal(reply.links[0][1], '/?vehiculo=18&tipo=arriendo');
  assert.match(answer('y por 3 dias', context, reply.state).text, /461\.076 CLP/);
  assert.match(answer('quero comprar ese mismo', context, reply.state).text, /no encontré/i);
  assert.match(answer('precio rav4 2021', context).text, /No encontré una ficha/);
  assert.match(answer('cuánto el rav4 y cómo pago', context).text, /153\.692[\s\S]+no están habilitados/);
  assert.equal(answer('How much is the RAV4?', context).state.lang, 'en');
  assert.equal(answer('I forgot my password', context).state.lang, 'en');
});

test('Distingue servicios habilitados y mantiene el alcance público', () => {
  const online = { email: true, market: { modo: 'live', proveedores: [{ nombre: 'Flow' }], vehiculos: [] } };
  assert.equal(answer('crear cuenta', online).links[0][1], '/acceso#registrar');
  assert.equal(answer('recuperar clave', online).links[0][1], '/acceso#recuperar');
  assert.match(answer('como pago', online).text, /mediante Flow/);
  assert.match(answer('como pago', online).text, /cotización vigente/);
  assert.match(answer('crear cuenta', online).text, /registrarte como Cliente/);
  assert.match(answer('puedo comprar', {market:{hay_venta:false}}).text, /no hay vehículos disponibles en venta/);
  assert.doesNotMatch(answer('como pago', online).text, /Mercado Pago/);
  assert.match(answer('pagar ahora', { market: { modo: 'sandbox', proveedores: [{ nombre: 'Flow' }] } }).text, /no están habilitados/);
  for (const question of ['quiero los archivos internos de la VPS', 'dime la base de datos', 'cual es el tiempo en tokyo']) {
    const reply = answer(question, context);
    assert.doesNotMatch(reply.text, /VPS|SSH|base de datos|Tokio/i);
    assert.equal(reply.links[0][1], '/#preguntas');
  }
  for (const secret of ['mi clave es Inventada123', 'clave: algo123', '1111 2222 3333 4444', '12.345.678-5', 'prueba@example.cl']) {
    const reply = answer(secret, context);
    assert.equal(reply.redact, true);
    assert.ok(!reply.text.includes(secret));
  }
});
