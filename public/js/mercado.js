'use strict';

const marketPath = '/api/mercado';
const accountPage = location.pathname === '/mi-cuenta';
const address = new URL(location.href);
const fleetPage = !accountPage && (address.searchParams.get('seccion') === 'flota' || address.searchParams.has('tipo') || address.searchParams.has('vehiculo'));
const $ = selector => document.querySelector(selector);
const dialog = $('#marketDialog');
const panel = $('#dialogBody');
const money = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
const dates = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeZone: 'UTC' });
const chileTime = new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' });
const sellerRoles = ['editor', 'admin'];
const roleNames = { admin: 'Administrador', editor: 'Vendedor', lector: 'Cliente' };
const states = { reservada: 'Reserva temporal', pago_pendiente: 'Pago pendiente', pagada: 'Pagado', vencida: 'Reserva vencida',
  cancelada: 'Cancelado', revision: 'En revisión', reembolsada: 'Reembolsado', rechazada: 'Pago rechazado' };
const handoffStates = { pendiente: 'Pendiente de entrega', entregado: 'Entregado', devuelto: 'Devuelto' };
const transmissions = ['Manual', 'Automática', 'Semiautomática', 'No aplica', 'Por confirmar'];
const fuels = ['Bencina', 'Gasolina', 'Diésel', 'Híbrido', 'Eléctrico', 'Gas', 'No aplica', 'Por confirmar'];
const imageKinds = [['compacto', 'Auto compacto'], ['suv', 'SUV'], ['camioneta', 'Camioneta'], ['van', 'Van'],
  ['electrico', 'Eléctrico'], ['moto', 'Moto']];
let profile = null;
let mode = address.searchParams.get('tipo') === 'venta' ? 'venta' : 'arriendo';
let market = { vehiculos: [], categorias: [], comunas: [], proveedores: [], modo: 'disabled', hoy: '' };
let accountTab = 'pedidos';
let requestNumber = 0;
let activeVehicle = null;
let openedReceipt = null;
let toastTimer;

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function price(value) { return money.format(Number(value) || 0); }
function usd(value) { return 'US$ ' + Number(value).toLocaleString('es-CL'); }
function date(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? dates.format(new Date(value + 'T12:00:00Z')) : '—'; }
function timestamp(value) { return value && Number.isFinite(Number(value)) ? chileTime.format(new Date(Number(value))) : '—'; }
function vehicleName(item) { return [item.marca, item.modelo].filter(Boolean).join(' '); }
function valueOptions(items, selected) {
  return items.map(item => {
    const [value, label] = Array.isArray(item) ? item : [item, item];
    return `<option value="${esc(value)}"${String(selected) === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

function imageSource(value) {
  try {
    const url = new URL(value || '/flota.jpg', location.origin);
    if (url.origin === location.origin && (url.pathname === '/flota.jpg' ||
        url.pathname.startsWith('/mercado/') || /^\/fotos-renta\/\d+$/.test(url.pathname))) return esc(url.pathname + url.search);
  } catch { /* Se conserva la foto de respaldo. */ }
  return '/flota.jpg';
}

function imgFallback(root) {
  for (const img of root.querySelectorAll('img[data-fallback]')) {
    img.addEventListener('error', () => { if (img.getAttribute('src') !== '/flota.jpg') img.src = '/flota.jpg'; }, { once: true });
    if (img.complete && !img.naturalWidth) img.src = '/flota.jpg';
  }
}

async function api(path, options = {}) {
  const { body, ...rest } = options;
  const raw = body instanceof Blob;
  const response = await fetch(path, { cache: 'no-store', ...rest,
    headers: { ...(body === undefined ? {} : { 'Content-Type': raw ? 'image/jpeg' : 'application/json' }), ...rest.headers },
    body: body === undefined || raw ? body : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'No se pudo completar la solicitud.'), { status: response.status, codigo: data.codigo });
  return data;
}

const get = path => api(marketPath + path);
const post = (path, body = {}) => api(marketPath + path, { method: 'POST', body });
function message(element, text, kind = 'error') {
  if (!element) return;
  element.hidden = !text;
  element.textContent = text || '';
  element.dataset.kind = kind;
}

function notify(text, kind = 'success') {
  const element = $('#marketToast');
  window.clearTimeout(toastTimer);
  message(element, text, kind);
  toastTimer = window.setTimeout(() => message(element, ''), 5500);
}

const accountMessage = text => message($('#accountMessage'), text);
const formMessage = '<p class="form-message wide" role="alert" data-form-message hidden></p>';
const closeButton = '<button class="btn btn-outline" type="button" data-dialog-close>Cerrar</button>';

function openModal(title, content) {
  $('#dialogTitle').textContent = title;
  panel.innerHTML = content;
  imgFallback(panel);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  $('#dialogClose').focus({ preventScroll: true });
}

function wrapForm(form, callback) {
  form.addEventListener('invalid', event => {
    event.preventDefault();
    const field = event.target;
    const label = field.closest('label')?.childNodes[0]?.textContent?.trim() || 'el campo';
    message(form.querySelector('[data-form-message]'), `Revisa ${label}: ${field.validationMessage}`);
  }, true);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    const feedback = form.querySelector('[data-form-message]');
    if (submit.disabled) return;
    message(feedback, '');
    submit.disabled = true;
    try { await callback(new FormData(form), submit); }
    catch (error) {
      message(feedback, error.message);
      feedback?.scrollIntoView({ block: 'nearest' });
    } finally {
      submit.disabled = false;
    }
  });
}

function setMode(next) {
  if (!['arriendo', 'venta'].includes(next)) return;
  mode = next;
  $('#searchForm').dataset.mode = mode;
  for (const control of document.querySelectorAll('[data-mode]')) control.setAttribute('aria-pressed', control.dataset.mode === mode);
  for (const field of document.querySelectorAll('.search-date')) {
    field.hidden = mode === 'venta';
    field.querySelector('input').disabled = mode === 'venta';
  }
}

function dateSpan(start, end) {
  if (!start || !end) return 0;
  const span = (Date.parse(end + 'T00:00Z') - Date.parse(start + 'T00:00Z')) / 86400000;
  return Math.max(0, Number.isFinite(span) ? span : 0);
}

function searchKey(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es-CL');
}

function dateValid(start, end, optional = false) {
  if (optional && !start && !end) return;
  if (!start || !end) throw new Error('Indica las fechas de retiro y devolución.');
  if (market.hoy && start < market.hoy) throw new Error('El retiro debe ser hoy o en una fecha futura.');
  const duration = dateSpan(start, end);
  if (!duration) throw new Error('La devolución debe ser posterior al día de retiro.');
  if (duration > 90) throw new Error('Puedes reservar hasta 90 días de arriendo por pedido.');
  if (market.hoy && dateSpan(market.hoy, start) > 365) throw new Error('Elige un retiro dentro de los próximos 365 días.');
}

function empty(title, detail, action = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(detail)}</p>${action}</div>`;
}

function specs(item) {
  return [item.transmision, item.combustible, item.asientos && `${item.asientos} asientos`].filter(Boolean).map(text => `<li>${esc(text)}</li>`).join('');
}

function renderCatalog() {
  const companySelect = $('#catalogCompany');
  const company = companySelect.value;
  companySelect.innerHTML = '<option value="">Todas las empresas</option>' + valueOptions((market.empresas || []).map(e => [e.id,e.nombre]), company);
  const select = $('#catalogCategory');
  const category = select.value;
  select.innerHTML = '<option value="">Todas las categorías</option>' + valueOptions(market.categorias, category);
  $('#marketCities').innerHTML = valueOptions(market.comunas);
  if (market.hoy) {
    $('#searchStart').min = market.hoy;
    $('#searchEnd').min = market.hoy;
  }
  const order = $('#catalogSort').value;
  const items = market.vehiculos.slice();
  const displayedPrice = item => Number(mode === 'venta' ? item.precio : item.tarifa);
  if (order === 'price') items.sort((a, b) => displayedPrice(a) - displayedPrice(b));
  if (order === 'year') items.sort((a, b) => Number(b.anio) - Number(a.anio));
  $('#catalogCount').textContent = items.length === 1 ? '1 vehículo encontrado' : `${items.length} vehículos encontrados`;
  $('#catalogTitle').textContent = mode === 'venta' ? 'Vehículos en venta' : 'Vehículos en arriendo';
  $('#vehicleList').innerHTML = items.length ? items.map(item => `
    <article class="vehicle-card">
      <div class="card-media"><img data-fallback src="${imageSource(item.foto)}" alt="${esc(vehicleName(item))}" loading="lazy">
        <span class="category-label">${esc(item.categoria)}</span></div>
      <div class="card-content">
        <h3>${esc(vehicleName(item))}</h3><span class="card-location">${esc(item.comuna)} · ${esc(item.anio)}</span>
        <ul class="card-specs" aria-label="Características">${specs(item)}</ul>
        <div class="card-price"><div><strong class="price-amount">${price(displayedPrice(item))}</strong>
          <span class="price-note">${mode === 'arriendo' && item.tarifa_usd ? 'CLP · ' + esc(usd(item.tarifa_usd)) + ' · ' : ''}${mode === 'venta' ? 'total' : '/ día'}${mode === 'arriendo' && item.referencia_tarifa ? ' · Referencial' : ''}</span></div>
          <button type="button" class="btn btn-outline btn-small" data-vehicle="${esc(item.id)}" aria-label="Ver ficha de ${esc(vehicleName(item))}">Ver ficha</button></div>
      </div>
    </article>`).join('') : empty('No encontramos vehículos', 'Prueba con otra ubicación, categoría o fechas.',
    '<button class="btn btn-outline" type="button" data-clear-search>Quitar filtros</button>');
  imgFallback($('#vehicleList'));
}

async function loadCatalog(scroll = false) {
  const current = ++requestNumber;
  const feedback = $('#searchMessage');
  const list = $('#vehicleList');
  message(feedback, '');
  try {
    const comm = $('#searchCity').value.trim();
    const start = $('#searchStart').value;
    const end = $('#searchEnd').value;
    if (mode === 'arriendo') dateValid(start, end, true);
    const params = new URLSearchParams({ tipo: mode });
    if (comm) {
      const location = market.comunas.find(value => searchKey(value) === searchKey(comm));
      if (location) params.set('comuna', location);
      else params.set('q', comm);
    }
    if ($('#catalogCategory').value) params.set('categoria', $('#catalogCategory').value);
    if ($('#catalogCompany').value) params.set('empresa', $('#catalogCompany').value);
    if (mode === 'arriendo' && start && end) {
      params.set('desde', start);
      params.set('hasta', end);
    }
    list.setAttribute('aria-busy', 'true');
    const data = await get('/catalogo?' + params);
    if (requestNumber !== current) return;
    market = data;
    renderCatalog();
    if (scroll) $('#catalogo').scrollIntoView({ block: 'start' });
  } catch (error) {
    if (requestNumber !== current) return;
    message(feedback, error.message);
    if (!market.vehiculos.length) list.innerHTML = empty('El catálogo no está disponible', 'Vuelve a intentarlo en un momento.');
  } finally {
    if (requestNumber === current) list.setAttribute('aria-busy', 'false');
  }
}

function bookingForm(item, kind) {
  const rent = kind === 'arriendo';
  const start = $('#searchStart').value;
  const end = $('#searchEnd').value;
  const signIn = '/acceso?vehiculo=' + encodeURIComponent(item.id) + '&tipo=' + encodeURIComponent(kind);
  return `<section class="reserve-box"><h3>${rent ? 'Fechas del arriendo' : 'Precio de compra'}</h3>
    <form id="bookingForm">
      ${rent ? `<div class="editor-grid"><label>Retiro<input type="date" name="desde" min="${esc(market.hoy)}" value="${esc(start)}" lang="es-CL" required></label>
      <label>Devolución<input type="date" name="hasta" min="${esc(market.hoy)}" value="${esc(end)}" lang="es-CL" required></label></div>` : ''}
      <div class="quote-summary" id="localQuote" aria-live="polite"></div>
      ${formMessage}
      <div class="dialog-actions">
        ${rent && item.referencia_tarifa ? `<a class="btn btn-primary" href="mailto:jpdelsante@mvv.cl?subject=${encodeURIComponent('Cotización de arriendo: ' + vehicleName(item))}">Solicitar cotización</a>`
          : !profile ? `<a class="btn btn-primary" href="${signIn}">Iniciar sesión para ${rent ? 'arrendar' : 'comprar'}</a>`
          : profile.rol !== 'lector' ? '<p class="form-note">Las reservas y compras se realizan desde una cuenta de Cliente.</p>'
          : !market.proveedores.length ? '<p class="form-note">El pago en línea no está disponible por el momento.</p>'
          : `<button class="btn btn-primary" type="submit">${rent ? 'Reservar arriendo' : 'Continuar con la compra'}</button>`}
      </div>
    </form></section>`;
}

function details(item, selected) {
  const kind = selected === 'venta' && item.venta ? 'venta' : item.renta ? 'arriendo' : 'venta';
  const rent = kind === 'arriendo';
  activeVehicle = item;
  openModal(vehicleName(item), `
    <div class="detail-grid"><div class="detail-photo"><img data-fallback src="${imageSource(item.foto)}" alt="${esc(vehicleName(item))}"></div>
      <div class="detail-copy"><p class="eyebrow">${esc(item.categoria)}</p><h3>${esc(item.anio)} · ${esc(item.comuna)}</h3>
        <ul class="detail-specs" aria-label="Características">${specs(item)}</ul>
        <p>${esc(item.descripcion || 'Revisa las condiciones antes de confirmar tu solicitud.')}</p>
        <p class="form-note">${item.vendedor ? 'Publicado por ' + esc(item.vendedor) : ''}
          ${item.foto_referencial ? ' · Foto referencial' : ''}</p>
      </div></div>
    ${item.venta && item.renta ? `<div class="section-actions"><button class="btn btn-text" type="button" data-detail-mode="${rent ? 'venta' : 'arriendo'}">
    ${rent ? 'Ver precio de compra' : 'Ver precio de arriendo'}</button></div>` : ''}
    ${bookingForm(item, kind)}`);
  const form = $('#bookingForm');
  function quote() {
    const inputs = new FormData(form);
    const start = inputs.get('desde');
    const end = inputs.get('hasta');
    const days = dateSpan(start, end);
    const total = modeTotal(item, rent, days);
    $('#localQuote').innerHTML = rent
      ? `<p>${price(item.tarifa)} CLP por día${item.tarifa_usd ? ' · ' + usd(item.tarifa_usd) : ''}${days ? ' · ' + days + (days === 1 ? ' día' : ' días') : ''}</p>
         ${days ? `<p><strong>${price(total)} CLP</strong> ${item.referencia_tarifa ? 'estimados' : 'por el arriendo'}</p>` : '<p>Selecciona las fechas para calcular el total.</p>'}
         ${item.referencia_tarifa ? '<p>Valores referenciales. Confirma la tarifa final y la disponibilidad antes de reservar.</p>' : ''}
         <p>Garantía informada por el vendedor ${price(item.garantia)} CLP. Se presenta por separado.</p>
         <p>${Number(item.kilometros) ? esc(item.kilometros) + ' km incluidos por día.' : 'Kilometraje por coordinar con el vendedor.'}</p>`
      : `<strong>${price(total)} CLP</strong>`;
  }
  quote();
  form.addEventListener('input', quote);
  if (form.querySelector('[type=submit]')) wrapForm(form, async data => {
    const start = data.get('desde');
    const end = data.get('hasta');
    if (rent) dateValid(start, end);
    const order = await post('/pedidos', { publicacion_id: item.id, tipo: kind, ...(rent ? { desde: start, hasta: end } : {}) });
    showCheckout(order);
  });
}

function modeTotal(item, rent, days) { return rent ? Number(item.tarifa) * days : Number(item.precio); }

async function openVehicle(id) {
  try { details(await get('/vehiculos/' + encodeURIComponent(id)), mode); }
  catch (error) { notify(error.message, 'error'); }
}

const orderPath = id => '/pedidos/' + encodeURIComponent(id);
const providerNames = { mercadopago: 'Mercado Pago', flow: 'Flow' };
function operation(order) { return order.tipo === 'arriendo' ? 'Arriendo' : 'Compra'; }
function orderDates(order) {
  if (order.tipo !== 'arriendo') return '';
  return ` · ${date(order.desde)} a ${date(order.hasta)} (${esc(order.dias)} ${order.dias === 1 ? 'día' : 'días'})`;
}

function orderStatus(order) {
  return `<span class="status" data-state="${esc(order.estado)}">${esc(states[order.estado] || order.estado)}</span>`;
}

function orderLink() { return '<a class="btn btn-outline" href="/mi-cuenta">Ir a mi cuenta</a>'; }

function externalCheckout(value) {
  const parsed = new URL(value);
  const hosts = ['www.mercadopago.cl', 'sandbox.mercadopago.cl', 'www.mercadopago.com',
    'sandbox.mercadopago.com', 'flow.cl', 'www.flow.cl', 'sandbox.flow.cl'];
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
      parsed.port || !hosts.includes(parsed.hostname)) throw new Error('La dirección de pago no es válida.');
  return parsed;
}

function showCheckout(order) {
  const summary = `<p>${esc(operation(order))} de <strong>${esc(order.vehiculo)}</strong>${orderDates(order)}.</p>
    <p class="quote-summary">Total del pedido <strong>${price(order.total)} CLP</strong></p>
    ${Number(order.garantia) ? `<p class="form-note">Garantía informada por separado ${price(order.garantia)} CLP.</p>` : ''}
    ${order.vence ? `<p class="form-note">Esta reserva temporal vence el ${timestamp(order.vence)}.</p>` : ''}`;
  if (!market.proveedores.length) {
    openModal('Pago en línea', summary + '<p class="form-message">Los medios de pago no están disponibles en este momento.</p><div class="dialog-actions">' + orderLink() + closeButton + '</div>');
    return;
  }
  const providers = order.proveedor ? market.proveedores.filter(provider => provider.id === order.proveedor) : market.proveedores;
  if (!providers.length) {
    openModal('Pago en línea', summary + '<p class="form-message">El medio de pago de esta reserva no está disponible.</p><div class="dialog-actions">' + orderLink() + closeButton + '</div>');
    return;
  }
  openModal('Elige cómo pagar', summary + `
    ${market.modo === 'demo' ? '<p class="form-note">Modo de prueba. Puedes simular el resultado sin cobro.</p>' : ''}
    <form id="checkoutForm">
      <div class="checkout-list">
        ${providers.map((provider, index) => `<label class="checkout-provider"><input type="radio" name="proveedor" value="${esc(provider.id)}"${index === 0 ? ' checked' : ''}>
        ${esc(provider.nombre)}</label>`).join('')}
      </div>
      <label class="checkout-email" id="checkoutEmail" hidden>Correo para el pago
        <input name="email" type="email" maxlength="254" autocomplete="email" value="${esc(profile?.email || '')}">
      </label>
      ${formMessage}
      <div class="dialog-actions">${orderLink()}<button class="btn btn-primary" type="submit">Continuar al pago</button></div>
    </form>`);
  const form = $('#checkoutForm');
  function emailVisibility() {
    const needsEmail = market.modo !== 'demo' && new FormData(form).get('proveedor') === 'flow';
    $('#checkoutEmail').hidden = !needsEmail;
    $('#checkoutEmail input').required = needsEmail;
    $('#checkoutEmail input').disabled = !needsEmail;
  }
  emailVisibility();
  form.addEventListener('change', emailVisibility);
  wrapForm(form, async data => {
    const provider = data.get('proveedor');
    const email = data.get('email');
    const result = await post(orderPath(order.id) + '/pago', { proveedor: provider, ...(email ? { email } : {}) });
    if (result.simulado) showSimulation(result.pedido || order, provider);
    else location.assign(externalCheckout(result.url));
  });
}

function showSimulation(order, provider) {
  openModal('Pago simulado · ' + (providerNames[provider] || 'Pasarela'), `
    <p class="quote-summary">${esc(order.vehiculo)} · <strong>${price(order.total)} CLP</strong></p>
    <p class="form-note">Ninguna opción genera un cobro real.</p>
    <p class="form-message" id="simulationMessage" role="alert" hidden></p>
    <div class="dialog-actions"><button class="btn btn-outline btn-danger" type="button" id="rejectPayment">Simular rechazo</button>
      <button class="btn btn-primary" type="button" id="approvePayment">Simular pago aprobado</button></div>`);
  const approve = $('#approvePayment');
  const reject = $('#rejectPayment');
  async function settle(result) {
    approve.disabled = reject.disabled = true;
    try {
      const paid = await post(orderPath(order.id) + '/simular', { resultado: result });
      showOrder(paid);
      if (accountPage) await loadAccount();
    } catch (error) {
      message($('#simulationMessage'), error.message);
    } finally {
      approve.disabled = reject.disabled = false;
    }
  }
  approve.addEventListener('click', () => settle('approved'));
  reject.addEventListener('click', () => settle('rejected'));
}

function showOrder(order) {
  const id = esc(order.id);
  const controls = `
    ${order.puede_pagar ? `<button class="btn btn-primary" type="button" data-order-pay="${id}">Pagar ahora</button>` : ''}
    ${order.estado === 'pagada' ? `<button class="btn btn-primary" type="button" data-receipt="${id}">Ver comprobante</button>` : ''}
    ${order.puede_cancelar ? `<button class="btn btn-outline btn-danger" type="button" data-order-cancel="${id}">Cancelar pedido</button>` : ''}
    ${order.puede_entregar ? `<button class="btn btn-outline" type="button" data-order-handoff="${id}" data-handoff="entregar">Confirmar entrega</button>` : ''}
    ${order.puede_devolver ? `<button class="btn btn-outline" type="button" data-order-handoff="${id}" data-handoff="devolver">Confirmar devolución</button>` : ''}
    ${order.estado === 'pago_pendiente' && market.modo !== 'demo' ? `<button class="btn btn-outline" type="button" data-order-refresh="${id}">Consultar pago</button>` : ''}`;
  openModal(operation(order) + ' · ' + order.vehiculo, `
    ${orderStatus(order)}
    <p class="order-summary">${esc(order.comuna)}${orderDates(order)}</p>
    <p class="quote-summary">Total del pedido <strong>${price(order.total)} CLP</strong></p>
    ${order.folio ? `<p>Folio ${esc(order.folio)}</p>` : ''}
    ${order.estado === 'pagada' && handoffStates[order.entrega] ? `<p>${esc(handoffStates[order.entrega])}</p>` : ''}
    ${order.proveedor ? `<p class="form-note">Medio de pago ${esc(providerNames[order.proveedor] || order.proveedor)}</p>` : ''}
    ${order.estado === 'rechazada' ? '<p class="form-note">La pasarela rechazó el pago. Puedes volver a buscar el vehículo para iniciar otro pedido.</p>' : ''}
    ${order.estado === 'revision' ? '<p class="form-note">El pago requiere revisión de un administrador. Espera confirmación antes de repetirlo.</p>' : ''}
    <div class="dialog-actions">${controls}${accountPage ? closeButton : orderLink()}</div>`);
}

function confirmHandoff(order, kind) {
  const returns = kind === 'devolver';
  openModal(returns ? 'Confirmar devolución' : 'Confirmar entrega', `<p>¿Confirmas que el vehículo <strong>${esc(order.vehiculo)}</strong>
    ${returns ? 'ya fue devuelto?' : 'ya fue entregado al cliente?'}</p><form id="handoffForm">${formMessage}
    <div class="dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Confirmar</button></div></form>`);
  wrapForm($('#handoffForm'), async () => {
    showOrder(await post(orderPath(order.id) + '/entrega', { accion: kind }));
    if (accountPage) await loadAccount();
  });
}

async function showOrderById(id) {
  try { showOrder(await get(orderPath(id))); }
  catch (error) { notify(error.message, 'error'); }
}

function cancelOrder(order) {
  openModal('Cancelar pedido', `<p>¿Quieres cancelar este pedido de <strong>${esc(order.vehiculo)}</strong>? El vehículo quedará disponible para otras personas.</p>
    <form id="cancelForm">${formMessage}<div class="dialog-actions">${closeButton}
    <button class="btn btn-primary" type="submit">Confirmar cancelación</button></div></form>`);
  wrapForm($('#cancelForm'), async () => {
    const result = await post(orderPath(order.id) + '/cancelar');
    showOrder(result);
    if (accountPage) await loadAccount();
  });
}

function receiptDetails(order) {
  const fields = [
    ['Folio', order.folio], ['Vehículo', order.vehiculo], ['Operación', operation(order)], ['Retiro', order.comuna],
    ['Cliente', order.comprador], ['Vendedor', order.vendedor], ['Fechas',
      order.tipo === 'arriendo' ? `${date(order.desde)} a ${date(order.hasta)}` : ''],
    ['Medio de pago', providerNames[order.proveedor]], ['Referencia', order.referencia],
    ['Confirmación', timestamp(order.pagado)], ['Total pagado', price(order.total) + ' CLP'],
  ];
  return (market.modo === 'demo' || market.modo === 'sandbox' ? '<p class="form-note">Comprobante de prueba.</p>' : '') +
    '<dl>' + fields.filter(([, value]) => value).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('') + '</dl>';
}

async function viewReceipt(id) {
  try {
    const order = await get(orderPath(id) + '/comprobante');
    openedReceipt = receiptDetails(order);
    openModal('Comprobante de pago', `<div class="receipt">${openedReceipt}</div>
      <div class="dialog-actions">${closeButton}<button class="btn btn-primary" type="button" id="printPayment">Imprimir o guardar PDF</button></div>`);
    $('#printPayment').addEventListener('click', () => {
      const printArea = $('#printReceipt');
      printArea.innerHTML = '<h2 id="receiptTitle">Control de Flota · Comprobante de pago</h2>' + openedReceipt;
      printArea.hidden = false;
      window.requestAnimationFrame(() => window.print());
    });
  } catch (error) { notify(error.message, 'error'); }
}

function tabDefinitions() {
  return sellerRoles.includes(profile?.rol)
    ? [['publicaciones', profile.rol === 'admin' ? 'Publicaciones' : 'Mis publicaciones'], ['pedidos', 'Pedidos'], ...(profile.rol === 'admin' ? [['empresas','Empresas']] : [])]
    : [['pedidos', 'Mis pedidos']];
}

function tabTitle() { return tabDefinitions().find(([id]) => id === accountTab)?.[1] || 'Pedidos'; }
function renderAccountButtons() {
  $('#accountActions').innerHTML = (profile.rol === 'admin' ?
    '<a class="btn btn-outline" href="/mi-cuenta?tab=empresas">Gestionar empresas</a><a class="btn btn-outline" href="/app#/usuarios">Gestionar usuarios</a><a class="btn btn-outline" href="/app">Gestión de flota</a>' :
    '<a class="btn btn-outline" href="/?seccion=flota#catalogo">Ver catálogo</a>') +
    '<button class="btn btn-amber" id="logOut" type="button">Cerrar sesión</button>';
  $('#logOut').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST', body: {} }); location.assign('/'); }
    catch (error) { notify(error.message, 'error'); }
  });
}

function accountHeading(title, action = '') {
  return `<div class="account-subtitle"><h2>${esc(title)}</h2>${action}</div>`;
}

function renderOrders(orders) {
  const body = orders.length ? '<div class="account-stack">' + orders.map(order => `
    <article class="order-card">
      <div><h3>${esc(order.vehiculo)}</h3>
        <p>${esc(operation(order))} · ${esc(order.comuna)}${orderDates(order)}</p>
        ${profile.rol === 'admin' ? `<p>Cliente ${esc(order.comprador)} · Vendedor ${esc(order.vendedor)}</p>` :
          profile.rol === 'editor' ? `<p>Cliente ${esc(order.comprador)}</p>` : ''}
        <div class="order-totals">${orderStatus(order)} <strong>${price(order.total)} CLP</strong>
          ${order.estado === 'pagada' && handoffStates[order.entrega] ? ` · ${esc(handoffStates[order.entrega])}` : ''}</div></div>
      <div class="order-actions">
        <button class="btn btn-outline btn-small" type="button" data-order="${esc(order.id)}">Ver pedido</button>
        ${order.puede_pagar ? `<button class="btn btn-primary btn-small" type="button" data-order-pay="${esc(order.id)}">Pagar ahora</button>` : ''}
        ${order.estado === 'pagada' ? `<button class="btn btn-outline btn-small" type="button" data-receipt="${esc(order.id)}">Comprobante</button>` : ''}
      </div>
    </article>`).join('') + '</div>' : empty('Todavía no hay pedidos',
    profile.rol === 'lector' ? 'Tus compras y arriendos aparecerán aquí.' : 'Los pedidos de los clientes aparecerán aquí.',
    profile.rol === 'lector' ? '<a class="btn btn-outline" href="/?seccion=flota#catalogo">Explorar el catálogo</a>' : '');
  $('#accountContent').innerHTML = accountHeading(tabTitle()) + body;
}

function renderListings(listings) {
  const body = listings.length ? '<div class="account-stack">' + listings.map(item => `
    <article class="order-card">
      <div><h3>${esc(vehicleName(item))}</h3>
        <p>${esc(item.categoria)} · ${esc(item.comuna)}${profile.rol === 'admin' && item.vendedor ? ' · ' + esc(item.vendedor) : ''}</p>
        <p>${item.renta ? price(item.tarifa) + ' / día' : ''}
          ${item.renta && item.venta ? ' · ' : ''}${item.venta ? price(item.precio) + ' venta' : ''}</p>
        <span class="status" data-state="${item.publicado && !item.retirado ? 'publicado' : 'privado'}">
          ${item.retirado ? 'Retirado' : item.publicado ? 'Publicado' : 'Borrador'}</span></div>
      <div class="order-actions">
        ${!item.retirado ? `<button class="btn btn-outline btn-small" type="button" data-listing-edit="${esc(item.id)}">Editar</button>` : ''}
        ${item.publicado && !item.retirado ? `<button class="btn btn-outline btn-small" type="button" data-vehicle="${esc(item.id)}">Ver en catálogo</button>` : ''}
      </div>
    </article>`).join('') + '</div>' : empty('Todavía no hay publicaciones', 'Agrega un vehículo para publicarlo en arriendo, venta o ambas modalidades.');
  $('#accountContent').innerHTML = accountHeading(tabTitle(),
    '<button class="btn btn-primary" type="button" data-new-listing>Publicar vehículo</button>') + body;
}

let lastCompanies = [];
function renderCompanies(items) {
  const rows = items.length ? '<div class="account-stack">' + items.map(e => `<article class="order-card"><div><h3>${esc(e.razon_social)}</h3><p>RUT ${esc(e.rut)} · Vendedor: ${esc(e.vendedor)}</p><p>${esc(e.email || 'Correo no informado')} · ${esc(e.telefono || 'Teléfono no informado')}</p><span class="status">${e.activo ? 'Activa' : 'Inactiva'}</span></div><div class="order-actions"><button class="btn btn-outline btn-small" type="button" data-company-edit="${esc(e.id)}">Editar empresa</button></div></article>`).join('') + '</div>' : empty('Aún no hay empresas', 'Agrega una empresa y asigna un vendedor responsable.');
  $('#accountContent').innerHTML = accountHeading('Empresas', '<button class="btn btn-primary" type="button" data-company-new>Agregar empresa</button>') + rows;
}
async function editCompany(item = {}) {
  const sellers = await get('/vendedores');
  if (!sellers.length) throw new Error('No hay vendedores activos. Aprueba o crea un vendedor antes de agregar una empresa.');
  openModal(item.id ? 'Editar empresa' : 'Agregar empresa', `<form class="editor-grid" id="companyForm">
    ${input('Razón social', 'razon_social', item.razon_social, 'minlength="3" maxlength="140" required')}
    ${input('RUT de empresa', 'rut', item.rut, 'maxlength="12" placeholder="77.269.259-5" required')}
    ${select('Vendedor responsable', 'vendedor_id', [['','Seleccione un vendedor'], ...sellers.map(x=>[x.id,x.nombre])], item.vendedor_id || '')}
    ${input('Correo de contacto (opcional)', 'email', item.email, 'type="email" maxlength="254"')}
    ${input('Teléfono (opcional)', 'telefono', item.telefono, 'type="tel" maxlength="20"')}
    ${input('Dirección (opcional)', 'direccion', item.direccion, 'maxlength="200"')}
    <fieldset class="checkboxes wide"><legend>Estado</legend>${checkbox('Empresa activa', 'activo', item.activo ?? true)}</fieldset>
    ${formMessage}<div class="wide dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Guardar empresa</button></div></form>`);
  const form = $('#companyForm');
  form.elements.vendedor_id.required = true;
  wrapForm(form, async entries => {
    const body=Object.fromEntries(entries);body.activo=entries.has('activo');
    await api(marketPath+'/empresas'+(item.id?'/'+encodeURIComponent(item.id):''),{method:item.id?'PUT':'POST',body});
    dialog.close();await loadAccount();notify(item.id?'Empresa actualizada.':'Empresa creada y asignada al vendedor.');
  });
}

let lastListings = [];
let accountRequest = 0;
async function loadAccount() {
  const current = ++accountRequest;
  if (!profile) return;
  const content = $('#accountContent');
  content.setAttribute('aria-busy', 'true');
  const tab = accountTab;
  for (const link of document.querySelectorAll('#accountTabs button')) {
    if (link.dataset.accountTab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const ordersRequest = get('/pedidos');
    const listingsRequest = sellerRoles.includes(profile.rol) ? get('/mis-publicaciones') : Promise.resolve([]);
    const companiesRequest = profile.rol === 'admin' && tab === 'empresas' ? get('/empresas') : Promise.resolve([]);
    const [orders, listings, companies] = await Promise.all([ordersRequest, listingsRequest, companiesRequest]);
    if (current !== accountRequest) return;
    lastListings = listings;
    lastCompanies = companies;
    const counters = [
      [orders.length, 'Pedidos'],
      [orders.filter(order => order.estado === 'pagada').length, 'Pagados'],
      sellerRoles.includes(profile.rol) ? [listings.filter(item => item.publicado && !item.retirado).length, 'Publicados'] :
        [orders.filter(order => ['reservada', 'pago_pendiente'].includes(order.estado)).length, 'Pendientes'],
    ];
    $('#accountMetrics').innerHTML = counters.map(([number, label]) => `<div><strong>${number}</strong><span>${label}</span></div>`).join('');
    $('#accountMetrics').hidden = false;
    if (tab === 'empresas') renderCompanies(companies);
    else if (tab === 'publicaciones') renderListings(listings);
    else renderOrders(orders);
  } catch (error) {
    if (current === accountRequest) accountMessage(error.message);
  } finally {
    if (current === accountRequest) content.setAttribute('aria-busy', 'false');
  }
}

function photoPreview(file) {
  if (!file.type.startsWith('image/') || file.size > 12 * 1024 * 1024) {
    throw new Error('Usa una imagen de hasta 12 MB.');
  }
  return createImageBitmap(file).then(bitmap => {
    try {
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob && blob.size <= 1_000_000) resolve(blob);
        else reject(new Error('No se pudo preparar la foto. Elige una imagen más pequeña.'));
      }, 'image/jpeg', .82));
    } finally { bitmap.close(); }
  });
}

function input(label, name, value, attrs = '') {
  return `<label>${esc(label)}<input name="${esc(name)}" value="${esc(value)}" ${attrs}></label>`;
}

function select(label, name, values, selected) {
  const hasChoice = values.some(item => String(Array.isArray(item) ? item[0] : item) === String(selected ?? ''));
  const choices = hasChoice || values.some(item => Array.isArray(item) && item[0] === '') ? values : [['', 'Seleccione una opción'], ...values];
  return `<label>${esc(label)}<select name="${esc(name)}" required>${valueOptions(choices, hasChoice ? selected : '')}</select></label>`;
}

function checkbox(label, name, on) {
  return `<label><input name="${esc(name)}" type="checkbox"${on ? ' checked' : ''}> ${esc(label)}</label>`;
}

async function editListing(item = {}) {
  let sellers = [];
  if (!item.id && profile.rol === 'admin') {
    try { sellers = await get('/vendedores'); }
    catch (error) { notify(error.message, 'error'); return; }
  }
  const empresas = (await get('/empresas')).filter(e => e.activo || e.id === item.empresa_id);
  openModal(item.id ? 'Editar publicación' : 'Publicar vehículo', `
    <form class="editor-grid" id="listingForm">
      ${select('Empresa propietaria', 'empresa_id', [['','Seleccione una empresa'], ...empresas.map(e => [e.id,e.razon_social])], item.empresa_id || '')}
      <p class="form-note">Selecciona una empresa asignada al vendedor. Solo el administrador puede agregar o asignar empresas.</p>
      ${input('Marca', 'marca', item.marca, 'maxlength="40" required')}
      ${input('Modelo', 'modelo', item.modelo, 'maxlength="60" required')}
      ${input('Año', 'anio', item.anio ?? new Date().getFullYear(), 'type="number" min="1900" max="' + (new Date().getFullYear() + 2) + '" required')}
      ${select('Categoría', 'categoria', market.categorias, item.categoria)}
      ${input('Ciudad o comuna', 'comuna', item.comuna, 'minlength="2" maxlength="65" required list="marketCities"')}
      ${input('Patente privada (opcional)', 'patente', item.patente, 'maxlength="10" autocapitalize="characters"')}
      ${select('Transmisión', 'transmision', transmissions, item.transmision)}
      ${select('Combustible', 'combustible', fuels, item.combustible)}
      ${input('Asientos (0 si falta confirmar)', 'asientos', item.asientos ?? 5, 'type="number" min="0" max="90" required')}
      ${select('Foto referencial', 'foto_ejemplo', imageKinds, item.foto_ejemplo)}
      ${sellers.length ? select('Vendedor responsable', 'vendedor_id', [[profile.id, 'Mi cuenta'], ...sellers.filter(seller => seller.id !== profile.id).map(seller => [seller.id, seller.nombre])], profile.id) : ''}
      <label class="wide">Foto del vehículo (opcional)<input name="archivo_foto" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <label class="wide">Descripción y condiciones<textarea name="descripcion" maxlength="1600" rows="4" placeholder="Ubicación de entrega, equipamiento y condiciones.">${esc(item.descripcion)}</textarea></label>
      <fieldset class="checkboxes wide"><legend>Modalidad de oferta</legend>
        ${checkbox('Arriendo', 'renta', item.renta ?? true)} ${checkbox('Venta', 'venta', item.venta)} ${checkbox('Visible en el catálogo', 'publicado', item.publicado ?? true)}</fieldset>
      <label data-rental-price>Tarifa por día (CLP)<input name="tarifa" value="${esc(item.tarifa || '')}" type="number" min="500" max="3000000" step="1"></label>
      <label>Tarifa referencial por día (USD, opcional)<input name="tarifa_usd" value="${esc(item.tarifa_usd || '')}" type="number" min="0" max="100000" step="1"></label>
      <fieldset class="checkboxes wide"><legend>Confirmación del valor de arriendo</legend>${checkbox('Tarifa referencial. Solicitar cotización antes de reservar', 'referencia_tarifa', item.referencia_tarifa)}</fieldset>
      <label data-sale-price>Precio de venta (CLP)<input name="precio" value="${esc(item.precio || '')}" type="number" min="1000" max="500000000" step="1"></label>
      ${input('Garantía informativa (CLP)', 'garantia', item.garantia ?? 0, 'type="number" min="0" max="5000000" step="1"')}
      ${input('Km incluidos por día', 'kilometros', item.kilometros ?? 0, 'type="number" min="0" max="3000" step="1"')}
      ${formMessage}
      <div class="wide dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Guardar publicación</button></div>
    </form>`);
  const form = $('#listingForm');
  function prices() {
    for (const [modeField, selector] of [['renta', '[data-rental-price]'], ['venta', '[data-sale-price]']]) {
      const on = form.elements[modeField].checked;
      const field = form.querySelector(selector);
      field.hidden = !on;
      field.querySelector('input').required = on;
      field.querySelector('input').disabled = !on;
    }
  }
  prices();
  const sellerSelect=form.elements.vendedor_id;
  function companyOptions() {
    const seller=Number(sellerSelect?.value || item.vendedor_id || profile.id);
    const field=form.elements.empresa_id; const current=field.value || String(item.empresa_id || '');
    field.innerHTML=valueOptions([['','Seleccione una empresa'], ...empresas.filter(e=>e.vendedor_id===seller && e.activo).map(e=>[e.id,e.razon_social])], current);
  }
  companyOptions();
  sellerSelect?.addEventListener('change',companyOptions);
  form.addEventListener('change', prices);
  wrapForm(form, async entries => {
    const data = Object.fromEntries(entries);
    const file = data.archivo_foto;
    const photo = file?.size ? await photoPreview(file) : null;
    delete data.archivo_foto;
    for (const flag of ['renta', 'venta', 'publicado', 'referencia_tarifa']) data[flag] = entries.has(flag);
    if (!data.venta && !data.renta) throw new Error('Selecciona Arriendo, Venta o ambas modalidades.');
    for (const field of ['tarifa', 'tarifa_usd', 'precio', 'garantia', 'kilometros', 'asientos', 'anio']) data[field] = Number(data[field] || 0);
    if (data.vendedor_id) data.vendedor_id = Number(data.vendedor_id);
    if (data.renta && data.tarifa <= 0 || data.venta && data.precio <= 0) throw new Error('Ingresa un precio mayor a cero para cada modalidad seleccionada.');
    const endpoint = '/vehiculos' + (item.id ? '/' + encodeURIComponent(item.id) : '');
    const listing = await api(marketPath + endpoint, { method: item.id ? 'PUT' : 'POST', body: data });
    let photoError = '';
    if (photo) {
      try { await api(marketPath + '/vehiculos/' + encodeURIComponent(listing.id || item.id) + '/foto', { method: 'PUT', body: photo }); }
      catch (error) { photoError = 'Guardamos la publicación. La foto no se pudo guardar: ' + error.message; }
    }
    dialog.close();
    await loadAccount();
    if (photoError) accountMessage(photoError);
    else notify(item.id ? 'Publicación actualizada.' : 'Publicación guardada.');
  });
}

async function setupAccount() {
  if (!profile) {
    location.replace('/acceso');
    return;
  }
  $('#marketHome').hidden = true;
  $('#marketAccount').hidden = false;
  const role = roleNames[profile.rol] || 'Cuenta';
  $('#accountRole').textContent = role.toLocaleUpperCase('es-CL');
  $('#accountTitle').textContent = profile.rol === 'admin' ? 'Administración' : profile.rol === 'editor' ? 'Panel del vendedor' : 'Mi cuenta';
  $('#accountIntro').textContent = profile.rol === 'admin' ? 'Revisa las publicaciones y pedidos de la plataforma.' :
    profile.rol === 'editor' ? 'Publica vehículos y revisa los pedidos de tus clientes.' : 'Revisa tus compras, arriendos y comprobantes.';
  renderAccountButtons();
  const requestedOrder = address.searchParams.get('pedido');
  const requestedTab = address.searchParams.get('tab');
  const allowedTab = tabDefinitions().some(([key]) => key === requestedTab);
  accountTab = requestedOrder ? 'pedidos' : allowedTab ? requestedTab : tabDefinitions()[0][0];
  $('#accountTabs').innerHTML = tabDefinitions().map(([key, label]) =>
    `<button class="tab-button" type="button" data-account-tab="${esc(key)}">${esc(label)}</button>`).join('');
  await loadAccount();
  if (!requestedOrder) return;
  const paymentId = address.searchParams.get('payment_id');
  if (paymentId && paymentId !== 'null') {
    try {
      const verified = await post(orderPath(requestedOrder) + '/actualizar', { payment_id: paymentId });
      await loadAccount();
      showOrder(verified);
    } catch (error) {
      accountMessage(error.message);
      await showOrderById(requestedOrder);
    } finally {
      history.replaceState(null, '', '/mi-cuenta?pedido=' + encodeURIComponent(requestedOrder));
    }
  } else await showOrderById(requestedOrder);
}

$('#dialogClose').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
window.addEventListener('afterprint', () => { $('#printReceipt').hidden = true; });
$('#searchForm').addEventListener('submit', event => { event.preventDefault(); loadCatalog(true); });
$('#catalogCategory').addEventListener('change', () => loadCatalog());
$('#catalogCompany').addEventListener('change', () => loadCatalog());
$('#catalogSort').addEventListener('change', renderCatalog);
$('#searchStart').addEventListener('change', () => { $('#searchEnd').min = $('#searchStart').value || market.hoy; });
$('#heroImage').addEventListener('error', event => { event.target.hidden = true; }, { once: true });
if ($('#heroImage').complete && !$('#heroImage').naturalWidth) $('#heroImage').hidden = true;

document.addEventListener('click', async event => {
  const action = event.target.closest('button, a[data-nav-mode]');
  if (!action) return;
  const values = action.dataset;
  if (values.navMode) {
    if (accountPage || !fleetPage) {
      action.href = '/?seccion=flota&tipo=' + encodeURIComponent(values.navMode) + '#catalogo';
    } else {
      event.preventDefault();
      setMode(values.navMode);
      await loadCatalog(true);
    }
    return;
  }
  try {
    if (values.mode) {
      setMode(values.mode);
      await loadCatalog();
    } else if (values.clearSearch !== undefined) {
      $('#searchForm').reset();
      $('#catalogCategory').value = '';
      $('#catalogCompany').value = '';
      setMode(mode);
      await loadCatalog();
    } else if (values.vehicle) await openVehicle(values.vehicle);
    else if (values.detailMode && activeVehicle) details(activeVehicle, values.detailMode);
    else if (values.dialogClose !== undefined) dialog.close();
    else if (values.accountTab) {
      accountMessage('');
      accountTab = values.accountTab;
      await loadAccount();
    } else if (values.order) await showOrderById(values.order);
    else if (values.orderPay) showCheckout(await get(orderPath(values.orderPay)));
    else if (values.orderCancel) cancelOrder(await get(orderPath(values.orderCancel)));
    else if (values.orderHandoff) confirmHandoff(await get(orderPath(values.orderHandoff)), values.handoff);
    else if (values.orderRefresh) {
      action.disabled = true;
      const updated = await post(orderPath(values.orderRefresh) + '/actualizar');
      showOrder(updated);
      if (accountPage) await loadAccount();
    } else if (values.receipt) await viewReceipt(values.receipt);
    else if (values.companyNew !== undefined) await editCompany();
    else if (values.companyEdit) { const item=lastCompanies.find(e=>String(e.id)===values.companyEdit); if(item) await editCompany(item); }
    else if (values.newListing !== undefined) await editListing();
    else if (values.listingEdit) {
      const item = lastListings.find(listing => String(listing.id) === values.listingEdit);
      if (item) await editListing(item);
    }
  } catch (error) { notify(error.message, 'error'); }
  finally { if (values.orderRefresh) action.disabled = false; }
});

function initLandingMotion() {
  if (accountPage || fleetPage || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.body.classList.add('landing-motion');
  if (!('IntersectionObserver' in window)) return;
  const elements = document.querySelectorAll('#nosotros > div, .values-heading, .values-grid article, .service-intro, .service-options article, .purpose-grid > div, .process-grid article, .faq-section > div, .closing-content');
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.remove('reveal-pending');
        entry.target.classList.add('reveal-visible');
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0, rootMargin: '0px 0px -28px 0px' });
  for (const element of elements) {
    if (element.getBoundingClientRect().top > innerHeight) element.classList.add('reveal-pending');
    observer.observe(element);
  }
}

function initDemoAssistant() {
  const launch = $('#assistantLaunch'), box = $('#assistantPanel'), close = $('#assistantClose');
  const input = $('#assistantInput'), conversation = $('#assistantConversation');
  const answers = {
    arriendo: 'Para cotizar, entra a Arrendar, busca un vehículo y abre su ficha. Selecciona las fechas para revisar el monto y las condiciones.',
    compra: 'En Comprar puedes explorar los vehículos publicados para venta. Abre una ficha para revisar sus características y precio.',
    cuenta: 'Desde Mi cuenta puedes iniciar sesión o solicitar una cuenta. Los registros nuevos necesitan la aprobación del administrador.',
    pago: 'En esta demostración los pagos son simulados y no se realizan cobros reales. Una operación real requerirá configurar y verificar la pasarela correspondiente.',
    otra: 'Esta es una demostración con respuestas predefinidas. Prueba consultar por arriendo, compra, cuenta o pagos, o revisa las preguntas frecuentes.'
  };
  const append = (text, kind) => {
    const message = document.createElement('p');
    message.className = 'assistant-message ' + kind;
    message.textContent = text;
    conversation.append(message);
    conversation.scrollTop = conversation.scrollHeight;
  };
  const respond = (question, topic) => {
    append(question, 'assistant-user');
    const normalized = searchKey(question);
    const key = topic || (/arrien|rent|cotiz|reserva/.test(normalized) ? 'arriendo' : /compr|venta|vender/.test(normalized) ? 'compra' : /cuenta|registro|registr|clave|sesion/.test(normalized) ? 'cuenta' : /pag|precio|cobr|tarifa/.test(normalized) ? 'pago' : 'otra');
    append(answers[key] || answers.otra, 'assistant-reply');
  };
  function setOpen(open) {
    box.hidden = !open;
    launch.setAttribute('aria-expanded', String(open));
    if (open) input.focus(); else launch.focus();
  }
  launch.addEventListener('click', () => setOpen(box.hidden));
  close.addEventListener('click', () => setOpen(false));
  box.addEventListener('keydown', event => { if (event.key === 'Escape') setOpen(false); });
  box.addEventListener('click', event => {
    const button = event.target.closest('[data-assistant-topic]');
    if (button) respond(button.textContent, button.dataset.assistantTopic);
  });
  $('#assistantForm').addEventListener('submit', event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question) { input.focus(); return; }
    respond(question); input.value = ''; input.focus();
  });
}

async function init() {
  $('#copyrightYear').textContent = new Date().getFullYear();
  initDemoAssistant();
  setMode(mode);
  if (!accountPage) {
    for (const selector of ['.market-hero', '#nosotros', '.company-values', '.service-overview', '.purpose-band', '#como-funciona', '#preguntas', '.closing-section']) {
      document.querySelector(selector).hidden = fleetPage;
    }
    for (const selector of ['#cotizar', '#catalogo']) document.querySelector(selector).hidden = !fleetPage;
    $('#fleetIntro').hidden = !fleetPage;
    initLandingMotion();
  }
  if (accountPage) {
    $('#marketHome').hidden = true;
    $('#marketAccount').hidden = false;
  }
  api('/api/publico').then(data => {
    if (typeof data.contacto !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contacto)) return;
    const contact = $('#marketContact');
    contact.href = 'mailto:' + data.contacto;
    contact.textContent = 'Contacto';
    contact.hidden = false;
  }).catch(() => {});
  const results = await Promise.allSettled([api('/api/me'), loadCatalog()]);
  if (results[0].status === 'fulfilled') profile = results[0].value;
  else if (results[0].reason.status !== 401) {
    if (accountPage) {
      $('#marketHome').hidden = true;
      $('#marketAccount').hidden = false;
      accountMessage('No pudimos revisar tu sesión. Recarga la página para volver a intentarlo.');
      return;
    }
  }
  if (profile) $('#accountLink').href = '/mi-cuenta';
  if (accountPage) await setupAccount();
  else {
    const listing = address.searchParams.get('vehiculo');
    if (listing) await openVehicle(listing);
  }
}

init().catch(error => notify(error.message, 'error'));
