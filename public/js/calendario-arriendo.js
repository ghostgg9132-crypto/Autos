'use strict';

window.calendarioArriendo = (() => {
  const locale = 'es-CL';
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday:'long', day:'numeric', month:'long', year:'numeric', timeZone:'UTC' });
  const monthFormat = new Intl.DateTimeFormat(locale, { month:'long', year:'numeric', timeZone:'UTC' });
  const shortFormat = new Intl.DateTimeFormat(locale, { day:'2-digit', month:'2-digit', year:'numeric', timeZone:'UTC' });
  const chileDate = new Intl.DateTimeFormat('en-CA', { timeZone:'America/Santiago', year:'numeric', month:'2-digit', day:'2-digit' });
  const iso = date => date.toISOString().slice(0,10);
  const at = value => new Date(value + 'T00:00:00Z');
  const changed = new WeakMap();
  let closeCurrent;
  let serial = 0;

  function addDays(value, count) {
    const date = at(value);
    date.setUTCDate(date.getUTCDate() + count);
    return iso(date);
  }

  function enhance(root) {
    for (const input of root.querySelectorAll('input[type=date]')) {
      const label = input.closest('label');
      const fieldName = label.textContent.trim();
      const id = 'calendario-arriendo-' + ++serial;
      input.type = 'hidden';
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'calendar-trigger';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-controls', id);
      label.append(trigger);
      const sync = () => {
        trigger.textContent = input.value ? shortFormat.format(at(input.value)) : 'Elegir fecha';
        trigger.setAttribute('aria-label', fieldName + ': ' + (input.value ? dayFormat.format(at(input.value)) : 'elegir fecha'));
      };
      changed.set(input,sync);
      input.addEventListener('change',sync);
      sync();

      trigger.addEventListener('click', () => {
        const wasOpen = trigger.getAttribute('aria-expanded') === 'true';
        closeCurrent?.();
        if (wasOpen) return;
        const today = chileDate.format(new Date());
        const minimum = input.min || today;
        const maximum = input.max;
        const initial = input.value >= minimum ? input.value : minimum;
        let month = at(initial.slice(0,7) + '-01');
        const holder = input.closest('dialog') || document.body;
        const panel = document.createElement('div');
        panel.id = id;
        panel.className = 'rental-calendar';
        panel.setAttribute('role','dialog');
        panel.setAttribute('aria-label','Calendario de ' + fieldName.toLocaleLowerCase(locale));
        const supportsPopover = typeof panel.showPopover === 'function';
        if (supportsPopover) panel.setAttribute('popover','auto');
        holder.append(panel);
        trigger.setAttribute('aria-expanded','true');

        function close(returnFocus = false) {
          panel.remove();
          trigger.setAttribute('aria-expanded','false');
          document.removeEventListener('pointerdown', outside, true);
          document.removeEventListener('scroll', position, true);
          window.removeEventListener('resize',position);
          if (closeCurrent === close) closeCurrent = null;
          if (returnFocus) trigger.focus({ preventScroll:true });
        }
        closeCurrent = close;
        function outside(event) {
          if (!panel.contains(event.target) && !trigger.contains(event.target)) close();
        }
        function position() {
          const anchor = trigger.getBoundingClientRect();
          const width = document.documentElement.clientWidth;
          const height = document.documentElement.clientHeight;
          if (anchor.bottom < 0 || anchor.top > height) { close(); return; }
          const left = Math.max(8,Math.min(anchor.left,width-panel.offsetWidth-8));
          const candidate = anchor.bottom+6+panel.offsetHeight <= height-8 ? anchor.bottom+6 : anchor.top-panel.offsetHeight-6;
          panel.style.left = left + 'px';
          panel.style.top = Math.max(8,Math.min(candidate,height-panel.offsetHeight-8)) + 'px';
        }
        function select(value) {
          input.value = value;
          input.dispatchEvent(new Event('input',{ bubbles:true }));
          input.dispatchEvent(new Event('change',{ bubbles:true }));
          close(true);
        }
        function render(focusSelector) {
          const previous = new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()-1,1));
          const next = new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,1));
          const offset = (month.getUTCDay()+6)%7;
          const count = new Date(next.getTime()-86400000).getUTCDate();
          const from = input.form?.elements.desde?.value;
          const to = input.form?.elements.hasta?.value;
          const days = Array.from({length:count},(_,index) => {
            const current = new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth(),index+1));
            const value = iso(current);
            const blocked = value < minimum || Boolean(maximum && value > maximum);
            return `<button type="button" data-day="${value}" aria-label="${dayFormat.format(current)}" aria-pressed="${value === input.value}"${blocked ? ' disabled' : ''}${from && to && value > from && value < to ? ' class="in-range"' : ''}${value === today ? ' aria-current="date"' : ''}>${index+1}</button>`;
          }).join('');
          panel.innerHTML = `<div class="calendar-heading"><button type="button" data-month="prev" aria-label="Mes anterior"${iso(month) <= minimum ? ' disabled' : ''}>‹</button>
            <strong aria-live="polite">${monthFormat.format(month)}</strong>
            <button type="button" data-month="next" aria-label="Mes siguiente"${maximum && iso(next)>maximum ? ' disabled' : ''}>›</button></div>
            <div class="calendar-days"><span>Lu</span><span>Ma</span><span>Mi</span><span>Ju</span><span>Vi</span><span>Sá</span><span>Do</span>${'<span aria-hidden="true"></span>'.repeat(offset)}${days}</div>
            <div class="calendar-footer"><button type="button" data-clear>Borrar fecha</button><button type="button" data-close>Cerrar</button></div>`;
          panel.querySelector('[data-month=prev]').onclick = () => { month = previous; render('[data-month=prev]:enabled'); };
          panel.querySelector('[data-month=next]').onclick = () => { month = next; render('[data-month=next]:enabled'); };
          position();
          if (focusSelector) (panel.querySelector(focusSelector) || panel.querySelector('[data-day]:enabled') || panel.querySelector('[data-close]')).focus({ preventScroll:true });
        }
        panel.addEventListener('click', event => {
          const button = event.target.closest('button');
          if (!button) return;
          if (button.dataset.day) select(button.dataset.day);
          else if (button.hasAttribute('data-clear')) select('');
          else if (button.hasAttribute('data-close')) close(true);
        });
        panel.addEventListener('keydown', event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          close(true);
        });
        panel.addEventListener('toggle', event => { if (event.newState === 'closed') close(); });
        if (supportsPopover) panel.showPopover();
        render('[aria-pressed=true]:enabled');
        document.addEventListener('pointerdown',outside,true);
        document.addEventListener('scroll',position,true);
        window.addEventListener('resize',position);
      });
    }
  }
  function refresh(input) { changed.get(input)?.(); }
  return { addDays, enhance, refresh, close:() => closeCurrent?.() };
})();
