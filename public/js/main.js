// Control de Flota — arranque, navegación y menú rápido

async function router() {
  if (!ME) return;
  const [path, query] = (location.hash.slice(2) || 'panel').split('?');
  const [r, id] = path.split('/');
  if (r === 'usuarios' && !puede('admin')) {
    toast('Solo un Administrador puede gestionar usuarios y aprobar solicitudes. Puede seguir usando las funciones disponibles para su rol.', 'aviso', 'Permiso insuficiente');
    location.replace('#/panel');
    return;
  }
  const params = new URLSearchParams(query || '');
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.r === r));
  mostrarMenuMovil(false);
  Charts.hideTip(); $('#tip').hidden = true;
  const titulos = { panel: 'Panel', alertas: 'Alertas', vehiculos: 'Vehículos', conductores: 'Conductores', incidentes: 'Incidentes', gastos: 'Gastos', kilometraje: 'Kilometraje', datos: 'Importar / Exportar', usuarios: 'Usuarios', ayuda: 'Ayuda' };
  if (!Object.hasOwn(titulos, r)) {
    view.innerHTML = '<div class="aviso" data-variante="aviso"><strong>Pantalla no encontrada</strong><p>El enlace ya no está disponible. <a href="#/panel">Volver al panel</a>.</p></div>';
    return;
  }
  document.title = `${titulos[r]} · Control de Flota`;
  try {
    if (r === 'vehiculos' && id) await viewDetalle(id, params);
    else if (r === 'vehiculos') await viewVehiculos(params);
    else if (r === 'conductores') await viewConductores(params);
    else if (r === 'incidentes') await viewIncidentes(params);
    else if (r === 'gastos') await viewGastos();
    else if (r === 'kilometraje') await viewKilometraje();
    else if (r === 'alertas') await viewAlertas(params);
    else if (r === 'datos') viewDatos();
    else if (r === 'usuarios') await viewUsuarios();
    else if (r === 'ayuda') viewAyuda();
    else await viewPanel();
  } catch (e) {
    if (e.status === 401) return;
    const titulo = e.codigo === 'SIN_PERMISO' ? 'Permiso insuficiente' : 'No se pudo abrir ' + (titulos[r] || 'esta pantalla');
    view.innerHTML = `<div class="aviso" data-variante="${e.status === 403 ? 'aviso' : 'error'}" role="alert"><strong>${esc(titulo)}</strong><p>${esc(e.message)} <a href="#/panel">Volver al panel</a>.</p></div>`;
  }
}
let ultimaRuta = '';
window.addEventListener('hashchange', () => {
  const r = location.hash.split('?')[0];
  if (r !== ultimaRuta) window.scrollTo(0, 0);
  ultimaRuta = r;
  router();
});


$('#bLogout').addEventListener('click', async () => {
  try {
    await api('/logout', { method: 'POST', noAuthRedirect: true });
    location.replace('/');
  } catch (error) { toastError(error, 'No se pudo cerrar la sesión'); }
});
$('#bPass').addEventListener('click', passwordForm);

async function iniciarApp() {
  try { ME = await api('/me', { noAuthRedirect: true }); }
  catch (error) { mostrarLogin(error.status === 401 ? 'sesion-vencida' : 'conexion'); return; }
  aplicarUsuario();
  $('.layout').hidden = false;
  try { await refrescarDatos(); } catch (error) { toastError(error, 'No se pudieron cargar los datos de búsqueda'); }
  await router();
}

// ---------- menú rápido "＋ Registrar" ----------
const qm = $('#quickMenu');
$('#bQuick').addEventListener('click', (e) => { e.stopPropagation(); qm.hidden = !qm.hidden; });
document.addEventListener('click', (e) => { if (!e.target.closest('.menu-wrap')) qm.hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') qm.hidden = true; });
qm.addEventListener('click', (e) => {
  const b = e.target.closest('[data-q]'); if (!b) return;
  qm.hidden = true;
  // si estamos en la ficha de un vehículo, lo usamos como vehículo por defecto
  const m = location.hash.match(/^#\/vehiculos\/(\d+)/);
  const vid = m ? Number(m[1]) : null;
  const vObj = vid && OPC ? OPC.vehiculos.find((v) => v.id === vid) : null;
  ({
    gasto: () => gastoForm(vid ? { vehiculo_id: vid } : {}),
    km: () => kmForm(vObj),
    kmlote: () => (location.hash = '#/kilometraje'),
    incidente: () => incidenteForm(null, vid ? { vehiculo_id: vid } : {}),
    vehiculo: () => vehiculoForm(),
    conductor: () => conductorForm(),
  })[b.dataset.q]();
});

// ---------- menú móvil ----------
const menuMovil = $('#bMenu');
function mostrarMenuMovil(open) {
  document.body.classList.toggle('nav-open', open);
  menuMovil.setAttribute('aria-expanded', String(open));
  menuMovil.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
}

menuMovil.addEventListener('click', () => {
  mostrarMenuMovil(!document.body.classList.contains('nav-open'));
  if (document.body.classList.contains('nav-open')) ($('#nav a.active') || $('#nav a'))?.focus();
});
document.addEventListener('click', (e) => {
  if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar, #bMenu')) mostrarMenuMovil(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
    mostrarMenuMovil(false);
    menuMovil.focus();
  }
});

window.addEventListener('pagehide', () => { $('.layout').hidden = true; });
window.addEventListener('pageshow', (event) => { if (event.persisted) iniciarApp(); });
view.innerHTML = '<div class="loading">Cargando…</div>';
iniciarApp();
