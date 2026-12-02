// Se ejecuta antes de cargar los estilos para aplicar la preferencia desde el primer render.
(() => {
  const storageKey = 'tema';
  const options = new Set(['light', 'dark', 'system']);
  const system = matchMedia('(prefers-color-scheme: dark)');
  const normalizar = (option) => options.has(option) ? option : 'system';
  let selected = 'system';

  try { selected = normalizar(localStorage.getItem(storageKey)); }
  catch { /* Si el navegador bloquea el almacenamiento, se usa la preferencia del sistema. */ }

  function apply() {
    document.documentElement.dataset.theme = selected === 'system' ? (system.matches ? 'dark' : 'light') : selected;
    for (const field of document.querySelectorAll('[data-theme-control]')) field.value = selected;
  }

  apply();
  system.addEventListener('change', () => { if (selected === 'system') apply(); });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    selected = normalizar(event.newValue);
    apply();
  });

  document.addEventListener('DOMContentLoaded', apply, { once: true });
  document.addEventListener('change', (event) => {
    if (!event.target.matches('[data-theme-control]')) return;
    selected = normalizar(event.target.value);
    try { localStorage.setItem(storageKey, selected); }
    catch { /* El cambio se aplica durante esta visita. */ }
    apply();
  });
})();
