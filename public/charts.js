// Gráficos SVG livianos, sin librerías. Colores por rol desde variables CSS.
(function () {
  const tip = () => document.getElementById('tip');
  function showTip(html, ev) {
    const t = tip(); t.innerHTML = html; t.hidden = false;
    const r = t.getBoundingClientRect();
    let x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  function hideTip() { tip().hidden = true; }

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Barras apiladas por mes. data: [{label, total, [key]: n}], keys: [{key, color}]
  function stackedBars(el, data, keys, opts = {}) {
    const fmt = opts.format || String, fmtAxis = opts.axisFormat || fmt;
    const H = opts.height || 260, M = { t: 10, r: 8, b: 26, l: 58 };
    function render() {
      const W = Math.max(280, el.clientWidth);
      const iw = W - M.l - M.r, ih = H - M.t - M.b;
      const max = niceMax(Math.max(...data.map((d) => d.total)) / 4) * 4;
      const y = (v) => M.t + ih - (v / max) * ih;
      const band = iw / data.length, bw = Math.min(42, band * 0.62);
      let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(opts.label || 'Gráfico de barras')}">`;
      for (let i = 0; i <= 4; i++) {
        const v = (max / 4) * i, yy = y(v);
        s += `<line class="${i ? 'gridline' : 'baseline'}" x1="${M.l}" x2="${W - M.r}" y1="${yy}" y2="${yy}"/>`;
        s += `<text x="${M.l - 8}" y="${yy + 4}" text-anchor="end">${esc(fmtAxis(v))}</text>`;
      }
      const every = band < 34 ? 2 : 1;
      data.forEach((d, i) => {
        const cx = M.l + band * i + band / 2, x0 = cx - bw / 2;
        let acc = 0; const segs = keys.filter((k) => d[k.key] > 0);
        s += `<g class="bar">`;
        segs.forEach((k, j) => {
          const v = d[k.key], y1 = y(acc + v), y0 = y(acc); acc += v;
          const top = j === segs.length - 1;
          const h = Math.max(0, y0 - y1 - (top ? 0 : 2));
          if (h <= 0) return;
          if (top && h > 4) {
            const r = 4;
            s += `<path d="M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + bw - r} Q${x0 + bw},${y1} ${x0 + bw},${y1 + r} V${y0} Z" style="fill:${k.color}"/>`;
          } else s += `<rect x="${x0}" y="${y1 + (top ? 0 : 2)}" width="${bw}" height="${h}" style="fill:${k.color}"/>`;
        });
        s += `</g>`;
        if (i % every === 0 || i === data.length - 1) s += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(d.label)}</text>`;
        s += `<rect class="hit" data-i="${i}" x="${M.l + band * i}" y="${M.t}" width="${band}" height="${ih}"/>`;
      });
      s += '</svg>';
      el.innerHTML = s;
      el.querySelectorAll('.hit').forEach((h) => {
        h.addEventListener('mousemove', (ev) => {
          const d = data[h.dataset.i];
          const rows = keys.slice().reverse().filter((k) => d[k.key] > 0).map((k) => `<div class="row"><span><i style="background:${k.color}"></i>${esc(k.name || k.key)}</span><span class="num">${esc(fmt(d[k.key]))}</span></div>`).join('');
          showTip(`<b>${esc(d.fullLabel || d.label)}</b>${rows}<div class="row tot"><span>Total</span><span class="num">${esc(fmt(d.total))}</span></div>`, ev);
        });
        h.addEventListener('mouseleave', hideTip);
        if (opts.onClick) h.addEventListener('click', () => opts.onClick(data[h.dataset.i]));
      });
    }
    render();
    if (el._ro) el._ro.disconnect();
    let lastW = el.clientWidth;
    el._ro = new ResizeObserver(() => { if (el.clientWidth !== lastW) { lastW = el.clientWidth; render(); } });
    el._ro.observe(el);
  }

  // Barras horizontales (una serie). items: [{name, value, sub?, href?}]
  function hBars(el, items, opts = {}) {
    const fmt = opts.format || String;
    const max = Math.max(...items.map((i) => i.value), 1);
    el.innerHTML = items.map((it, idx) => `
      <div class="hbar" data-i="${idx}">
        <span class="name" title="${esc(it.name)}">${it.href ? `<a href="${it.href}">${esc(it.name)}</a>` : esc(it.name)}</span>
        <span class="track"><span class="fill" style="display:block;width:${(it.value / max) * 100}%;background:${it.color || opts.color || 'var(--s1)'}"></span></span>
        <span class="num">${esc(fmt(it.value))}</span>
      </div>`).join('') || '<div class="empty">Sin datos</div>';
    if (opts.tip) el.querySelectorAll('.hbar').forEach((row) => {
      row.addEventListener('mousemove', (ev) => showTip(opts.tip(items[row.dataset.i]), ev));
      row.addEventListener('mouseleave', hideTip);
    });
  }

  window.Charts = { stackedBars, hBars, showTip, hideTip };
})();
