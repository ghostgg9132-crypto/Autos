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
const sellerRoles = ['admin'];
const roleNames = { admin: 'Administrador', editor: 'Cuenta', lector: 'Cliente' };
const states = { reservada: 'Reserva temporal', pago_pendiente: 'Pago pendiente', pagada: 'Pagado', vencida: 'Reserva vencida',
  cancelada: 'Cancelado', revision: 'En revisión', reembolsada: 'Reembolsado', rechazada: 'Pago rechazado' };
const handoffStates = { pendiente: 'Pendiente de entrega', entregado: 'Entregado', devuelto: 'Devuelto' };
const transmissions = ['Manual', 'Automática', 'Semiautomática', 'No aplica', 'Por confirmar'];
const fuels = ['Bencina', 'Gasolina', 'Diésel', 'Híbrido', 'Eléctrico', 'Gas', 'No aplica', 'Por confirmar'];
const imageKinds = [['compacto', 'Auto compacto'], ['suv', 'SUV'], ['camioneta', 'Camioneta'], ['van', 'Van'],
  ['electrico', 'Eléctrico'], ['moto', 'Moto']];
let profile = null;
let mode = address.searchParams.get('tipo') === 'venta' ? 'venta' : 'arriendo';
let market = { vehiculos: [], categorias: [], comunas: comunasArriendo, proveedores: [], modo: 'disabled', hoy: '' };
let accountTab = 'pedidos';
let requestNumber = 0;
let activeVehicle = null;
let vehicleRequest = 0;
let bookingAttempts = new Map();
let recovered = null;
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
  let response, data;
  try {
    response = await fetch(path, { cache:'no-store', signal:AbortSignal.timeout(20_000), ...rest,
      headers: { ...(body === undefined ? {} : { 'Content-Type':raw ? 'image/jpeg' : 'application/json' }), ...rest.headers },
      body:body === undefined || raw ? body : JSON.stringify(body) });
    data = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError && response && !response.ok) data = {};
    else if (error instanceof TypeError || ['TimeoutError','AbortError'].includes(error.name)) {
      throw Object.assign(new Error(body === undefined ? 'No logramos conectar con el portal. Revisa tu conexión e inténtalo nuevamente.' :
        'Perdimos la conexión antes de confirmar el resultado. Revisa Mis cotizaciones o Mis pedidos antes de repetir la operación.'), { codigo:'CONEXION' });
    } else throw error;
  }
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

function openModal(title, content, layout = 'compact') {
  calendarioArriendo.close();
  const heading = $('#dialogTitle');
  dialog.dataset.layout = layout;
  heading.textContent = title;
  panel.innerHTML = content;
  imgFallback(panel);
  if (!dialog.open) dialog.showModal();
  panel.scrollTop = 0;
  heading.focus({ preventScroll: true });
}

function fieldError(field, text) {
  const output = field.parentElement.querySelector('.field-error');
  if (!output) return;
  output.textContent = text || '';
  if (text) field.setAttribute('aria-invalid','true');
  else field.removeAttribute('aria-invalid');
}

function wrapForm(form, callback) {
  form.addEventListener('invalid', event => {
    event.preventDefault();
    const field = event.target;
    if (field.parentElement.querySelector('.field-error')) {
      fieldError(field,field.validationMessage);
      return;
    }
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
      const field = {PEDIDO_NOMBRE:'nombre',PEDIDO_TELEFONO:'telefono'}[error.codigo];
      if (field && form.elements[field]) {
        fieldError(form.elements[field],error.message);
        form.elements[field].focus();
      } else {
        message(feedback, error.message);
        feedback?.scrollIntoView({ block: 'nearest' });
      }
    } finally {
      submit.disabled = form.dataset.unavailable === 'true';
    }
  });
}

function setMode(next) {
  if (!['arriendo', 'venta'].includes(next)) return;
  mode = next;
  $('#searchForm').dataset.mode = mode;
  for (const control of document.querySelectorAll('button[data-mode]')) control.setAttribute('aria-pressed', control.dataset.mode === mode);
  for (const field of document.querySelectorAll('.search-date')) {
    field.hidden = mode === 'venta';
    field.querySelector('input').disabled = mode === 'venta';
  }
  $('#searchCity').disabled = mode === 'venta';
  $('#searchCity').closest('label').hidden = mode === 'venta';
  renderDateSummary();
}

function selectMode(next) {
  const changed = mode !== next;
  setMode(next);
  const url = new URL(location.href);
  url.searchParams.set('seccion','flota');
  url.searchParams.set('tipo',mode);
  for (const key of ['comuna','desde','hasta','vehiculo','retomar']) url.searchParams.delete(key);
  url.hash = 'catalogo';
  if (url.href !== location.href) history[changed ? 'pushState' : 'replaceState'](null,'',url);
  if (changed) $('#vehicleList').replaceChildren();
}

function dateSpan(start, end) {
  if (!start || !end) return 0;
  const span = (Date.parse(end + 'T00:00Z') - Date.parse(start + 'T00:00Z')) / 86400000;
  return Math.max(0, Number.isFinite(span) ? span : 0);
}

function renderDateSummary() {
  const summary = $('#searchDuration');
  const days = dateSpan($('#searchStart').value,$('#searchEnd').value);
  summary.hidden = mode !== 'arriendo' || !days;
  summary.textContent = days ? (days === 1 ? '1 día de arriendo' : days + ' días de arriendo') : '';
}

function dateLimits(form, resetEnd = false) {
  const start = form.elements.desde;
  const end = form.elements.hasta;
  if (!start || !end || !market.hoy) return;
  const next = calendarioArriendo.addDays;
  start.min = market.hoy;
  start.max = next(market.hoy,365);
  end.min = next(start.value >= market.hoy ? start.value : market.hoy,1);
  end.max = start.value >= market.hoy ? next(start.value,90) : next(market.hoy,455);
  if (resetEnd && end.value && (end.value < end.min || end.value > end.max)) {
    end.value = '';
    calendarioArriendo.refresh(end);
  }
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
  const select = $('#catalogCategory');
  const category = select.value;
  select.innerHTML = '<option value="">Todas las categorías</option>' + valueOptions(market.categorias, category);
  $('#marketCities').innerHTML = valueOptions(market.comunas);
  dateLimits($('#searchForm'));
  const order = $('#catalogSort').value;
  const items = market.vehiculos.slice();
  const displayedPrice = item => Number(mode === 'venta' ? item.precio : item.tarifa);
  const rented = item => mode === 'arriendo' && Boolean(item.arrendado);
  const quotable = item => !rented(item) && displayedPrice(item) > 0;
  if (order === 'price') items.sort((a, b) => Number(quotable(b))-Number(quotable(a)) || displayedPrice(a)-displayedPrice(b));
  if (order === 'year') items.sort((a, b) => Number(b.anio) - Number(a.anio));
  items.sort((a, b) => Number(rented(a)) - Number(rented(b)));
  $('#catalogCount').textContent = items.length === 1 ? '1 vehículo encontrado' : `${items.length} vehículos encontrados`;
  $('#catalogTitle').textContent = mode === 'venta' ? 'Vehículos en venta' : 'Vehículos en arriendo';
  const emptyCatalog = mode === 'venta'
    ? empty('Por ahora no hay vehículos en venta', 'Puedes quitar los filtros o revisar los vehículos en arriendo.',
      '<div class="section-actions"><button class="btn btn-outline" type="button" data-clear-search>Quitar filtros</button><a class="btn btn-primary" href="/?tipo=arriendo#catalogo">Ver vehículos en arriendo</a></div>')
    : empty('No encontramos vehículos', 'Prueba con otra comuna, categoría o fechas.',
      '<button class="btn btn-outline" type="button" data-clear-search>Quitar filtros</button>');
  $('#vehicleList').innerHTML = items.length ? items.map(item => `
    <article class="vehicle-card">
      <div class="card-media"><img data-fallback src="${imageSource(item.foto)}" alt="${esc(item.nombre_catalogo || vehicleName(item))}" loading="lazy">
        ${photoLabel(item)}</div>
      <div class="card-content">
        <h3>${esc(item.nombre_catalogo || vehicleName(item))}</h3><span class="card-location">${item.unidades_disponibles > 1 ? esc(item.unidades_disponibles) + ' unidades disponibles' : esc(item.anio)}</span>
        <ul class="card-specs" aria-label="Características">${specs(item)}</ul>
        <div class="card-price"><div>${!quotable(item) ? '<strong>' + (item.arrendado ? 'Arrendado' : 'Sin tarifa publicada') + '</strong>' : `<strong class="price-amount">${item.unidades_disponibles > 1 ? 'Desde ' : ''}${price(displayedPrice(item))}</strong>
          <span class="price-note">CLP ${mode === 'venta' ? '· precio oficial' : '/ día'}</span>`}</div>
          <button type="button" class="btn btn-outline btn-small" data-vehicle="${esc(item.id)}" aria-label="Ver ficha de ${esc(item.nombre_catalogo || vehicleName(item))}">Ver ficha</button></div>
      </div>
    </article>`).join('') : emptyCatalog;
  imgFallback($('#vehicleList'));
}

async function loadCatalog(scroll = false, requireSelection = false) {
  const current = ++requestNumber;
  const feedback = $('#searchMessage');
  const list = $('#vehicleList');
  message(feedback, '');
  try {
    const comm = $('#searchCity').value.trim();
    const start = $('#searchStart').value;
    const end = $('#searchEnd').value;
    if (mode === 'arriendo') dateValid(start, end, !requireSelection);
    if (mode === 'arriendo' && requireSelection && !comm) throw new Error('Selecciona la comuna de entrega para cotizar.');
    const params = new URLSearchParams({ tipo: mode });
    if (mode === 'arriendo' && comm) {
      const location = comunasArriendo.find(value => searchKey(value) === searchKey(comm));
      if (!location) throw new Error('Selecciona una comuna de la Región Metropolitana incluida en la lista.');
      params.set('comuna', location);
    }
    if ($('#catalogCategory').value) params.set('categoria', $('#catalogCategory').value);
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
    return true;
  } catch (error) {
    if (requestNumber !== current) return;
    message(feedback, error.message);
    if (!list.querySelector('.vehicle-card')) list.innerHTML = empty('El catálogo no está disponible', 'Vuelve a intentarlo en un momento.');
  } finally {
    if (requestNumber === current) list.setAttribute('aria-busy', 'false');
  }
}


function photoLabel(item) {
  return item.foto_referencial ? '<span class="photo-label">Foto referencial</span>' : '';
}

function photoCredits(item) {
  if (!item.foto_credito) return '';
  const credit = item.foto_credito.split(/(https:\/\/[^\s<>]+)/g).map((part,index) => {
    if (index % 2 === 0) return esc(part);
    const link = part.replace(/\.$/,'');
    const label = link.startsWith('https://creativecommons.org/') ? 'Licencia' : 'Fuente';
    return `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${label}</a>${part.endsWith('.') ? '.' : ''}`;
  }).join('');
  return `<details class="photo-credits"><summary>Créditos de la foto</summary><p>${credit}</p></details>`;
}

function bookingDraft() {
  const form = $('#bookingForm');
  if (!form) return {};
  return {
    ...Object.fromEntries(new FormData(form)),
    comunaDomicilio:form.dataset.homeCommune,
    calle:form.elements.calle?.value,
    numero:form.elements.numero?.value
  };
}

function bookingForm(item, kind, draft) {
  const rent = kind === 'arriendo';
  const pickup = item.entrega_arriendo.sucursal;
  const commune = market.comunas.find(value => searchKey(value) === searchKey($('#searchCity').value.trim())) || '';
  return `<section class="reserve-box"><h3>${rent ? 'Cotizar arriendo' : 'Cotizar compra'}</h3>
    <form id="bookingForm">
      ${rent ? `<div class="editor-grid"><label>Retiro<input type="date" name="desde" value="${esc(draft.desde ?? $('#searchStart').value)}" lang="es-CL" required></label>
      <label>Devolución<input type="date" name="hasta" value="${esc(draft.hasta ?? $('#searchEnd').value)}" lang="es-CL" required></label></div>` : ''}
      <div class="editor-grid">
        ${select('Tipo de entrega','tipo_entrega',rent ? Object.entries(deliveryTypes) : [['retiro_sucursal','Retiro en sucursal']],rent ? draft.tipo_entrega || address.searchParams.get('tipo_entrega') || 'retiro_sucursal' : 'retiro_sucursal')}
        ${select('Comuna de entrega','comuna',rent ? [pickup] : [['','Selecciona una comuna'],...market.comunas],rent ? pickup : draft.comuna || commune)}
      </div>
      ${rent ? `<fieldset class="delivery-address editor-grid" data-delivery-address hidden disabled><legend>Dirección de entrega</legend>
        ${input('Calle','calle',draft.calle,'autocomplete="address-line1" minlength="2" maxlength="100" required')}
        ${input('Número','numero',draft.numero,'maxlength="12" required')}
      </fieldset>` : ''}
      <p class="availability" role="status" data-availability></p>
      <div class="quote-summary" id="localQuote"></div>
      ${input('Correo electrónico','email',draft.email ?? (profile?.rol === 'lector' ? profile.email : ''), 'type="email" autocomplete="email" maxlength="254" required')}
      <div data-quote-challenge></div>
      ${formMessage}
      <div class="dialog-actions">
        <button class="btn btn-primary" type="submit">Enviar cotización a mi correo</button>
      </div>
      <div class="quote-feedback" role="status" aria-live="polite" aria-atomic="true" data-quote-status></div>
    </form></section>`;
}

function details(item, selected, draft = {}) {
  const kind = selected === 'venta' && item.venta ? 'venta' : item.renta ? 'arriendo' : 'venta';
  const rent = kind === 'arriendo';
  activeVehicle = item;
  const family = !accountPage && kind === mode && market.vehiculos.find(group => group.opciones?.some(option => option.id === item.id));
  const choices = family?.opciones || [];
  openModal(vehicleName(item), `
    ${choices.length > 1 ? `<div class="vehicle-variant"><label>Unidad<select id="vehicleVariant">
      ${valueOptions(choices.map(option => [option.id,[option.modelo,option.anio,option.arrendado ? 'Arrendado' : option.valor ? price(option.valor) + ' CLP' : 'Sin tarifa'].join(' · ')]),item.id)}
      </select></label></div>` : ''}
    <div class="detail-grid"><div><div class="detail-photo"><img data-fallback src="${imageSource(item.foto)}" alt="${esc(vehicleName(item))}">${photoLabel(item)}</div>${photoCredits(item)}</div>
      <div class="detail-copy"><p class="eyebrow">${esc(item.categoria)}</p><p class="vehicle-description">${esc(item.descripcion)}</p>
        <dl class="vehicle-specs">${[['Año',item.anio],['Transmisión',item.transmision],['Combustible',item.combustible],['Asientos',item.asientos],['Kilometraje diario',item.kilometros ? item.kilometros + ' km' : null]]
          .filter(([,value]) => value && value !== 'Por confirmar').map(([label,value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
      </div></div>
    ${item.venta && item.renta ? `<div class="section-actions"><button class="btn btn-text" type="button" data-detail-mode="${rent ? 'venta' : 'arriendo'}">
    ${rent ? 'Ver precio de compra' : 'Ver precio de arriendo'}</button></div>` : ''}
    ${bookingForm(item,kind,draft)}`, 'wide');
  const form = $('#bookingForm');
  const submit = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[data-quote-status]');
  const availability = form.querySelector('[data-availability]');
  form.addEventListener('input', () => { if (!sending) status.replaceChildren(); });
  const variant = $('#vehicleVariant');
  variant?.addEventListener('change', async () => {
    variant.disabled = true;
    if (await openVehicle(variant.value,{...bookingDraft()},kind)) $('#vehicleVariant')?.focus();
    else { variant.value = String(item.id); variant.disabled = false; }
  });
  const delivery = form.elements.tipo_entrega;
  const communeField = form.elements.comuna;
  const deliveryAddress = form.querySelector('[data-delivery-address]');
  const pickup = item.entrega_arriendo.sucursal;
  const deliveryFee = item.entrega_arriendo.domicilio_clp;
  form.dataset.homeCommune = draft.comunaDomicilio ?? market.comunas.find(value => searchKey(value) === searchKey($('#searchCity').value.trim())) ?? '';
  const atHome = () => rent && delivery.value === 'entrega_domicilio';
  const quotedPrice = rent ? item.tarifa : item.precio;
  const isArranged = rent && item.arrendado;
  let checkNumber = 0;
  let sending = false;
  function setAvailability(text, unavailable) {
    availability.textContent = text;
    form.dataset.unavailable = String(unavailable);
    submit.disabled = unavailable || sending;
  }
  function updateDelivery() {
    if (!rent) return;
    const home = atHome();
    deliveryAddress.hidden = deliveryAddress.disabled = !home;
    communeField.innerHTML = home ? valueOptions([['','Selecciona una comuna'],...market.comunas],form.dataset.homeCommune) : valueOptions([pickup],pickup);
  }
  updateDelivery();
  delivery.addEventListener('change', () => { updateDelivery(); quote(); });
  communeField.addEventListener('change', () => { if (atHome()) form.dataset.homeCommune = communeField.value; });
  calendarioArriendo.enhance(form);
  dateLimits(form);
  form.elements.desde?.addEventListener('change', () => { dateLimits(form,true); quote(); });
  async function checkAvailability() {
    const check = ++checkNumber;
    if (isArranged) return setAvailability('Esta unidad está arrendada. Puedes elegir otra unidad o conservar tus datos en esta ficha.',true);
    if (!quotedPrice) return setAvailability('Esta unidad no tiene tarifa publicada para esta operación.',true);
    if (!rent) return setAvailability('',false);
    const { desde,hasta } = form.elements;
    if (!desde.value || !hasta.value) return setAvailability('',false);
    try { dateValid(desde.value,hasta.value); }
    catch (error) { return setAvailability(error.message,true); }
    setAvailability('Consultando disponibilidad…',true);
    try {
      const query = new URLSearchParams({tipo:kind,desde:desde.value,hasta:hasta.value});
      const result = await get('/vehiculos/' + item.id + '/disponibilidad?' + query);
      if (check === checkNumber && form.isConnected) setAvailability(result.disponible ? '' : 'Esta unidad está reservada para esas fechas. Elige otra unidad o cambia las fechas.',!result.disponible);
    } catch (error) {
      if (check === checkNumber && form.isConnected) setAvailability(error.message,false);
    }
  }
  function quote() {
    const days = rent ? dateSpan(form.elements.desde.value,form.elements.hasta.value) : 1;
    const total = quotedPrice * days;
    $('#localQuote').innerHTML = !quotedPrice ? '' : rent
      ? `<p>Tarifa oficial ${price(quotedPrice)} CLP por día${days ? ' · ' + days + (days === 1 ? ' día' : ' días') : ''}</p>
         ${item.tarifa_usd ? `<p class="form-note">${esc(usd(item.tarifa_usd))} informativo. El cobro se realiza en CLP.</p>` : ''}
         ${days ? `<p>Arriendo ${price(total)} CLP</p>` : ''}
         <p>${atHome() ? 'Entrega a domicilio ' + price(deliveryFee) + ' CLP' : 'Retiro gratis en ' + esc(pickup)}</p>
         ${days ? `<p><strong>Total a pagar ${price(total + (atHome() ? deliveryFee : 0))} CLP</strong></p>` : ''}
         ${item.garantia ? `<p>Garantía por separado ${price(item.garantia)} CLP.</p>` : ''}`
      : `<strong>Precio oficial ${price(total)} CLP</strong>`;
  }
  const datesChanged = () => { quote(); void checkAvailability(); };
  form.elements.desde?.addEventListener('input',datesChanged);
  form.elements.hasta?.addEventListener('input',datesChanged);
  form.elements.desde?.addEventListener('change', () => void checkAvailability());
  form.elements.hasta?.addEventListener('change',datesChanged);
  quote();
  void checkAvailability();
  wrapForm(form, async data => {
    const fields = {...Object.fromEntries(data),tipo:kind,publicacion_id:item.id};
    if (rent) dateValid(fields.desde,fields.hasta);
    const signature = JSON.stringify(fields);
    if (!bookingAttempts.has(signature)) bookingAttempts.set(signature,crypto.randomUUID().replaceAll('-',''));
    sending = true;
    if (variant) variant.disabled = true;
    status.dataset.kind = 'loading';
    status.innerHTML = '<span class="quote-spinner" aria-hidden="true"></span><span>Estamos enviando tu cotización…</span>';
    status.scrollIntoView({block:'nearest'});
    try {
      const turnstileToken = await verificacionHumana.token('cotizacion_invitado',form,form.querySelector('[data-quote-challenge]'));
      if (!form.isConnected || !dialog.open) return;
      const result = await post('/cotizar-invitado',{...fields,intento:bookingAttempts.get(signature),turnstileToken});
      if (!/^SA-[a-f0-9]{24}$/.test(result.id || '')) throw new Error('No pudimos confirmar el resultado. Puedes reintentar desde esta ficha.');
      status.dataset.kind = result.correo_enviado ? 'success' : 'pending';
      status.innerHTML = result.correo_enviado
        ? `<strong>Cotización enviada</strong><span>Folio ${esc(result.id)} · ${esc(fields.email.trim())}. Revisa también Spam.</span>`
        : `<strong>Cotización registrada. El correo está pendiente de envío</strong><span>Folio ${esc(result.id)}</span>`;
    } catch (error) {
      if (error.codigo === 'COTIZACION_VENCIDA') bookingAttempts.delete(signature);
      status.dataset.kind = 'error';
      status.textContent = error.codigo === 'CONEXION' ? 'No pudimos confirmar el envío. Tus datos siguen aquí. Puedes reintentar desde esta ficha.' : error.message;
    } finally {
      sending = false;
      if (variant) variant.disabled = false;
    }
  });
}

async function showGuestQuote(token) {
  const result = await post('/oferta-invitado',{token});
  market.proveedores = result.proveedores;
  market.modo = result.modo;
  const offer = result.oferta;
  openModal('Confirma tu cotización', `<h3>${esc(result.vehiculo)}</h3><p>Folio ${esc(result.folio)} · ${esc(offer.comuna)} · ${esc(deliveryTypes[offer.tipo_entrega])}</p>
    ${offer.tipo==='arriendo' ? `<p>Retiro ${esc(date(offer.desde))} · Devolución ${esc(date(offer.hasta))}</p>` : ''}
    ${offer.cargo_entrega ? `<p>Dirección ${esc(offer.calle)} ${esc(offer.numero)}</p><p>Arriendo ${price(offer.total - offer.cargo_entrega)} CLP · Entrega a domicilio ${price(offer.cargo_entrega)} CLP</p>` : ''}
    <p class="quote-summary">Total a pagar <strong>${price(offer.total)} CLP</strong></p>
    ${offer.garantia ? `<p>Garantía por separado ${price(offer.garantia)} CLP.</p>` : ''}
    <p class="form-note">Cotización vigente hasta el ${timestamp(offer.vence)}. La disponibilidad se confirma al continuar.</p>
    ${result.proveedores.length ? `<form id="guestConfirmation" class="editor-grid">
      ${customerInput('Nombre completo','nombre','autocomplete="name" minlength="2" maxlength="120" required')}
      ${customerInput('Teléfono','telefono','type="tel" autocomplete="tel" minlength="8" maxlength="24" required')}
      ${formMessage}<div class="dialog-actions wide"><button class="btn btn-primary" type="submit">Continuar al pago</button></div>
    </form>` : '<p class="form-message">Los pagos en línea aún no están habilitados.</p>'}`);
  const form = $('#guestConfirmation');
  if (form) {
    for (const name of ['nombre','telefono']) form.elements[name].addEventListener('input',() => fieldError(form.elements[name],''));
    wrapForm(form,async data => {
      const { nombrePedido,telefonoPedido } = FlotaValidacion;
      const fields = Object.fromEntries(data);
      for (const [name,valid,detail] of [
        ['nombre',nombrePedido,'Ingresa tu nombre completo con letras.'],
        ['telefono',telefonoPedido,'Ingresa un teléfono de 8 a 15 dígitos o un número internacional válido.']
      ]) {
        if (valid(fields[name])) continue;
        fieldError(form.elements[name],detail);
        form.elements[name].focus();
        return;
      }
      const order = await post('/confirmar-invitado',{...fields,token});
      history.replaceState(null,'','/mi-cuenta?pedido='+encodeURIComponent(order.id));
      showCheckout(order);
    });
  }
}

async function openVehicle(id, draft, kind = mode) {
  const current = ++vehicleRequest;
  try {
    const item = await get('/vehiculos/' + encodeURIComponent(id));
    if (current !== vehicleRequest) return false;
    if (!draft) bookingAttempts = new Map();
    details(item,kind,draft);
    return true;
  } catch (error) {
    if (current === vehicleRequest) notify(error.message,'error');
    return false;
  }
}

const orderPath = id => '/pedidos/' + encodeURIComponent(id);
const providerNames = { mercadopago: 'Mercado Pago', flow: 'Flow' };
const deliveryTypes = { retiro_sucursal:'Retiro en sucursal', entrega_domicilio:'Entrega a domicilio' };
function operation(order) { return order.tipo === 'arriendo' ? 'Arriendo' : 'Compra'; }
function orderDates(order) {
  if (order.tipo !== 'arriendo') return '';
  return ` · ${date(order.desde)} a ${date(order.hasta)} (${esc(order.dias)} ${order.dias === 1 ? 'día' : 'días'})`;
}

function orderDelivery(order) {
  return order.cargo_entrega ? `<p class="form-note">Entrega a domicilio ${price(order.cargo_entrega)} CLP · ${esc(order.calle)} ${esc(order.numero)}, ${esc(order.comuna)}</p>` : '';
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
    <p class="quote-summary">Total del pedido <strong>${price(order.total)} CLP</strong></p>${orderDelivery(order)}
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
      <p class="form-note">Para el pago se usará el correo verificado del pedido.</p>
      ${formMessage}
      <div class="dialog-actions">${orderLink()}<button class="btn btn-primary" type="submit">Continuar al pago</button></div>
    </form>`);
  const form = $('#checkoutForm');
  wrapForm(form, async data => {
    const provider = data.get('proveedor');
    const result = await post(orderPath(order.id) + '/pago', { proveedor: provider });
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
    <p class="order-summary">${esc(order.comuna)}${orderDates(order)}${order.tipo_entrega ? ' · ' + esc(deliveryTypes[order.tipo_entrega]) : ''}</p>
    <p class="quote-summary">Total del pedido <strong>${price(order.total)} CLP</strong></p>${orderDelivery(order)}
    ${order.folio ? `<p>Folio ${esc(order.folio)}</p>` : ''}
    ${order.correo_comprador || order.telefono_comprador ? `<p>Contacto de entrega · ${esc(order.comprador)} · ${esc(order.correo_comprador)} · ${esc(order.telefono_comprador)}</p>` : ''}
    ${order.oferta_id ? `<p class="form-note">Solicitud ${esc(order.solicitud_id)} · Oferta ${esc(order.oferta_id)} · Pedido ${id}</p>` : ''}
    ${order.garantia ? `<p class="form-note">Garantía separada ${price(order.garantia)} CLP.</p>` : ''}
    ${order.revision_operativa ? '<p class="form-message">Revisión operativa. El vehículo sigue pendiente de devolución del arriendo anterior.</p>' : ''}
    ${order.estado === 'pagada' && handoffStates[order.entrega] ? `<p>${esc(handoffStates[order.entrega])}</p>` : ''}
    ${order.proveedor ? `<p class="form-note">Medio de pago ${esc(providerNames[order.proveedor] || order.proveedor)}</p>` : ''}
    ${order.estado === 'rechazada' ? '<p class="form-note">La pasarela rechazó el pago. Mientras el pedido esté vigente, puedes volver al mismo medio de pago. Si ves un cargo, consulta con soporte antes de reintentar.</p>' : ''}
    ${order.estado === 'revision' ? '<p class="form-note">Soporte revisará el pago. El vehículo aún no quedó reservado. No vuelvas a pagar mientras se revisa el caso.</p>' : ''}
    ${order.estado === 'vencida' && order.proveedor ? '<p class="form-note">Venció el plazo de pago. Si ves un cargo, contacta a soporte con el folio del pedido.</p>' : ''}
    <div class="dialog-actions">${controls}${order.estado === 'pagada' && !recovered && profile?.rol !== 'admin' ? `<a class="btn btn-outline" href="/?recuperar=${id}">Recuperar comprobante por correo</a>` : ''}${accountPage || recovered ? closeButton : orderLink()}</div>`);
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
    ['Comprobante', order.folio], ['Pedido', order.id], ['Solicitud', order.solicitud_id], ['Oferta', order.oferta_id],
    ['Vehículo', order.vehiculo], ['Operación', operation(order)], ['Comuna', order.comuna], ['Entrega', deliveryTypes[order.tipo_entrega]],
    ['Dirección de entrega', order.cargo_entrega ? order.calle + ' ' + order.numero : ''],
    ['Cargo por entrega', order.cargo_entrega ? price(order.cargo_entrega) + ' CLP' : ''],
    ['Cliente', order.comprador], ['Atención', 'Rental MVV'], ['Fechas',
      order.tipo === 'arriendo' ? `${date(order.desde)} a ${date(order.hasta)}` : ''],
    ['Medio de pago', providerNames[order.proveedor]], ['Referencia', order.referencia],
    ['Confirmación', timestamp(order.pagado)], ['Total pagado', price(order.total) + ' CLP'],
    ['Garantía separada', order.garantia ? price(order.garantia) + ' CLP' : ''],
  ];
  return (market.modo === 'demo' || market.modo === 'sandbox' ? '<p class="form-note">Comprobante de prueba.</p>' : '') +
    '<dl>' + fields.filter(([, value]) => value).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('') + '</dl>';
}

async function viewReceipt(id) {
  try {
    const order = recovered?.id === id ? recovered : await get(orderPath(id) + '/comprobante');
    openedReceipt = receiptDetails(order);
    openModal('Comprobante de pago', `<div class="receipt">${openedReceipt}</div>
      <div class="dialog-actions">${recovered?.id === id ? '<button class="btn btn-outline" type="button" id="backToRecovered">Volver al pedido</button>' : closeButton}<button class="btn btn-primary" type="button" id="printPayment">Imprimir o guardar PDF</button></div>`);
    $('#backToRecovered')?.addEventListener('click', () => showOrder(recovered));
    $('#printPayment').addEventListener('click', () => {
      const printArea = $('#printReceipt');
      printArea.innerHTML = '<h2 id="receiptTitle">Rental MVV · Comprobante de pago</h2>' + openedReceipt;
      printArea.hidden = false;
      window.requestAnimationFrame(() => window.print());
    });
  } catch (error) { notify(error.message, 'error'); }
}

function receiptRecovery(pedido = '') {
  openModal('Recuperar comprobante', `<p>Ingresa el correo que usaste para cotizar. Sin número de pedido, enviaremos el enlace para el último pago confirmado asociado a ese correo.</p>
    <form id="receiptRecovery" class="editor-grid">
      ${input('Correo electrónico','email','','type="email" autocomplete="email" maxlength="254" required')}
      ${input('Número de pedido (opcional)','pedido',pedido,'placeholder="CF-…" maxlength="27"')}
      <div data-recovery-challenge class="wide"></div>
      ${formMessage}
      <div class="dialog-actions wide">${closeButton}<button type="submit" class="btn btn-primary">Enviar enlace</button></div>
      <p class="quote-feedback wide" role="status" aria-live="polite" data-recovery-status></p>
    </form>`);
  const form = $('#receiptRecovery');
  wrapForm(form,async data => {
    const status = form.querySelector('[data-recovery-status]');
    status.textContent = 'Estamos procesando la solicitud…';
    try {
      const turnstileToken = await verificacionHumana.token('recuperar_comprobante',form,form.querySelector('[data-recovery-challenge]'));
      if (!form.isConnected || !dialog.open) return;
      const result = await post('/recuperar-comprobante',{...Object.fromEntries(data),turnstileToken});
      status.textContent = result.mensaje;
    } catch (error) {
      status.textContent = '';
      throw error;
    }
  });
}

async function openRecovered(id) {
  recovered = await get('/comprobante-recuperado?' + new URLSearchParams({pedido:id}));
  market.modo = recovered.modo;
  showOrder(recovered);
}

function receiptLink(token) {
  openModal('Abrir comprobante', `<p>Usa el enlace para consultar tu pedido y comprobante.</p>
    <form id="redeemReceipt">${formMessage}<div class="dialog-actions">${closeButton}<button type="submit" class="btn btn-primary">Abrir comprobante</button></div></form>
    <p><a href="/?recuperar=1">Solicitar un enlace nuevo</a></p>`);
  wrapForm($('#redeemReceipt'),async () => {
    const { pedido } = await post('/abrir-comprobante',{token});
    history.replaceState(null,'','/?comprobante=' + encodeURIComponent(pedido));
    await openRecovered(pedido);
  });
}

function tabDefinitions() {
  return sellerRoles.includes(profile?.rol)
    ? [['publicaciones','Publicaciones'],['operaciones','Entregas y devoluciones'],['solicitudes','Cotizaciones'],['pedidos','Pedidos'],['empresas','Empresas'],['soporte','Soporte']]
    : [['solicitudes','Mis cotizaciones'], ['pedidos', 'Mis pedidos']];
}

function quoteState(row) {
  if (row.pedido_estado === 'pagada') return 'Pagada';
  if (['vencida','cancelada'].includes(row.pedido_estado)) return 'Requiere nueva cotización';
  if (row.pedido_id) return 'Con pedido';
  if (!row.oferta) return row.cotizacion_total ? 'Requiere una nueva oferta' : 'Pendiente de cotización';
  return row.cotizacion_vence > Date.now() ? 'Cotización disponible' : 'Cotización vencida';
}

const quotePath = id => '/solicitudes/' + encodeURIComponent(id);

function renderRequests(rows) {
  const cards = rows.map(row => `<article class="order-card"><div><h3>${esc(row.vehiculo)}</h3>
    <p>${esc(operation(row))} · ${esc(row.comuna)}${row.tipo === 'arriendo' ? ' · ' + esc(date(row.desde)) + ' a ' + esc(date(row.hasta)) : ''}</p>
    <p><span class="status">${esc(quoteState(row))}</span> ${row.cotizacion_total ? price(row.cotizacion_total) + ' CLP' : ''}</p></div>
    <div class="order-actions"><button class="btn btn-outline btn-small" type="button" data-quote="${esc(row.id)}">Ver solicitud</button></div></article>`);
  $('#accountContent').innerHTML = accountHeading(tabTitle()) +
    (cards.length ? '<div class="account-stack">' + cards.join('') + '</div>' : empty('Aún no hay solicitudes', 'Las cotizaciones de arriendo y compra aparecerán aquí.'));
}

async function showQuote(id) {
  const row = await get(quotePath(id));
  const seller = profile.rol === 'admin';
  const activeOrder = row.pedido_id && !['vencida','cancelada'].includes(row.pedido_estado);
  const offer = row.oferta;
  const live = offer && offer.vence > Date.now();
  const editable = seller && !activeOrder && offer?.cargo_entrega === undefined;
  const details = `<p>${esc(operation(row))} · ${esc(row.comuna)}</p>
    ${row.tipo === 'arriendo' ? `<p>Retiro ${esc(date(row.desde))} · Devolución ${esc(date(row.hasta))}</p>` : ''}
    <p>Solicitud ${esc(row.id)}</p><p>${esc(quoteState(row))}</p>
    <p>${esc(deliveryTypes[offer?.tipo_entrega || row.tipo_entrega])}</p>${offer ? orderDelivery(offer) : ''}
    ${offer ? `<p>Oferta ${esc(offer.id)}</p><p><strong>Total ${price(offer.total)} CLP</strong></p>
      <p>Extras ${esc(offer.extras || 'Sin extras')}${offer.extras_total ? ' · ' + price(offer.extras_total) + ' CLP incluidos' : ''}</p>
      <p>Garantía separada ${price(offer.garantia)} CLP</p><p>Vigencia hasta ${esc(timestamp(offer.vence))}.</p>` : ''}`;
  const actions = activeOrder ? `<a class="btn btn-primary" href="/mi-cuenta?pedido=${esc(row.pedido_id)}">Ver pedido</a>` :
    !seller && live && !row.pedido_id && row.puede_pagar ? '<button class="btn btn-primary" type="submit">Confirmar y elegir medio de pago</button>' : '';
  const notes = !seller && live && !row.puede_pagar ? '<p class="form-note">Los pagos en línea estarán disponibles cuando se habiliten los medios de pago.</p>' : '';
  openModal(row.vehiculo, details + `<form id="quoteForm">${editable ? `<p>${esc(row.nombre)} · ${esc(row.correo)} · ${esc(row.telefono)}</p>
    ${input('Total de la cotización (CLP)','total',row.cotizacion_total,'type="number" min="1000" max="500000000" step="1" required')}
    <div class="editor-grid">
      ${select('Tipo de entrega','tipo_entrega',Object.entries(deliveryTypes),offer?.tipo_entrega || row.tipo_entrega)}
      ${input('Garantía separada (CLP)','garantia',offer?.garantia || 0,'type="number" min="0" max="5000000" step="1" required')}
      ${input('Detalle de extras incluidos','extras',offer?.extras,'maxlength="450"')}
      ${input('Importe de extras incluido (CLP)','extras_total',offer?.extras_total || 0,'type="number" min="0" max="500000000" step="1" required')}
    </div>
    <p class="form-note">El cliente recibirá la cotización por correo, con 48 horas de vigencia.</p>` : notes}
    ${formMessage}<div class="dialog-actions">${closeButton}${actions}
    ${editable ? '<button class="btn btn-primary" type="submit">Enviar cotización</button>' : ''}</div></form>
    ${seller && row.notificaciones?.length ? '<h3>Avisos por correo</h3>' + renderNotices(row.notificaciones) : ''}`);
  const form = $('#quoteForm');
  if (!form.querySelector('[type=submit]')) return;
  wrapForm(form, async data => {
    if (!seller) { showCheckout(await post(quotePath(id) + '/confirmar',{version:row.cotizacion_version})); return; }
    const { total,garantia,extras,extras_total,tipo_entrega } = Object.fromEntries(data);
    const result = await post(quotePath(id) + '/cotizar',{total:Number(total),garantia:Number(garantia),extras,extras_total:Number(extras_total),tipo_entrega,version:row.cotizacion_version});
    dialog.close();
    await loadAccount();
    notify(result.correo_enviado ? 'Cotización enviada por correo.' : 'Cotización guardada. El aviso quedó pendiente de envío.', result.correo_enviado ? 'success' : 'error');
  });
}

function renderNotices(rows) {
  const types = { solicitud_cliente:'Aviso para el cliente',solicitud_empresa:'Aviso para la empresa',cotizacion:'Oferta para el cliente',pago_confirmado:'Confirmación de pago' };
  return rows.map(row => `<div class="order-card"><div><strong>${esc(types[row.tipo])}</strong>
    <p>${esc(row.folio)} · ${esc(row.estado)} · ${esc(row.intentos)} intentos</p>
    ${row.causa === 'ENVIO_SIN_CONFIRMACION' ? '<p>Envío sin confirmación. Consulta el registro del proveedor de correo.</p>' : ''}</div>
    ${row.puede_reintentar ? `<button class="btn btn-outline btn-small" data-retry-notice="${esc(row.folio)}" data-notice-kind="${esc(row.tipo)}" data-notice-version="${esc(row.version)}" type="button">Reenviar este aviso</button>` : ''}</div>`).join('');
}

function renderSupport(cases, notices) {
  const labels = { pago_vencido:'Pago recibido fuera de plazo', plazo_sin_confirmar:'Plazo vencido sin confirmar', pago_adicional:'Pago adicional',
    reembolso:'Reembolso', reembolso_parcial:'Reembolso parcial',
    contracargo:'Contracargo', inicio_incierto:'Inicio de pago sin confirmar', importe_o_moneda:'Importe o moneda distintos',
    unidad_no_disponible:'Unidad no disponible', pedido_no_confirmable:'Pedido no confirmable', referencia_compartida:'Referencia de pago duplicada' };
  $('#accountContent').innerHTML = accountHeading('Soporte de pagos y correos') + '<h3>Casos de pago</h3>' +
    (cases.map(row => `<article class="order-card"><div><h3>${esc(labels[row.motivo])}</h3>
      <p>${esc(row.solicitud_id)} · ${esc(row.oferta_id)} · ${esc(row.pedido_id)}</p>
      <p>${esc(providerNames[row.proveedor] || row.proveedor)} · ${esc(row.transaccion || 'Sin referencia')} · ${row.resuelto ? 'Cerrado' : 'Pendiente'}</p></div>
      ${row.resuelto ? '' : `<button class="btn btn-outline btn-small" type="button" data-support-case="${esc(row.id)}">Registrar resolución</button>`}</article>`).join('') ||
      '<p class="form-note">No hay casos de pago registrados.</p>') +
    '<h3>Avisos agotados</h3>' + (renderNotices(notices) || '<p class="form-note">No hay avisos agotados.</p>');
}

async function getSupportAlerts() {
  const [cases, notices] = await Promise.all([get('/soporte/pagos'), get('/soporte/correos')]);
  const button = $('[data-account-tab="soporte"]');
  const pending = cases.filter(row => !row.resuelto).length + notices.length;
  if (button) {
    button.textContent = pending ? `Soporte (${pending})` : 'Soporte';
    button.setAttribute('aria-label', pending ? `Soporte, ${pending} incidencias pendientes` : 'Soporte');
  }
  return [cases, notices];
}

function closeSupportCase(id) {
  openModal('Registrar resolución', `<form id="paymentCaseForm">
    ${select('Resultado','resolucion',[['sin_cobro','Se verificó que no hubo cobro'],['reembolso_gestionado','Reembolso gestionado en la pasarela'],['conciliado','Conciliado con la pasarela']],'sin_cobro')}
    <p class="form-note">Este registro es interno. Gestiona cualquier devolución en la pasarela correspondiente.</p>
    ${formMessage}<div class="dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Cerrar caso</button></div></form>`);
  wrapForm($('#paymentCaseForm'),async data => {
    await post('/soporte/pagos/' + encodeURIComponent(id),Object.fromEntries(data));
    dialog.close();
    await loadAccount();
  });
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
        ${profile.rol === 'admin' ? `<p>Cliente ${esc(order.comprador)}</p>` : ''}
        ${order.revision_operativa ? '<p class="operation-review">Revisión operativa · devolución anterior pendiente</p>' : ''}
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
  $('#accountContent').innerHTML = accountHeading(tabTitle()) + (accountTab === 'operaciones' && !orders.length
    ? empty('Sin entregas pendientes','Los pedidos con pago confirmado aparecerán aquí hasta completar su entrega o devolución.')
    : body);
}

function renderListings(listings) {
  const body = listings.length ? '<div class="account-stack">' + listings.map(item => `
    <article class="order-card">
      <div><h3>${esc(vehicleName(item))}</h3>
        <p>${esc(item.categoria)} · ${esc(item.comuna)}${item.empresa_nombre ? ' · ' + esc(item.empresa_nombre) : ''}</p>
        <p>${item.renta ? price(item.tarifa) + ' / día' : ''}
          ${item.renta && item.venta ? ' · ' : ''}${item.venta ? price(item.precio) + ' venta' : ''}</p>
        <span class="status" data-state="${item.publicado && !item.retirado ? 'publicado' : 'privado'}">
          ${item.retirado ? 'Retirado' : item.publicado ? 'Publicado' : item.revision_pendiente ? 'Pendiente de revisión' : 'Borrador'}</span></div>
      <div class="order-actions">
        ${!item.retirado ? `<button class="btn btn-outline btn-small" type="button" data-listing-edit="${esc(item.id)}">Editar</button>` : ''}
        ${item.publicado && !item.retirado ? `<button class="btn btn-outline btn-small" type="button" data-vehicle="${esc(item.id)}">Ver en catálogo</button>` : ''}
      </div>
    </article>`).join('') + '</div>' : empty('Todavía no hay publicaciones', 'Agrega un vehículo para publicarlo en arriendo, venta o ambas modalidades.');
  $('#accountContent').innerHTML = accountHeading(tabTitle(),
    '<button class="btn btn-primary" type="button" data-new-listing>Agregar vehículo</button>') + body;
}

let lastCompanies = [];
function renderCompanies(items) {
  const rows = items.length ? '<div class="account-stack">' + items.map(e => `<article class="order-card"><div><h3>${esc(e.razon_social)}</h3><p>RUT ${esc(e.rut)}</p><p>${esc(e.email || 'Correo no informado')} · ${esc(e.telefono || 'Teléfono no informado')}</p><span class="status">${e.activo ? 'Activa' : 'Inactiva'}</span></div><div class="order-actions"><button class="btn btn-outline btn-small" type="button" data-company-edit="${esc(e.id)}">Editar empresa</button></div></article>`).join('') + '</div>' : empty('Aún no hay empresas', 'Agrega una empresa para asociarla al inventario.');
  $('#accountContent').innerHTML = accountHeading('Empresas', '<button class="btn btn-primary" type="button" data-company-new>Agregar empresa</button>') + rows;
}
async function editCompany(item = {}) {
  openModal(item.id ? 'Editar empresa' : 'Agregar empresa', `<form class="editor-grid" id="companyForm">
    ${input('Razón social', 'razon_social', item.razon_social, 'minlength="3" maxlength="140" required')}
    ${input('RUT de empresa', 'rut', item.rut, 'maxlength="12" placeholder="77.269.259-5" required')}
    ${input('Correo de contacto (opcional)', 'email', item.email, 'type="email" maxlength="254"')}
    ${input('Teléfono (opcional)', 'telefono', item.telefono, 'type="tel" maxlength="20"')}
    ${input('Dirección (opcional)', 'direccion', item.direccion, 'maxlength="200"')}
    <fieldset class="checkboxes wide"><legend>Estado</legend>${checkbox('Empresa activa', 'activo', item.activo ?? true)}</fieldset>
    ${formMessage}<div class="wide dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Guardar empresa</button></div></form>`, 'wide');
  const form = $('#companyForm');
  wrapForm(form, async entries => {
    const body=Object.fromEntries(entries);body.activo=entries.has('activo');
    await api(marketPath+'/empresas'+(item.id?'/'+encodeURIComponent(item.id):''),{method:item.id?'PUT':'POST',body});
    dialog.close();await loadAccount();notify(item.id?'Empresa actualizada.':'Empresa creada.');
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
    if (tab === 'operaciones') {
      const orders = await get('/operaciones');
      if (current === accountRequest) { $('#accountMetrics').hidden = true; renderOrders(orders); }
      return;
    }
    if (tab === 'soporte') {
      const [cases,notices] = await getSupportAlerts();
      if (current === accountRequest) { $('#accountMetrics').hidden = true; renderSupport(cases,notices); }
      return;
    }
    if (profile.rol === 'admin') void getSupportAlerts().catch(() => {});
    const ordersRequest = get('/pedidos');
    const listingsRequest = sellerRoles.includes(profile.rol) ? get('/mis-publicaciones') : Promise.resolve([]);
    const companiesRequest = profile.rol === 'admin' && tab === 'empresas' ? get('/empresas') : Promise.resolve([]);
    const requests = tab === 'solicitudes' ? get('/solicitudes') : Promise.resolve([]);
    const [orders, listings, companies, rentals] = await Promise.all([ordersRequest, listingsRequest, companiesRequest, requests]);
    if (current !== accountRequest) return;
    lastListings = listings;
    lastCompanies = companies;
    if (tab === 'solicitudes') { renderRequests(rentals); return; }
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

function customerInput(label, name, attrs) {
  return `<label>${label}<input name="${name}" ${attrs} aria-describedby="${name}-error">
    <span class="field-error" id="${name}-error" aria-live="polite"></span></label>`;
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
  const empresas = (await get('/empresas')).filter(e => e.activo || e.id === item.empresa_id);
  openModal(item.id ? 'Editar publicación' : 'Publicar vehículo', `
    <form class="editor-grid" id="listingForm">
      <label>Empresa propietaria (opcional)<select name="empresa_id">${valueOptions([['','Sin empresa asociada'], ...empresas.map(e => [e.id,e.razon_social])], item.empresa_id || '')}</select></label>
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
      <label class="wide">Foto del vehículo (opcional)<input name="archivo_foto" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <div class="wide">${checkbox('La foto cargada es referencial','foto_referencial',item.foto?.startsWith('/fotos-renta/') && item.foto_referencial)}</div>
      <label class="wide">Créditos de la foto (opcional)<input name="foto_credito" maxlength="1000" value="${esc(item.foto_credito)}"></label>
      <label class="wide">Descripción del modelo<textarea name="descripcion" maxlength="1600" rows="3" placeholder="Una o dos frases sobre características verificadas.">${esc(item.descripcion)}</textarea></label>
      <fieldset class="checkboxes wide"><legend>Modalidad de oferta</legend>
        ${checkbox('Arriendo', 'renta', item.renta ?? true)} ${checkbox('Venta', 'venta', item.venta)} ${checkbox('Mostrar en el catálogo', 'publicado', item.publicado || !item.id)}</fieldset>
      <div class="wide">${checkbox('Arrendado (ocupado, sin cotizaciones)', 'arrendado', item.arrendado)}</div>
      <label data-rental-price>Tarifa oficial por día (CLP)<input name="tarifa" value="${esc(item.tarifa || '')}" type="number" min="500" max="3000000" step="1"></label>
      <label>Tarifa informativa por día (USD, opcional)<input name="tarifa_usd" value="${esc(item.tarifa_usd || '')}" type="number" min="0" max="100000" step="1"></label>
      <label data-sale-price>Precio oficial de venta (CLP)<input name="precio" value="${esc(item.precio || '')}" type="number" min="1000" max="500000000" step="1"></label>
      ${input('Garantía informativa (CLP)', 'garantia', item.garantia ?? 0, 'type="number" min="0" max="5000000" step="1"')}
      ${input('Km incluidos por día', 'kilometros', item.kilometros ?? 0, 'type="number" min="0" max="3000" step="1"')}
      ${formMessage}
      <div class="wide dialog-actions">${closeButton}<button class="btn btn-primary" type="submit">Guardar publicación</button></div>
    </form>`, 'wide');
  const form = $('#listingForm');
  function prices() {
    for (const [modeField, selector] of [['renta', '[data-rental-price]'], ['venta', '[data-sale-price]']]) {
      const on = form.elements[modeField].checked;
      const field = form.querySelector(selector);
      field.hidden = !on;
      const priceInput = field.querySelector('input');
      const pendingRate = modeField === 'renta' && form.elements.arrendado.checked;
      priceInput.required = on && !pendingRate;
      if (modeField === 'renta') priceInput.min = pendingRate ? '0' : '500';
      field.querySelector('input').disabled = !on;
    }
  }
  prices();
  form.elements.arrendado.addEventListener('change',prices);
  form.addEventListener('change', prices);
  wrapForm(form, async entries => {
    const data = Object.fromEntries(entries);
    const file = data.archivo_foto;
    const photo = file?.size ? await photoPreview(file) : null;
    delete data.archivo_foto;
    for (const flag of ['renta', 'venta', 'publicado', 'arrendado', 'foto_referencial']) data[flag] = entries.has(flag);
    if (!data.venta && !data.renta) throw new Error('Selecciona Arriendo, Venta o ambas modalidades.');
    for (const field of ['tarifa', 'tarifa_usd', 'precio', 'garantia', 'kilometros', 'asientos', 'anio']) data[field] = Number(data[field] || 0);
    if (data.renta && !data.arrendado && data.tarifa <= 0 || data.venta && data.precio <= 0) throw new Error('Ingresa un precio mayor a cero para cada modalidad seleccionada.');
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
  $('#accountTitle').textContent = profile.rol === 'admin' ? 'Administración' : 'Mi cuenta';
  $('#accountIntro').textContent = profile.rol === 'admin' ? 'Revisa las publicaciones y pedidos de la plataforma.' :
    'Revisa tus compras, arriendos y comprobantes.';
  renderAccountButtons();
  const requestedOrder = address.searchParams.get('pedido');
  const requestedQuote = address.searchParams.get('cotizacion');
  const requestedTab = address.searchParams.get('tab');
  const allowedTab = tabDefinitions().some(([key]) => key === requestedTab);
  accountTab = requestedOrder ? 'pedidos' : requestedQuote ? 'solicitudes' : allowedTab ? requestedTab : tabDefinitions()[0][0];
  $('#accountTabs').innerHTML = tabDefinitions().map(([key, label]) =>
    `<button class="tab-button" type="button" data-account-tab="${esc(key)}">${esc(label)}</button>`).join('');
  await loadAccount();
  if (profile.rol === 'admin') window.setInterval(() => {
    if (accountTab === 'operaciones' && !document.hidden && !dialog.open && !$('#accountContent').contains(document.activeElement)) void loadAccount();
  },30_000);
  if (requestedQuote) {
    try { await showQuote(requestedQuote); } catch (error) { accountMessage(error.message); }
  }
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
dialog.addEventListener('close', () => { ++vehicleRequest; calendarioArriendo.close(); });
let startedOnBackdrop = false;
dialog.addEventListener('pointerdown', event => { startedOnBackdrop = event.target === dialog; });
dialog.addEventListener('click', event => {
  if (startedOnBackdrop && event.target === dialog) dialog.close();
  startedOnBackdrop = false;
});
window.addEventListener('afterprint', () => { $('#printReceipt').hidden = true; });
$('#searchForm').addEventListener('submit', event => { event.preventDefault(); loadCatalog(true,true); });
window.addEventListener('popstate', () => {
  if (!fleetPage) return;
  const query = new URLSearchParams(location.search);
  setMode(query.get('tipo') === 'venta' ? 'venta' : 'arriendo');
  for (const [name,id] of [['desde','#searchStart'],['hasta','#searchEnd'],['comuna','#searchCity']]) {
    $(id).value = query.get(name) || '';
    if (name !== 'comuna') calendarioArriendo.refresh($(id));
  }
  $('#vehicleList').replaceChildren();
  void loadCatalog();
});
$('#catalogCategory').addEventListener('change', () => loadCatalog());
$('#catalogSort').addEventListener('change', renderCatalog);
$('#searchStart').addEventListener('change', () => { dateLimits($('#searchForm'),true); renderDateSummary(); });
$('#searchEnd').addEventListener('change',renderDateSummary);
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
      selectMode(values.navMode);
      await loadCatalog(true);
    }
    return;
  }
  try {
    if (values.mode) {
      selectMode(values.mode);
      await loadCatalog();
    } else if (values.clearSearch !== undefined) {
      $('#searchForm').reset();
      for (const control of [$('#searchStart'),$('#searchEnd')]) {
        control.value = '';
        calendarioArriendo.refresh(control);
      }
      dateLimits($('#searchForm'));
      $('#catalogCategory').value = '';
      setMode(mode);
      await loadCatalog();
    } else if (values.vehicle) await openVehicle(values.vehicle);
    else if (values.detailMode && activeVehicle) details(activeVehicle, values.detailMode, bookingDraft());
    else if (values.dialogClose !== undefined) dialog.close();
    else if (values.accountTab) {
      accountMessage('');
      accountTab = values.accountTab;
      await loadAccount();
    } else if (values.quote) await showQuote(values.quote);
    else if (values.supportCase) closeSupportCase(values.supportCase);
    else if (values.retryNotice) {
      action.disabled = true;
      try {
        const notice = await post(quotePath(values.retryNotice) + '/reenviar',{tipo:values.noticeKind,version:Number(values.noticeVersion)});
        if (dialog.open) await showQuote(values.retryNotice);
        else await loadAccount();
        notify(notice?.estado === 'enviada' ? 'Aviso reenviado.' : 'El aviso sigue pendiente.');
      } finally { action.disabled = false; }
    }
    else if (values.order) await showOrderById(values.order);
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

async function openEmailLink() {
  const receiptToken = /^#comprobante=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  if (receiptToken) {
    history.replaceState(null,'','/');
    receiptLink(receiptToken);
    return true;
  }
  const guestToken = /^#cotizacion=(SA-[a-f0-9]{24}\.[\w-]{43})$/.exec(location.hash)?.[1];
  if (guestToken) {
    try { await showGuestQuote(guestToken); }
    catch (error) { openModal('No pudimos abrir la cotización',`<p>${esc(error.message)}</p><a class="btn btn-outline" href="/?seccion=flota#catalogo">Volver al catálogo</a>`); }
    return true;
  }
  return false;
}

window.addEventListener('hashchange',() => { void openEmailLink(); });

async function init() {
  const restoring = address.searchParams.get('retomar') === '1';
  const savedSelection = restoring ? borradorCotizacion.desdeParametros(address.searchParams) : null;
  const resume = $('#resumeQuote');
  const draft = !restoring && borradorCotizacion.leer();
  if (draft) {
    const query = borradorCotizacion.parametros(draft,true);
    query.set('seccion','flota');
    query.set('retomar','1');
    resume.href = '/?' + query;
    resume.hidden = false;
  }
  $('#copyrightYear').textContent = new Date().getFullYear();
  setMode(mode);
  if (fleetPage && (!restoring || savedSelection)) {
    $('#searchStart').value = address.searchParams.get('desde') || '';
    $('#searchEnd').value = address.searchParams.get('hasta') || '';
    $('#searchCity').value = address.searchParams.get('comuna') || '';
  }
  calendarioArriendo.enhance($('#searchForm'));
  renderDateSummary();
  if (!accountPage) {
    for (const selector of ['.market-hero', '#nosotros', '.company-values', '.service-overview', '.purpose-band', '#como-funciona', '#preguntas', '.closing-section']) {
      document.querySelector(selector).hidden = fleetPage;
    }
    for (const selector of ['#cotizar', '#catalogo']) document.querySelector(selector).hidden = !fleetPage;
    $('#fleetIntro').hidden = !fleetPage;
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
  if (await openEmailLink()) return;
  const recoveryRequested = address.searchParams.get('recuperar');
  if (recoveryRequested) {
    receiptRecovery(/^CF-[a-f0-9]{24}$/.test(recoveryRequested) ? recoveryRequested : '');
    return;
  }
  const recoveredId = address.searchParams.get('comprobante');
  if (recoveredId) {
    try { await openRecovered(recoveredId); }
    catch { receiptRecovery(/^CF-[a-f0-9]{24}$/.test(recoveredId) ? recoveredId : ''); }
    return;
  }
  if (accountPage) await setupAccount();
  else {
    const listing = address.searchParams.get('vehiculo');
    if (restoring) {
      if (!savedSelection) {
        message($('#searchMessage'),'La selección anterior venció o cambió. Elige el vehículo y revisa las fechas nuevamente.');
      } else if (!results[1].value) {
        message($('#searchMessage'),'No pudimos confirmar la disponibilidad de tu selección. Recarga la página cuando vuelva la conexión.');
      } else if (!market.vehiculos.some(row => String(row.id) === listing || row.opciones?.some(unit => String(unit.id) === listing))) {
        message($('#searchMessage'),'El vehículo que seleccionaste ya no está disponible para esas fechas u operación. Revisa las alternativas del catálogo.');
      } else {
        await openVehicle(listing);
      }
    } else if (listing) await openVehicle(listing);
  }
}

init().catch(error => notify(error.message, 'error'));
