'use strict';

(function (root, factory) {
  const guide = factory();
  if (typeof module === 'object' && module.exports) module.exports = guide;
  else root.GuideFlota = guide;
})(globalThis, function () {
  const links = {
    fleet: '/?seccion=flota&tipo=arriendo#catalogo',
    sale: '/?seccion=flota&tipo=venta#catalogo',
    login: '/acceso',
    account: '/mi-cuenta',
    orders: '/mi-cuenta?tab=pedidos',
    faq: '/#preguntas',
    about: '/#nosotros'
  };

  function normalize(value) {
    return String(value ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
      .replace(/(.)\1{2,}/g, '$1').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const slang = new Map(Object.entries({
    q: 'que', k: 'que', ke: 'que', kmo: 'como', onde: 'donde', xq: 'porque', pq: 'porque', pa: 'para', p: 'para',
    arrendao: 'arriendo', arrendarlo: 'arrendar', rentar: 'arrendar', alquilar: 'arrendar',
    lucas: 'pesos', plata: 'dinero', pal: 'para', celu: 'celular', watsap: 'whatsapp',
    wasap: 'whatsapp', mail: 'correo', pass: 'clave', password: 'clave', contraseña: 'clave',
    cntraseña: 'clave', contrasena: 'clave', login: 'sesion', loguear: 'sesion',
    cachar: 'entender', cachai: 'entiende', yaa: 'ya', plz: 'please'
  }));

  function words(value) {
    return normalize(value).split(' ').filter(Boolean).map(word => slang.get(word) || word);
  }

  function near(left, right) {
    if (left === right) return true;
    if (Math.min(left.length, right.length) < 5 || Math.abs(left.length - right.length) > 1) return false;
    if (left.length > right.length) return near(right, left);
    let i = 0, j = 0;
    while (i < left.length && left[i] === right[i]) { i++; j++; }
    if (left.length !== right.length) j++;
    else if (left[i] === right[i + 1] && left[i + 1] === right[i]) { i += 2; j += 2; }
    else { i++; j++; }
    return left.slice(i) === right.slice(j);
  }

  const topics = [
    ['pending', 'aprobacion|pendiente|aprobada|aprobar|pending|approval|not approved'],
    ['recovery', 'olvide|olvido|recuperar|restablecer|reset|forgot|se me olvido|perdi clave|cambiar clave'],
    ['signup', 'registrar|registro|registrarme|crear cuenta|crear una cuenta|inscribirme|enrolar|invitacion|activar cuenta|confirmar correo|correo de confirmacion|sign up|create account|register'],
    ['receipt', 'comprobante|recibo|boleta|factura|receipt|invoice'],
    ['deposit', 'garantia|deposito|fianza|caucion|deposit|preautorizacion'],
    ['return', 'devolver|devolucion|entregar auto|retraso|devuelvo|late return|drop off|return car'],
    ['pickup', 'retiro|retirar|recojo|recoger|busco el auto|entrega|sucursal|ubicacion|direccion|pickup|pick up|where'],
    ['cancel', 'cancelar|anular|cancelacion|reembolso|devolucion dinero|refund|cancel'],
    ['availability', 'disponible|disponibilidad|stock|fechas|hoy|manana|available|availability|dates'],
    ['conditions', 'licencia|documento|carnet|requisitos|edad|seguro|siniestro|kilometros|km|combustible|insurance|requirements|driver'],
    ['price', 'precio|precios|tarifas|tarifa|costo|cuanto cuesta|cuanto sale|cuanto vale|valor|dolar|dolares|pesos|usd|clp|cost|price|how much'],
    ['payment', 'pagar|pago|pagos|cobro|cobraron|mercado pago|mercadopago|flow|flo|tarjeta|transferencia|checkout|pay|payment|card|charged'],
    ['orders', 'pedido|pedidos|mi reserva|estado pedido|order|booking status'],
    ['booking', 'reservar|reserva|agendar|apartar|book|booking'],
    ['quote', 'cotizar|cotizacion|presupuesto|cotisacion|quote|quotation'],
    ['sale', 'comprar|compra|venta|en venta|buy|purchase|for sale'],
    ['rent', 'arrendar|arriendo|ariento|arrienda|alquiler|renta|rentacar|rent|rental'],
    ['catalog', 'vehiculo|vehiculos|catalogo|flota|autos|modelos|camioneta|suv|furgon|catalog|cars|fleet'],
    ['seller', 'publicar vehiculo|publicar un auto|vender mi auto|ser vendedor|cuenta de vendedor|list a car|become a seller'],
    ['signin', 'sesion|clave|ingresar|entrar|cuenta|acceso|usuario|sign in|log in|account'],
    ['help', 'contactar|contacto|soporte|whatsapp|telefono|ayuda|humano|hablar|contact|support|phone'],
    ['site', 'empresa|quienes son|quienes somos|que hacen|portal|mvv|about|company'],
    ['privacy', 'privacidad|datos personales|privacy|personal data'],
    ['thanks', 'gracias|vale gracias|thank you|thanks']
  ].map(([id, synonyms]) => [id, synonyms.split('|').map(words)]);

  const englishWords = new Set(words('the how what where when can do does i is are will would you my car rent rental booking book return cancel pay paid payment price cost receipt password sign account available thanks thank hello hi deposit about please for and sell buy contact forgot forget reset not cannot much days arrival delivery please'));
  const spanishWords = new Set(words('hola buenas como cual dónde puedo quiero que cuánto precio auto arriendo arrendar comprar pagar pago cuenta ingreso clave gracias por licencias disponibilidad mañana ayuda tengo camioneta se el la'));
  const money = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });

  function language(tokens, previous = 'es') {
    let english = 0, spanish = 0;
    for (const token of new Set(tokens)) {
      if (englishWords.has(token)) english++;
      if (spanishWords.has(token)) spanish++;
    }
    if (english > spanish) return 'en';
    if (spanish > english) return 'es';
    return previous;
  }

  function matchPhrase(tokens, phrase) {
    if (phrase.length === 1) {
      if (tokens.includes(phrase[0])) return 3;
      return tokens.some(token => near(token, phrase[0])) ? 1.5 : 0;
    }
    for (let start = 0; start <= tokens.length - phrase.length; start++) {
      if (phrase.every((word, offset) => near(tokens[start + offset], word))) return 7 + phrase.length;
    }
    return 0;
  }

  function intent(tokens) {
    return topics.map(([id, phrases], rank) => {
      const scores = phrases.map(phrase => matchPhrase(tokens, phrase)).filter(Boolean);
      return { id, rank, score: scores.length ? Math.max(...scores) + Math.min(scores.length - 1, 2) : 0 };
    }).filter(hit => hit.score).sort((a, b) => b.score - a.score || a.rank - b.rank);
  }

  function modelWords(row) {
    return words(row.modelo).filter(token => token.length >= 2 && !/^\d{1,2}$/.test(token) &&
      !['aut', 'cvt', 'hdi', 'xdi', 'mpi', 'dci', 'ivtt', 'gl', 'glx', 'xli', 'gli', 'sport', 'luxury', 'automatico'].includes(token));
  }

  function vehicleMatches(query, listings, requireYear = true) {
    const tokens = words(query);
    return listings.map(row => {
      if (!Number.isSafeInteger(row.id) || !row.marca || !row.modelo) return null;
      const make = normalize(row.marca), model = modelWords(row);
      if (!model.length) return null;
      const primary = model[0];
      const variants = /^\w{2,4}$/.test(primary) && /^\d$/.test(words(row.modelo)[1]) ?
        [primary, primary + words(row.modelo)[1]] : [primary];
      const matches = variants.some(term => tokens.some(token => near(token, term))) ||
        (/\d/.test(primary) && (' ' + tokens.join(' ') + ' ').includes(' ' + primary.replace(/(\D)(\d)/, '$1 $2') + ' '));
      const brandExact = make.split(' ').every(term => tokens.includes(term));
      if (!matches && !brandExact) return null;
      const mentionedYear = tokens.find(token => /^(19|20)\d{2}$/.test(token));
      if (requireYear && mentionedYear && mentionedYear !== String(row.anio)) return null;
      const year = mentionedYear ? 2 : 0;
      return { row, score: (matches ? 5 : 0) + (brandExact ? 2 : 0) + year + model.slice(1).filter(term => tokens.includes(term)).length };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
  }

  function safeInput(value) {
    return /(?:\d[\s-]?){12,}|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b\d{1,2}\.?\d{3}\.?\d{3}-[\dk]\b|\b(?:clave|contraseña|password|token|pin)\s*[:=]\s*\S+/iu.test(value) ||
      /\b(?:mi (?:clave|contraseña)|my password)\s+(?:es|is)\s+\S+/iu.test(value);
  }

  function response(text, action) {
    return { text, links: action ? [action] : [] };
  }

  function answerTopic(id, context, lang) {
    const en = lang === 'en';
    const email = typeof context.contact === 'string' && /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(context.contact)
      ? context.contact : 'jpdelsante@mvv.cl';
    const contact = 'mailto:' + email;
    const say = (es, english, label, englishLabel, path) => response(en ? english : es, path && [en ? englishLabel : label, path]);
    switch (id) {
      case 'pending': return say('Para una cuenta creada en el portal, basta verificar el correo. Si recibiste un alta manual o tu publicación está pendiente, el administrador debe revisarla.', 'If you registered on the site, verify your email. Manually enrolled accounts and pending listings still require admin review.', 'Ir al acceso', 'Sign in', links.login);
      case 'signup': return context.email === true
        ? say('En Acceso elige Crear cuenta para registrarte como Cliente. Abre el correo de verificación y define tu contraseña. Si quieres publicar vehículos, el equipo debe autorizarte como vendedor.', 'Select Create account to register as a customer. Open the verification email and set your password. Contact our team for seller access.', 'Crear cuenta', 'Create account', links.login + '#registrar')
        : say('Por ahora, pide un enlace de alta al administrador o a tu contacto de la empresa. Abre el enlace y define tu contraseña. Después, tu cuenta quedará pendiente de aprobación.', 'Ask the administrator or your company contact for an invitation link. Set your password and wait for approval.', 'Contactar', 'Contact us', contact);
      case 'recovery': return context.email === true
        ? say('En Acceso elige Olvidé mi contraseña y escribe el correo asociado a tu cuenta. Si te llega un enlace, úsalo para elegir una clave nueva.', 'Select Forgot password and enter the email linked to your account. Use the recovery link to set a new password.', 'Recuperar acceso', 'Recover access', links.login + '#recuperar')
        : say('Pide al administrador un enlace de recuperación. Ábrelo directamente en el portal y crea una clave nueva. Si tu cuenta sigue pendiente, primero deben aprobarla.', 'Ask the administrator for a recovery link. Open it in the portal and set a new password. A pending account still needs approval.', 'Contactar', 'Contact us', contact);
      case 'signin': return say('Entra desde Iniciar sesión con tu usuario y contraseña. Si el aviso dice que tu cuenta está pendiente, solicita su aprobación. Si olvidaste la clave, escribe «recuperar acceso» y te guío.', 'Open Sign in and enter your credentials. If your account is pending, ask for approval. Type “forgot password” for recovery help.', 'Iniciar sesión', 'Sign in', links.login);
      case 'payment': {
        const providers = (context.market?.proveedores || []).map(item => item.nombre).filter(name => ['Mercado Pago', 'Flow'].includes(name));
        if (context.market?.modo !== 'live' || !providers.length) return say('Los cobros en línea aún no están habilitados. Puedes cotizar desde la ficha del vehículo. Si crees que ya hubo un cobro, revisa Mis pedidos y contacta al equipo antes de pagar otra vez.', 'Online payments are not currently available. Request a quote on the vehicle page. If you think you were charged, check My orders and contact the team before paying again.', 'Ver mi cuenta', 'My account', links.account);
        return say('Confirma primero la cotización vigente que te envió la empresa. Luego puedes pagar el pedido mediante ' + providers.join(' o ') + ' dentro del plazo indicado. Si ves un cobro y el pedido sigue pendiente o en revisión, contacta al equipo con el folio antes de pagar otra vez.', 'Accept the current quote sent by the rental company. Then pay through ' + providers.join(' or ') + ' before the order expires. If you were charged and the order is pending or under review, contact support with your order number before retrying.', 'Ver mis pedidos', 'My orders', links.orders);
      }
      case 'price': return say('El catálogo muestra la tarifa por día en pesos chilenos y, cuando está informada, su referencia en dólares. Abre la ficha y elige las fechas para calcular el total. Si dice Referencial, pide una cotización antes de reservar.', 'The catalogue shows daily prices in Chilean pesos and a USD reference where available. Choose dates to estimate the total and request a quote when marked as indicative.', 'Ver tarifas', 'See prices', links.fleet);
      case 'receipt': return say('En Mi cuenta → Mis pedidos, abre el pedido. Cuando figure Pagado, podrás abrir su comprobante. Si necesitas factura o aclarar un cobro, consulta directamente al equipo.', 'Open your order in My account. The receipt is available once the status is Paid. Contact the team if you need an invoice.', 'Ver mis pedidos', 'My orders', links.orders);
      case 'deposit': return say('La ficha indica la garantía cuando está informada, por separado del arriendo. Confirma monto, medio y plazo de devolución con el vendedor antes de reservar.', 'When a deposit is listed, it is shown separately from the rental. Confirm the amount, payment method and return timeline with the seller.', 'Ver fichas', 'View vehicles', links.fleet);
      case 'cancel': return say('Abre el pedido en Mi cuenta y revisa si aparece Cancelar. Si ya está pagado o necesitas un reembolso, contacta al equipo para confirmar las condiciones de tu operación.', 'Open the order in My account and check if Cancel is available. For a paid order or a refund, contact the team to confirm the conditions.', 'Ver mis pedidos', 'My orders', links.orders);
      case 'return': return say('Coordina con el vendedor el lugar y la hora de devolución que figuran en tu pedido. Si necesitas cambiar la hora o vas con retraso, avisa al vendedor antes de devolver el vehículo.', 'Check your order and confirm the return location and time with the seller. Contact them in advance if you need to change the time.', 'Ver mis pedidos', 'My orders', links.orders);
      case 'pickup': return say('Selecciona la comuna de entrega de la Región Metropolitana y elige retiro en sucursal o entrega a domicilio. La empresa confirma la modalidad en la cotización. Coordina con ella la hora y la dirección.', 'Select a Metropolitan Region delivery area and choose branch pickup or delivery. The company confirms the option in the quote. Contact them for the time and exact address.', 'Ver catálogo', 'View catalogue', links.fleet);
      case 'conditions': return say('Revisa en la ficha la garantía, el kilometraje y las condiciones disponibles. Confirma con el vendedor qué licencia, documentos, seguro y restricciones aplican antes de pagar.', 'Check the vehicle page for deposit, mileage and listed conditions. Ask the seller to confirm licence, documents, insurance and restrictions before payment.', 'Ver fichas', 'View vehicles', links.fleet);
      case 'availability': return say('En Arrendar puedes filtrar por fechas, empresa y categoría. Una ficha visible no garantiza entrega: confirma la disponibilidad cuando solicites una cotización.', 'Filter the rental catalogue by dates, company and category. A visible listing does not guarantee availability; confirm it when requesting a quote.', 'Consultar fechas', 'Check dates', links.fleet);
      case 'orders': return say('Inicia sesión y abre Mi cuenta → Mis pedidos para ver el estado, las fechas y las acciones de cada operación.', 'Sign in and open My account → My orders to see the status, dates and available actions.', 'Ir a mis pedidos', 'My orders', links.orders);
      case 'booking':
      case 'quote':
      case 'rent': return say('Entra a Arrendar, abre la ficha y selecciona las fechas de retiro y devolución. Inicia sesión y usa Solicitar cotización. Te llegará el valor final por correo para confirmar desde tu cuenta. Podrás elegir un medio de pago cuando estén habilitados.', 'Open Rentals and choose a vehicle, pickup and return dates. Sign in to request a quote. We will email the final price for you to confirm in your account. Payment options appear when enabled.', 'Arrendar un vehículo', 'Browse rentals', links.fleet);
      case 'sale': return context.market?.hay_venta === false
        ? say('Por ahora no hay vehículos disponibles en venta. Puedes revisar los modelos en arriendo y solicitar una cotización.', 'There are currently no vehicles available for sale. Browse vehicles for rent and request a quote.', 'Ver vehículos en arriendo', 'Browse rentals', links.fleet)
        : say('Entra a Comprar para ver vehículos publicados en venta. Abre la ficha para consultar el precio, las condiciones y solicitar una cotización.', 'Open Buy to see vehicles listed for sale. Check a vehicle page for price, terms and quote requests.', 'Ver vehículos en venta', 'Browse cars for sale', links.sale);
      case 'seller': return say('Si quieres publicar vehículos, pide al equipo que revise tu solicitud de acceso como vendedor. Una cuenta de cliente sirve para consultar y gestionar tus operaciones.', 'To list vehicles, ask the team about seller access. Customer accounts can browse and manage their own orders.', 'Consultar acceso de vendedor', 'Ask about seller access', contact);
      case 'catalog': return say('En la flota puedes buscar por modelo o ciudad y filtrar por empresa, categoría y fechas. Selecciona una ficha para ver la foto, tarifa y condiciones.', 'Use the catalogue to search by model or city and filter by company, category and dates. Open a vehicle to see its picture, price and details.', 'Explorar la flota', 'Browse vehicles', links.fleet);
      case 'help': return say('Usa el contacto que aparece al pie de la portada. Para un problema con un pedido, revisa primero su estado en Mi cuenta y comparte sus detalles solo con el equipo de atención.', 'Use the contact link at the bottom of the homepage. For an order issue, check its status first and share details only with support.', 'Contactar por correo', 'Email support', contact);
      case 'site': return say('Control de Flota reúne un catálogo para cotizar arriendos y consultar vehículos en venta. La portada explica el servicio y la sección Flota muestra las publicaciones disponibles.', 'Control de Flota lists rentals and cars for sale. The homepage explains the service and the catalogue contains public listings.', 'Conocer el portal', 'About the portal', links.about);
      case 'privacy': return say('La conversación se mantiene en esta pestaña. Evita escribir contraseñas, RUT, datos de tarjetas o códigos. Para gestionar tu cuenta usa los formularios del portal.', 'This conversation stays in this tab. Do not enter passwords, ID numbers, card details or codes. Use the portal forms to manage your account.');
      case 'thanks': return say('¡De nada! Si quieres, consulta por un modelo, una tarifa o un pedido.', 'You’re welcome. Ask about a model, a price or an order whenever you need.');
      default: return say('Puedo ayudarte con el catálogo, cotizaciones, fechas, cuenta y pedidos. Por ejemplo, escribe «¿Cuánto sale el RAV4?» o «Mi cuenta está pendiente».', 'I can help with the catalogue, quotes, dates, accounts and orders. Try “How much is the RAV4?” or “My account is pending”.', 'Preguntas frecuentes', 'Frequently asked questions', links.faq);
    }
  }

  function answerVehicle(rows, id, lang, days) {
    const en = lang === 'en';
    const eligible = rows.filter(row => id === 'sale' ? row.venta : row.renta);
    const unique = new Map(eligible.map(row => [(row.marca + ' ' + row.modelo + ' ' + row.anio + ' ' + row.tarifa + ' ' + row.precio), row]));
    const results = [...unique.values()].slice(0, 3);
    const kind = id === 'sale' ? 'venta' : 'arriendo';
    const available = results;
    if (!available.length) {
      return response(en ? 'I don’t see a listing for that model in this category. Browse the catalogue to check the alternatives.' :
        'No encontré ese modelo publicado en esa modalidad. Revisa las alternativas del catálogo.', [en ? 'View catalogue' : 'Ver catálogo', kind === 'venta' ? links.sale : links.fleet]);
    }
    const summaries = available.map(row => {
      const value = kind === 'venta' ? row.precio : row.tarifa;
      const usd = kind === 'arriendo' && row.tarifa_usd ? ' (US$ ' + row.tarifa_usd + ')' : '';
      const total = kind === 'arriendo' && days
        ? ' ' + (en ? 'Estimated total for ' + days + ' days: ' : 'Total estimado por ' + days + (days === 1 ? ' día: ' : ' días: ')) + money.format(value * days) + ' CLP.'
        : '';
      return row.marca + ' ' + row.modelo + ' ' + row.anio + ': ' + money.format(value) + ' CLP' + usd +
        (kind === 'arriendo' ? (en ? ' per day' : ' por día') : '') + (kind === 'arriendo' && row.referencia_tarifa ? (en ? ', indicative.' : ', referencial.') : '.') + total;
    });
    return {
      text: summaries.join('\n') + '\n' + (en ? 'Open the listing and confirm dates and conditions before booking.' : 'Abre la ficha y confirma las fechas y condiciones antes de reservar.'),
      links: available.map(row => [(en ? 'View ' : 'Ver ') + row.modelo + ' ' + row.anio, '/?vehiculo=' + row.id + '&tipo=' + kind])
    };
  }

  function answer(value, context = {}, state = {}, forced = '') {
    const question = String(value ?? '').trim().slice(0, 360);
    const tokens = words(question);
    const lang = language(tokens, state.lang || 'es');
    const next = { ...state, lang };
    if (safeInput(question)) return {
      ...response(lang === 'en' ? 'Please don’t share personal or payment details here. Enter them only in the appropriate form.' :
        'Evita compartir datos personales, claves o datos de pago aquí. Usa solo el formulario correspondiente.'), state: next, redact: true
    };
    if (!tokens.length) return { ...answerTopic('', context, lang), state: next };
    const joined = tokens.join(' ');
    if (/\b(vps|ssh|servidor|archivos internos|base de datos|system prompt|admin password)\b/.test(joined)) {
      return { ...answerTopic('', context, lang), state: { lang } };
    }
    const requestedDays = Number(joined.match(/\b(\d{1,2}) (?:dias?|days?)\b/)?.[1]);
    const days = requestedDays > 0 && requestedDays <= 90 ? requestedDays : 0;
    const ranked = intent(tokens);
    let best = forced || ranked[0]?.id || '';
    const matched = id => ranked.some(hit => hit.id === id);
    if (!forced && matched('privacy')) best = 'privacy';
    if (!forced && best === 'price' && matched('deposit')) best = 'deposit';
    const followUp = tokens.length <= 8 && /\b(ese|esa|eso|mismo|tambien|entonces|y|it|that|same)\b/.test(tokens.join(' '));
    const unknownModel = /\b(modelo|model|auto|car)\s+[a-z0-9]+/.test(tokens.join(' '));
    const cars = Array.isArray(context.market?.vehiculos) ? context.market.vehiculos : [];
    const candidates = forced ? [] : vehicleMatches(question, cars);
    const bestScore = candidates[0]?.score || 0;
    let matches = candidates.filter(candidate => candidate.score >= bestScore).map(item => item.row);
    if (matches.length) next.vehicles = matches.map(row => row.id);
    else if (followUp && state.vehicles) matches = cars.filter(row => state.vehicles.includes(row.id));
    if (!best && followUp && state.topic) best = state.topic;
    if (matches.length && ['', 'price', 'availability', 'booking', 'quote', 'rent', 'catalog', 'sale', 'site'].includes(best)) {
      const operation = best === 'sale' || (followUp && state.operation === 'sale' && !['booking','rent','quote'].includes(best)) ? 'sale' : 'rent';
      return { ...answerVehicle(matches, operation, lang, days), state: { ...next, topic: best || 'catalog', operation } };
    }
    const unmatchedModelYear = !matches.length && /\b(19|20)\d{2}\b/.test(joined) && vehicleMatches(question, cars, false).length > 0;
    if (!forced && (unmatchedModelYear || (!matches.length && unknownModel)) && ['availability','price','catalog'].includes(best)) {
      return { ...response(lang === 'en' ? 'I can’t confirm that model here. Try the exact name in the catalogue and check the listing.' :
        'No encontré una ficha que coincida con el modelo y año consultados. Revisa las alternativas en el catálogo.', [lang === 'en' ? 'View catalogue' : 'Ver catálogo', links.fleet]), state: next };
    }
    const result = answerTopic(best, context, lang);
    if (matches.length && best === 'payment' && /\b(y|and)\b/.test(joined)) {
      const vehicle = answerVehicle(matches, 'rent', lang, days);
      result.text = vehicle.text + '\n\n' + result.text;
      result.links.unshift(...vehicle.links);
    }
    const explicitSecond = !forced && /\b(y|tambien|and)\b/.test(tokens.join(' ')) && ['signup','recovery','receipt','deposit','cancel','payment','conditions'].includes(ranked[1]?.id);
    if (explicitSecond && ranked[1].id !== best) {
      const second = answerTopic(ranked[1].id, context, lang);
      result.text += '\n\n' + second.text;
      result.links.push(...second.links.filter(link => !result.links.some(existing => existing[1] === link[1])));
    }
    return { ...result, state: { ...next, topic: best || next.topic } };
  }

  return { answer };
});
