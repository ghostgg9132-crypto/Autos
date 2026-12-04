const statusBox = document.querySelector('#accountStatus');
const contact = document.querySelector('[data-contact]');
if (contact) fetch('/api/publico').then((r) => r.json()).then(({ contacto }) => {
  if (!contacto) return;
  contact.textContent = contacto;
  contact.href = 'mailto:' + contacto;
  contact.hidden = false;
}).catch(() => {});

if (statusBox) {
  const login = document.querySelector('#loginForm');
  const loginButton = login.querySelector('button[type=submit]');
  const loginProgress = document.querySelector('#loginProgress');
  const loginProgressTitle = document.querySelector('#loginProgressTitle');
  const loginProgressMessage = document.querySelector('#loginProgressMessage');
  const loginChallenge = document.querySelector('#loginChallenge');
  const recover = document.querySelector('#recoverForm');
  const register = document.querySelector('#registerForm');
  const confirm = document.querySelector('#confirmForm');
  const title = document.querySelector('#accessTitle');
  const description = document.querySelector('#accessDescription');
  const registerName = document.querySelector('#registerName');
  const draftNotice = document.querySelector('#quoteDraftNotice');
  const startParams = new URLSearchParams(location.search);
  const remembered = borradorCotizacion.leer();
  const selection = borradorCotizacion.desdeParametros(startParams);
  let draft = selection ? borradorCotizacion.guardar(selection) : startParams.has('vehiculo') ? null : remembered;
  const activeDraft = () => borradorCotizacion.temporal(draft);
  const confirmActions = { registro: 'confirmar_registro', activar: 'activar', recuperar: 'restablecer', cambiar: 'cambiar', alta_manual: 'alta_manual' };
  let tipo, token, correoHabilitado, loginRedirectTimer;

  const publicErrors = {
    APROBACION_PENDIENTE: ['Pendiente de aprobación del administrador', 'aviso'],
    CREDENCIALES_INVALIDAS: ['Revise sus datos de acceso', 'error'],
    ORIGEN_NO_PERMITIDO: ['Dirección del portal incorrecta', 'error'],
    LIMITE_INTENTOS: ['Demasiados intentos', 'aviso'],
    TURNSTILE_RECHAZADO: ['Verificación de seguridad rechazada', 'error'],
    TURNSTILE_NO_DISPONIBLE: ['Verificación de seguridad no disponible', 'error'],
    REGISTRO_POR_ADMIN: ['Solicite el alta al administrador', 'aviso'],
    RECUPERACION_POR_ADMIN: ['Recuperación gestionada por el administrador', 'aviso'],
  };
  const pendingTitle = 'Pendiente de aprobación del administrador';

  function showMessage(titulo, detalle, variante = 'info', focus = false) {
    escribirAviso(statusBox, { titulo, detalle, variante });
    if (focus) statusBox.focus();
  }

  function clearMessage() { statusBox.hidden = true; }

  function showLoginProgress(heading, detail) {
    loginProgressTitle.textContent = heading;
    loginProgressMessage.textContent = detail;
    if (!loginProgress.open) loginProgress.showModal();
  }

  function restoreLogin() {
    clearTimeout(loginRedirectTimer);
    loginProgress.close();
    loginButton.disabled = false;
  }

  loginProgress.addEventListener('cancel', event => event.preventDefault());
  window.addEventListener('pageshow', event => {
    if (event.persisted) restoreLogin();
  });

  function changeMode() {
    const fragment = location.hash.slice(1);
    [tipo, token] = fragment.split('=');
    if (tipo === 'alta') tipo = 'alta_manual';
    const confirming = !!token && Object.hasOwn(confirmActions, tipo);
    const recovering = correoHabilitado && !confirming && fragment === 'recuperar';

    const registering = correoHabilitado && !confirming && fragment === 'registrar';
    const completingRegistration = confirming && tipo === 'registro';
    draftNotice.hidden = !activeDraft() || recovering || (confirming && !completingRegistration);
    login.hidden = recovering || confirming || registering;
    recover.hidden = !recovering;
    register.hidden = !registering;
    confirm.hidden = !confirming;
    registerName.hidden = !completingRegistration;
    registerName.firstElementChild.disabled = !completingRegistration;
    registerName.firstElementChild.required = completingRegistration;
    const newLink = document.querySelector('#newLink');
    newLink.href = tipo === 'alta_manual' ? '/#contacto' : completingRegistration ? '#registrar' : '#recuperar';
    newLink.textContent = tipo === 'alta_manual' ? 'Pedir otro enlace al administrador' : 'Solicitar otro enlace';
    confirm.querySelector('button[type=submit]').textContent = ['activar', 'registro'].includes(tipo) ? 'Crear cuenta' : 'Guardar contraseña';
    if (confirming) {
      title.textContent = ({ registro: 'Completar registro', activar: 'Activar mi cuenta', cambiar: 'Cambiar contraseña', recuperar: 'Restablecer contraseña', alta_manual: 'Definir contraseña' })[tipo];
      description.textContent = completingRegistration ? 'Ingrese su nombre y cree una contraseña de al menos 12 caracteres.' : 'Cree una contraseña de al menos 12 caracteres.';
    } else if (registering) {
      title.textContent = 'Crear cuenta';
      description.textContent = 'Verifique su correo para crear su cuenta de cliente e iniciar sesión.';
    } else if (recovering) {
      title.textContent = 'Recuperar contraseña';
      description.textContent = 'Le enviaremos un enlace al correo asociado a su cuenta.';
    } else {
      title.textContent = 'Iniciar sesión';
      description.textContent = correoHabilitado ? 'Ingrese con su usuario o con un correo verificado.' : 'Ingrese con su nombre de usuario.';
    }
    clearMessage();
    if (fragment === 'sesion-vencida') showMessage('Sesión terminada', 'Inicie sesión nuevamente para continuar en el panel.', 'aviso');
    if (fragment === 'conexion') showMessage('No hay conexión con el portal', 'Vuelva a intentar el acceso cuando se restablezca la conexión. Si el problema continúa, contacte a soporte.', 'error');
    if (fragment === 'clave-actualizada') showMessage('Contraseña actualizada', 'Inicie sesión con su nueva contraseña.', 'exito');
    if (correoHabilitado === false && !confirming && ['registrar', 'recuperar'].includes(fragment)) {
      showMessage('Solicite un enlace al administrador', 'El administrador gestiona la creación de cuentas y la recuperación del acceso.', 'aviso');
    }
  }
  function submit(form, endpoint, action, prepare, done, failure) {
    form.addEventListener('invalid', (event) => {
      if (event.target === form.querySelector(':invalid')) showMessage('Revise el formulario', mensajeCampo(event.target), 'error');
    }, true);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (event.currentTarget.hidden) return;
      const button = form.querySelector('button[type=submit]');
      if (button.disabled) return;
      button.disabled = true;
      clearMessage();
      const isLogin = form === login;
      const controller = isLogin ? new AbortController() : null;
      let responseTimer;
      let navigating = false;
      try {
        const data = prepare(Object.fromEntries(new FormData(form)));
        if (isLogin) showLoginProgress('Verificando el acceso', 'Estamos comprobando la seguridad de la conexión. Espere un momento.');
        data.turnstileToken = await verificacionHumana.token(typeof action === 'function' ? action(data) : action, form, isLogin ? loginChallenge : undefined);
        if (form.hidden) return;
        if (isLogin) {
          showLoginProgress('Iniciando sesión', 'Estamos validando sus datos de acceso.');
          responseTimer = setTimeout(() => controller.abort(), 20000);
        }
        const response = await fetch('/api/' + endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
          signal: controller?.signal,
        });
        const result = await response.json().catch(error => {
          if (controller?.signal.aborted) throw error;
          if (isLogin && response.ok) throw new Error('Recibimos una respuesta inesperada. Vuelva a intentar el ingreso.');
          return {};
        });
        if (!response.ok) throw Object.assign(new Error(result.error || 'El servidor no respondió correctamente. Vuelva a intentarlo.'), { codigo: result.codigo });
        form.reset();
        clearMessage();
        if (isLogin) showLoginProgress('Abriendo el portal', 'Su sesión está lista. Estamos cargando su página de inicio.');
        done(result);
        if (isLogin) {
          navigating = true;
          loginRedirectTimer = setTimeout(() => {
            restoreLogin();
            showMessage('No pudimos abrir el portal', 'La sesión se inició, pero la página de destino tardó demasiado en cargar. Vuelva a intentarlo.', 'error', true);
          }, 25000);
        }
      } catch (error) {
        if (isLogin) loginProgress.close();
        if (form.hidden) return;
        const [title, kind] = publicErrors[error.codigo] || [failure, 'error'];
        const detail = controller?.signal.aborted ? 'El portal tardó demasiado en responder. Vuelva a pulsar Ingresar para intentarlo de nuevo.' :
          error instanceof TypeError ? 'No pudimos conectar con el portal. Revise su conexión y vuelva a intentarlo.' : error.message;
        showMessage(title, detail, kind, true);
      } finally {
        clearTimeout(responseTimer);
        if (!navigating) {
          if (isLogin && loginProgress.open) loginProgress.close();
          button.disabled = false;
        }
      }
    });
  }
  function afterLogin(response) {
    const returnParams = new URLSearchParams(location.search);
    const order = returnParams.get('pedido');
    const quote = returnParams.get('cotizacion');
    if (/^CF-[a-f0-9]{24}$/.test(order || '')) return location.replace('/mi-cuenta?pedido=' + order);
    if (/^SA-[a-f0-9]{24}$/.test(quote || '')) return location.replace('/mi-cuenta?tab=solicitudes&cotizacion=' + quote);
    if (response.rol === 'lector') {
      const selection = activeDraft();
      const next = borradorCotizacion.parametros(selection,true);
      next.set('seccion','flota');
      if (selection) next.set('retomar','1');
      return location.replace('/?' + next);
    }
    location.replace('/mi-cuenta' + (returnParams.get('tab') === 'empresas' ? '?tab=empresas' : ''));
  }
  submit(login, 'login', 'entrar', (data) => data, afterLogin, 'No se pudo iniciar sesión');
  submit(recover, 'cuenta/recuperar', 'recuperar', (data) => data, (response) => showMessage('Revise su correo', response.mensaje, 'info', true), 'No se pudo solicitar la recuperación');
  submit(register, 'cuenta/registro', 'registro', data => ({ ...data, borrador:activeDraft() }), (response) => showMessage('Revise su correo', response.mensaje, 'info', true), 'No se pudo iniciar el registro');
  submit(confirm, 'cuenta/confirmar', (data) => confirmActions[data.tipo], (data) => {
    if (data.nueva !== data.repetir) throw new Error('Las contraseñas no coinciden.');
    return { ...data, tipo, token };
  }, (response) => {
    if (response.borrador) {
      draft = borradorCotizacion.guardar(response.borrador);
      const query = borradorCotizacion.parametros(draft,true).toString();
      history.replaceState(null,'','/acceso' + (query ? '?' + query : ''));
    } else {
      history.replaceState(null,'','/acceso' + location.search);
    }
    changeMode();
    if (response.codigo === 'APROBACION_PENDIENTE') showMessage(pendingTitle, response.mensaje, 'aviso', true);
    else showMessage('Contraseña guardada', response.mensaje, 'exito', true);
  }, 'No se pudo guardar la contraseña');
  window.addEventListener('hashchange', () => { changeMode(); title.focus(); });
  verificacionHumana.config().then(({ turnstileSiteKey, correo_habilitado }) => {
    correoHabilitado = correo_habilitado;
    document.querySelector('#securityNotice').hidden = !turnstileSiteKey;
    document.querySelector('#emailLinks').hidden = !correoHabilitado;
    document.querySelector('#managedAccess').hidden = correoHabilitado;
    if (correoHabilitado) document.querySelector('#loginIdentifier').textContent = 'Usuario o correo verificado';
    changeMode();
  }).catch((error) => showMessage('No se pudo cargar el acceso', error.message, 'error'));
}
