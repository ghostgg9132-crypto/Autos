'use strict';

(() => {
  const guide = globalThis.GuideFlota;
  if (!guide) return;
  const widget = document.createElement('aside');
  widget.className = 'portal-assistant';
  widget.setAttribute('aria-label', 'Asistente del portal');
  widget.innerHTML = '<section class="assistant-panel" id="assistantPanel" aria-labelledby="assistantTitle" hidden>' +
    '<header class="assistant-head"><div><h2 id="assistantTitle">Asistente de Control de Flota</h2>' +
    '<p>Catálogo, cotizaciones y acceso a tu cuenta</p></div>' +
    '<button class="assistant-close" id="assistantClose" type="button" aria-label="Cerrar asistente"><span aria-hidden="true">×</span></button></header>' +
    '<div class="assistant-body"><div class="assistant-conversation" id="assistantConversation" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversación con el asistente">' +
    '<p class="assistant-message assistant-reply">¡Hola! Pregúntame por un modelo, cómo cotizar o cómo recuperar tu acceso.</p></div>' +
    '<div class="assistant-topics" aria-label="Temas de ayuda">' +
    '<button type="button" data-assistant-topic="catalog">Ver vehículos</button>' +
    '<button type="button" data-assistant-topic="quote">Cotizar arriendo</button>' +
    '<button type="button" data-assistant-topic="signin">Mi cuenta</button>' +
    '<button type="button" data-assistant-topic="payment">Pagos</button></div></div>' +
    '<form class="assistant-form" id="assistantForm"><label for="assistantInput" class="assistant-label">Escribe tu pregunta</label>' +
    '<input id="assistantInput" type="text" maxlength="360" placeholder="Ej.: ¿Cuánto sale el RAV4?" autocomplete="off" required>' +
    '<button type="submit" aria-label="Enviar pregunta">Enviar</button></form>' +
    '<p class="assistant-note">La conversación queda en esta pestaña. Evita compartir datos personales.</p></section>' +
    '<button class="assistant-launch" id="assistantLaunch" type="button" aria-expanded="false" aria-controls="assistantPanel">' +
    '<span class="assistant-icon" aria-hidden="true">?</span><span>Asistente de ayuda</span></button>';
  document.body.append(widget);

  const box = widget.querySelector('#assistantPanel');
  const launch = widget.querySelector('#assistantLaunch');
  const close = widget.querySelector('#assistantClose');
  const conversation = widget.querySelector('#assistantConversation');
  const scroller = document.body.classList.contains('market-page') ? conversation.parentElement : conversation;
  const form = widget.querySelector('#assistantForm');
  const input = widget.querySelector('#assistantInput');
  let context = {};
  let state = {};
  let refreshed = 0;
  let pending;
  let busy = false;

  async function section(route) {
    const options = { cache: 'no-store', credentials: 'omit' };
    if (typeof AbortSignal.timeout === 'function') options.signal = AbortSignal.timeout(4500);
    const result = await fetch(route, options);
    if (!result.ok) throw Error('Información pública temporalmente indisponible.');
    return result.json();
  }

  function refresh() {
    if (pending) return pending;
    if (Date.now() - refreshed < 60000) return Promise.resolve();
    pending = Promise.allSettled([section('/api/publico'), section('/api/mercado/catalogo')]).then(([publicInfo, market]) => {
      if (publicInfo.status === 'fulfilled') {
        context.email = publicInfo.value.correo_habilitado === true;
        context.contact = publicInfo.value.contacto;
      }
      if (market.status === 'fulfilled') context.market = market.value;
      refreshed = Date.now() - (market.status === 'fulfilled' && publicInfo.status === 'fulfilled' ? 0 : 50000);
    }).finally(() => { pending = null; });
    return pending;
  }

  function append(body, kind, links = []) {
    const message = document.createElement('div');
    message.className = 'assistant-message ' + kind;
    const text = document.createElement('p');
    text.textContent = body;
    message.append(text);
    if (links.length) {
      const actions = document.createElement('div');
      actions.className = 'assistant-links';
      for (const [label, target] of links) {
        const url = new URL(target, location.origin);
        if (url.origin !== location.origin && url.protocol !== 'mailto:') continue;
        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = label;
        actions.append(link);
      }
      message.append(actions);
    }
    conversation.append(message);
    while (conversation.childElementCount > 24) conversation.firstElementChild.remove();
    if (scroller === conversation) conversation.scrollTop = conversation.scrollHeight;
    else {
      const overflow = message.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      if (overflow > 0) scroller.scrollTop += overflow;
    }
  }

  function setOpen(open) {
    box.hidden = !open;
    launch.setAttribute('aria-expanded', String(open));
    if (open) {
      input.focus({ preventScroll: true });
      void refresh();
    } else launch.focus({ preventScroll: true });
  }

  async function respond(question, topic) {
    if (busy) return;
    busy = true;
    form.setAttribute('aria-busy', 'true');
    // Filter sensitive input before adding anything to the conversation.
    let reply = guide.answer(question, context, state, topic);
    append(reply.redact ? (reply.state.lang === 'en' ? 'Message hidden' : 'Mensaje oculto') : question, 'assistant-user');
    try {
      if (!reply.redact) {
        await refresh();
        reply = guide.answer(question, context, state, topic);
      }
      state = reply.state;
      append(reply.text, 'assistant-reply', reply.links);
    } finally {
      busy = false;
      form.removeAttribute('aria-busy');
      if (!box.hidden) input.focus({ preventScroll: true });
    }
  }

  launch.addEventListener('click', () => setOpen(box.hidden));
  close.addEventListener('click', () => setOpen(false));
  box.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
  });
  box.addEventListener('click', event => {
    const button = event.target.closest('[data-assistant-topic]');
    if (button) void respond(button.textContent, button.dataset.assistantTopic);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!question || busy) return;
    input.value = '';
    void respond(question);
  });
})();
