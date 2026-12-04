const verificacionHumana = (() => {
  let configPromise;
  let scriptPromise;

  function config() {
    if (!configPromise) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      configPromise = fetch('/api/publico', { cache: 'no-store', signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          return response.json();
        })
        .catch(() => {
          configPromise = null;
          throw new Error('No pudimos leer la configuración de acceso. Recargue la página y vuelva a intentarlo.');
        })
        .finally(() => clearTimeout(timer));
    }
    return configPromise;
  }

  function load() {
    if (globalThis.turnstile) return Promise.resolve();
    if (!scriptPromise) {
      scriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        const timer = setTimeout(fail, 8000);
        function fail() {
          clearTimeout(timer);
          script.remove();
          scriptPromise = null;
          reject(new Error('No se pudo cargar Cloudflare Turnstile. Revise su conexión; si un bloqueador impide la carga, permita el widget para este sitio.'));
        }
        script.onerror = fail;
        script.onload = () => {
          if (!globalThis.turnstile) return fail();
          clearTimeout(timer);
          resolve();
        };
        document.head.append(script);
      });
    }
    return scriptPromise;
  }

  async function token(action, form, mount) {
    const { turnstileSiteKey } = await config();
    if (!turnstileSiteKey) return undefined;
    await load();
    if (!form.isConnected || form.hidden) throw new Error('Abra el formulario y vuelva a intentarlo.');
    const host = document.createElement('div');
    host.className = 'turnstile-widget';
    if (mount) mount.append(host);
    else {
      const submit = form.querySelector('button[type="submit"]');
      form.insertBefore(host, submit.closest('.form-actions')?.parentElement || submit);
    }
    let widget;
    try {
      return await new Promise((resolve, reject) => {
        let finished = false;
        const timer = setTimeout(failed, 90000);
        let successTimer;
        function settle(callback, value) {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          clearTimeout(successTimer);
          callback(value);
        }
        function failed() {
          settle(reject, new Error('La verificación de seguridad no se completó. Vuelva a pulsar el botón para generar un nuevo intento.'));
          return true;
        }
        try {
          widget = globalThis.turnstile.render(host, {
            sitekey: turnstileSiteKey, action, execution: 'execute', appearance: 'execute', language: 'es',
            size: host.clientWidth < 300 ? 'compact' : 'normal',
            theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
            retry: 'never', 'response-field': false, 'refresh-expired': 'never',
            callback: (value) => {
              clearTimeout(timer);
              // Deje visible el resultado del widget si la comprobación fue inmediata.
              clearTimeout(successTimer);
              successTimer = setTimeout(() => settle(resolve, value), 750);
            },
            'error-callback': failed, 'expired-callback': failed,
            'timeout-callback': failed, 'unsupported-callback': failed,
          });
          globalThis.turnstile.execute(widget);
        } catch { failed(); }
      });
    } finally {
      try { if (widget !== undefined) globalThis.turnstile.remove(widget); }
      finally { host.remove(); }
    }
  }

  return { config, token };
})();
