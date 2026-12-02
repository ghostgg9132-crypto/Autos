// Control de Flota — formularios (vehículo, gasto, km, incidente, conductor, documentos, usuarios, contraseña)

const opt = (arr, sel, vacio) => (vacio !== undefined ? `<option value="">${vacio}</option>` : '') + arr.map((x) => {
  const [v, t] = Array.isArray(x) ? x : [x, x];
  return `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(t)}</option>`;
}).join('');
const etiquetaVeh = (v) => `${v.patente} — ${sinDato(v.marca) ? 'Sin marca' : v.marca} ${v.modelo || ''}`.trim();
const datalistVeh = (id = 'dl-veh') => `<datalist id="${id}">${OPC.vehiculos.map((v) => `<option value="${esc(etiquetaVeh(v))}">`).join('')}</datalist>`;
function resolverVeh(texto) {
  const pat = String(texto || '').split('—')[0].trim().toUpperCase().replace(/[\s.-]+/g, '');
  return OPC.vehiculos.find((x) => x.patente === pat) || null;
}
function contextoVeh(v) {
  if (!v) return '<span class="muted">Escriba la patente y elíjala de la lista.</span>';
  const c = v.conductor_id ? OPC.conductores.find((x) => x.id === v.conductor_id) : null;
  return `<b>${esc(v.patente)}</b> · km actual: <b>${v.km_actual ? nf(v.km_actual) : 'sin dato'}</b> · conductor: ${c ? esc(c.nombre) : '<span class="missing">sin asignar</span>'}`;
}
const campo = (label, input, hint = '', cls = '') => `<label class="${cls}"><span>${label}</span>${input}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
const numInput = (name, val, extra = '') => `<input name="${name}" inputmode="numeric" autocomplete="off" value="${val != null ? esc(nf(val)) : ''}" ${extra}>`;
async function despuesDeGuardar(msg) { toast(msg); cerrarModal(); await refrescarDatos(); router(); }

// ---------------------------------------------------------------------
// Vehículo
// ---------------------------------------------------------------------
async function vehiculoForm(v = null, seccion = null) {
  const o = await opciones();
  const val = (k) => v && v[k] != null ? esc(v[k]) : '';
  const abierta = (s) => !v || seccion === s || (!seccion && (s === 'id' || s === 'asig')) ? 'open' : '';
  const conductores = o.conductores.filter((c) => c.activo || (v && c.id === v.conductor_id)).map((c) => [c.id, c.nombre]);
  openModal(`
    <h2>${v ? 'Editar vehículo ' + esc(v.patente) : 'Agregar vehículo'}</h2>
    <p class="lead">${v ? 'Corrija o complete los datos. ' : ''}Solo la <b>patente</b> es obligatoria: lo que no sepa puede dejarlo en blanco y completarlo después.</p>
    <form class="form" autocomplete="off">
      <details class="form-sec" ${abierta('id')}><summary>1. Identificación <span>patente, marca, modelo</span></summary><div class="form">
        ${campo('Patente / placa <span class="req">*</span>', `<input name="patente" required value="${val('patente')}" maxlength="14" style="text-transform:uppercase">`, 'Solo letras y números, sin guiones.')}
        ${campo('Tipo', `<select name="tipo">${opt(o.tipos, v?.tipo, '— Elegir —')}</select>`)}
        ${campo('Marca', `<input name="marca" list="dl-marcas" value="${sinDato(v?.marca) ? '' : val('marca')}" placeholder="Ej: Toyota">`, 'Vacío si no la conoce.')}
        ${campo('Modelo', `<input name="modelo" value="${val('modelo')}" placeholder="Ej: Hilux">`)}
        ${campo('Año', `<input name="anio" inputmode="numeric" value="${val('anio')}" placeholder="Ej: 2021">`)}
        ${campo('Combustible', `<select name="combustible">${opt(o.combustibles, v?.combustible, '— Elegir —')}</select>`)}
        ${campo('Color', `<input name="color" value="${val('color')}">`)}
        ${campo('N° de chasis (VIN)', `<input name="vin" value="${val('vin')}" style="text-transform:uppercase">`, 'Aparece en el padrón.')}
        ${campo('N° de motor', `<input name="num_motor" value="${val('num_motor')}" style="text-transform:uppercase">`)}
      </div></details>
      <details class="form-sec" ${abierta('asig')}><summary>2. Asignación <span>estado, sede, conductor</span></summary><div class="form">
        ${campo('Estado', `<select name="estado">${opt(o.estados, v?.estado || 'Activo')}</select>`, '“Inactivo” deja de generar alertas.')}
        ${campo('Conductor asignado', `<select name="conductor_id">${opt(conductores, v?.conductor_id, '— Sin asignar —')}</select>`, 'Para agregar uno nuevo vaya a Conductores.')}
        ${campo('Sede', `<input name="sede" list="dl-sedes" value="${val('sede')}" placeholder="Ej: Santiago">`)}
        ${campo('Área / centro de costo', `<input name="area" list="dl-areas" value="${val('area')}" placeholder="Ej: Operaciones">`, 'Sirve para repartir los costos.')}
        ${campo('Propiedad', `<select name="propiedad">${opt(o.propiedad, v?.propiedad, '— Elegir —')}</select>`)}
        ${campo('Tarjeta de combustible', `<input name="tarjeta_combustible" value="${val('tarjeta_combustible')}" placeholder="Ej: TC-1234">`)}
      </div></details>
      <details class="form-sec" ${abierta('mant')}><summary>3. Kilometraje y mantención <span>cada cuánto se hace la mantención</span></summary><div class="form">
        ${campo('Kilometraje actual', numInput('km_actual', v?.km_actual || null, 'placeholder="Ej: 85.000"'), v ? 'Para el día a día use mejor “Registrar km”.' : 'Lo que marca el odómetro hoy.')}
        ${campo(`Rendimiento esperado (km/l) ${help('Cuántos km debería recorrer con 1 litro según fábrica o su experiencia. Si el vehículo rinde 20% menos, el sistema avisa: puede ser una falla o mal uso del combustible.')}`, `<input name="rendimiento_ref" inputmode="decimal" value="${val('rendimiento_ref')}" placeholder="Ej: 10,5">`)}
        ${campo('Mantención cada (km)', numInput('intervalo_km', v?.intervalo_km ?? null, 'placeholder="10.000"'), 'Según el manual. Normalmente 10.000.')}
        ${campo('…o cada (meses)', `<input name="intervalo_meses" inputmode="numeric" value="${val('intervalo_meses')}" placeholder="6">`, 'Lo que ocurra primero.')}
        ${campo('Km de la última mantención', numInput('km_ult_servicio', v?.km_ult_servicio ?? null))}
        ${campo('Fecha de la última mantención', `<input name="fecha_ult_servicio" type="date" value="${val('fecha_ult_servicio')}">`)}
        <p class="full hint" style="margin:0">💡 Al registrar un gasto de “Mantenimiento” marcado como preventivo, estos datos se actualizan solos.</p>
      </div></details>
      <details class="form-sec" ${abierta('docs')}><summary>4. Documentos <span>fechas de vencimiento</span></summary><div class="form">
        ${campo('Permiso de circulación vence', `<input name="venc_permiso" type="date" value="${val('venc_permiso')}">`)}
        ${campo('SOAP vence', `<input name="venc_soap" type="date" value="${val('venc_soap')}">`)}
        ${campo('Revisión técnica vence', `<input name="venc_revision" type="date" value="${val('venc_revision')}">`)}
        ${campo('Seguro vence', `<input name="venc_seguro" type="date" value="${val('venc_seguro')}">`)}
        <p class="full hint" style="margin:0">El sistema avisa 30 días antes de cada vencimiento.</p>
      </div></details>
      <details class="form-sec" ${abierta('otros')}><summary>5. Compra y notas</summary><div class="form">
        ${campo('Fecha de compra', `<input name="fecha_compra" type="date" value="${val('fecha_compra')}">`)}
        ${campo('Valor de compra ($)', numInput('valor_compra', v?.valor_compra ?? null))}
        ${campo('Notas', `<textarea name="notas" rows="2">${val('notas')}</textarea>`, '', 'full')}
      </div></details>
      <datalist id="dl-marcas">${o.marcas.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <datalist id="dl-sedes">${o.sedes.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <datalist id="dl-areas">${o.areas.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">${v ? 'Guardar cambios' : 'Agregar vehículo'}</button></div></div>
    </form>`, (d) => {
    if (seccion) setTimeout(() => $(`details[open] input, details[open] select`, d)?.focus(), 60);
    bindForm(d, async (data) => {
      for (const k of ['km_actual', 'intervalo_km', 'km_ult_servicio', 'valor_compra']) data[k] = data[k] ? String(parseNum(data[k]) ?? data[k]) : '';
      if (v) {
        if (String(parseNum(data.km_actual) || 0) === String(v.km_actual || 0)) delete data.km_actual;
        await api('/vehiculos/' + v.id, { method: 'PUT', body: data });
        await despuesDeGuardar('Vehículo actualizado');
      } else {
        const r = await api('/vehiculos', { method: 'POST', body: data });
        await despuesDeGuardar('Vehículo agregado'); location.hash = '#/vehiculos/' + r.id;
      }
    });
  }, { wide: true, noFocus: !!seccion });
}

// ---------------------------------------------------------------------
// Gasto
// ---------------------------------------------------------------------
async function gastoForm(pre = {}) {
  const o = await opciones();
  const vPre = pre.vehiculo_id ? o.vehiculos.find((v) => v.id === Number(pre.vehiculo_id)) : null;
  const cat = pre.categoria || 'Combustible';
  openModal(`
    <h2>${cat === 'Mantenimiento' && pre.preventivo ? 'Registrar mantención' : 'Registrar gasto'}</h2>
    <p class="lead">Anote cada boleta o factura. Con esto el sistema calcula cuánto gasta cada vehículo al mes.</p>
    <form class="form" autocomplete="off">
      ${campo('Vehículo <span class="req">*</span>', `<input name="veh" list="dl-veh" required value="${vPre ? esc(etiquetaVeh(vPre)) : ''}" placeholder="Escriba la patente…">`, '', 'full')}
      <div class="full ctx" id="ctxVeh">${contextoVeh(vPre)}</div>
      <div class="full field"><span>¿Qué se pagó? <span class="req">*</span></span>
        <div class="seg" role="radiogroup">${o.categorias.map((c) => `<label><input type="radio" name="categoria" value="${esc(c)}" ${c === cat ? 'checked' : ''}><i style="background:${CAT_COLOR[c]}"></i>${esc(c)}</label>`).join('')}</div>
      </div>
      ${campo('Monto total (CLP) <span class="req">*</span>', `<input name="monto" inputmode="numeric" required placeholder="Ej: 45.000">`, '<span id="montoFmt">Sin puntos o con puntos, da igual.</span>')}
      ${campo('Fecha <span class="req">*</span>', `<input name="fecha" type="date" required value="${todayISO()}" max="${todayISO()}">`)}
      ${campo('Litros cargados', `<input name="litros" inputmode="decimal" placeholder="Ej: 40,5">`, '<span id="precioL">Permite calcular el rendimiento (km/l).</span>', 'solo-comb')}
      ${campo('Kilometraje del odómetro', `<input name="km" inputmode="numeric" placeholder="Ej: 85.300">`, 'Opcional. Si es mayor al actual, también actualiza el km.')}
      <label class="full check solo-mant" style="flex-direction:row;padding:10px 12px;border:1px solid var(--border);border-radius:10px">
        <input type="checkbox" name="preventivo" value="1" ${pre.preventivo === true ? 'checked' : ''}>
        <span><b style="color:var(--text)">Es la mantención programada</b> (cambio de aceite, filtros, revisión). Si es la mantención más reciente, actualiza la fecha y el kilometraje de referencia.</span>
      </label>
      ${campo('Proveedor', `<input name="proveedor" list="dl-prov" maxlength="120">`)}
      ${campo('N° de boleta / factura', `<input name="comprobante" maxlength="80">`)}
      ${campo('Descripción', `<input name="descripcion" maxlength="2000">`, '', 'full')}
      ${datalistVeh()}<datalist id="dl-prov">${o.proveedores.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">Guardar gasto</button></div></div>
    </form>`, (d) => {
    const f = $('form', d);
    const upd = () => {
      const c = f.categoria.value;
      $('.solo-comb', d).style.display = c === 'Combustible' ? '' : 'none';
      $('.solo-mant', d).style.display = c === 'Mantenimiento' ? '' : 'none';
    };
    $$('[name=categoria]', d).forEach((r) => r.addEventListener('change', upd)); upd();
    f.veh.addEventListener('input', () => { $('#ctxVeh', d).innerHTML = contextoVeh(resolverVeh(f.veh.value)); });
    const precio = () => {
      const m = parseNum(f.monto.value), l = parseNum(f.litros.value);
      $('#montoFmt', d).textContent = m ? `= ${money(m)}` : 'Sin puntos o con puntos, da igual.';
      $('#precioL', d).textContent = m && l ? `Precio por litro: ${money(m / l)}` : 'Permite calcular el rendimiento (km/l).';
    };
    f.monto.addEventListener('input', precio); f.litros.addEventListener('input', precio);
    if (vPre) setTimeout(() => f.monto.focus(), 50);
    bindForm(d, async (data) => {
      const v = resolverVeh(data.veh);
      if (!v) throw new Error('Elija el vehículo de la lista (escriba la patente).');
      const body = { ...data, vehiculo_id: v.id, monto: data.monto, litros: data.categoria === 'Combustible' ? data.litros : '', km: data.km, preventivo: data.categoria === 'Mantenimiento' && !!data.preventivo };
      const r = await conConfirmacion((confirmar) => api('/gastos', { method: 'POST', body: { ...body, confirmar } }));
      await despuesDeGuardar(r.reinicio_mantencion ? 'Mantención registrada: contador actualizado' : r.preventivo ? 'Mantención histórica registrada' : 'Gasto registrado');
    });
  });
}

// ---------------------------------------------------------------------
// Kilometraje (un vehículo)
// ---------------------------------------------------------------------
async function kmForm(vPre = null) {
  const o = await opciones();
  const v0 = vPre ? o.vehiculos.find((x) => x.id === vPre.id) || vPre : null;
  openModal(`
    <h2>Registrar kilometraje</h2>
    <p class="lead">Anote lo que marca el odómetro. Idealmente una vez por semana. Para muchos vehículos use la <a href="#/kilometraje" data-close>carga rápida</a>.</p>
    <form class="form" autocomplete="off">
      ${campo('Vehículo <span class="req">*</span>', `<input name="veh" list="dl-veh" required value="${v0 ? esc(etiquetaVeh(v0)) : ''}" placeholder="Escriba la patente…">`, '', 'full')}
      <div class="full ctx" id="ctxVeh">${contextoVeh(v0)}</div>
      ${campo('Kilometraje (odómetro) <span class="req">*</span>', `<input name="km" inputmode="numeric" required placeholder="Ej: 85.300">`, '<span id="kmDiff"></span>')}
      ${campo('Fecha', `<input name="fecha" type="date" value="${todayISO()}" max="${todayISO()}" required>`)}
      ${datalistVeh()}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">Guardar</button></div></div>
    </form>`, (d) => {
    const f = $('form', d);
    const diff = () => {
      const v = resolverVeh(f.veh.value); const k = parseNum(f.km.value);
      $('#ctxVeh', d).innerHTML = contextoVeh(v);
      const el = $('#kmDiff', d);
      if (!v || !k || !v.km_actual) { el.textContent = ''; return; }
      const dif = k - v.km_actual;
      el.innerHTML = dif < 0 ? `<span style="color:var(--bad)">⚠ Es menor al último registro (${nf(v.km_actual)})</span>` : `+${nf(dif)} km desde el último registro`;
    };
    f.veh.addEventListener('input', diff); f.km.addEventListener('input', diff);
    if (v0) setTimeout(() => f.km.focus(), 50);
    bindForm(d, async (data) => {
      const v = resolverVeh(data.veh); if (!v) throw new Error('Elija el vehículo de la lista.');
      await conConfirmacion((confirmar) => api(`/vehiculos/${v.id}/km`, { method: 'POST', body: { km: parseNum(data.km), fecha: data.fecha, confirmar } }));
      await despuesDeGuardar(`Kilometraje de ${v.patente} actualizado`);
    });
  });
}

// ---------------------------------------------------------------------
// Documento (actualizar un vencimiento puntual desde una alerta)
// ---------------------------------------------------------------------
async function documentoForm(vehiculoId, campoDoc) {
  const d0 = await api('/vehiculos/' + vehiculoId);
  const v = d0.vehiculo;
  const docs = d0.documentos;
  openModal(`
    <h2>Documentos de ${esc(v.patente)}</h2>
    <p class="lead">Cuando renueve un documento, ingrese la <b>nueva fecha de vencimiento</b>. La alerta desaparece sola.</p>
    <form class="form" autocomplete="off">
      ${docs.map((x) => campo(`${esc(x.nombre)} vence ${x.campo === campoDoc ? '⬅' : ''}`, `<input name="${x.campo}" type="date" value="${x.fecha || ''}">`, diasBadge(x.dias))).join('')}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">Guardar fechas</button></div></div>
    </form>`, (d) => {
    if (campoDoc) setTimeout(() => $(`[name=${campoDoc}]`, d)?.focus(), 50);
    bindForm(d, async (data) => { await api('/vehiculos/' + v.id, { method: 'PUT', body: data }); await despuesDeGuardar('Fechas de documentos actualizadas'); });
  }, { noFocus: !!campoDoc });
}

// ---------------------------------------------------------------------
// Incidente
// ---------------------------------------------------------------------
async function incidenteForm(inc = null, pre = {}) {
  const o = await opciones();
  const vPre = inc ? o.vehiculos.find((v) => v.id === inc.vehiculo_id) : pre.vehiculo_id ? o.vehiculos.find((v) => v.id === Number(pre.vehiculo_id)) : null;
  const conductores = o.conductores.filter((c) => c.activo || c.id === inc?.conductor_id).map((c) => [c.id, c.nombre]);
  openModal(`
    <h2>${inc ? 'Incidente de ' + esc(vPre?.patente || '') : 'Registrar incidente'}</h2>
    <p class="lead">Multas, choques, fallas, robos o cualquier evento con el vehículo. Quedan en el historial del vehículo y del conductor.</p>
    <form class="form" autocomplete="off">
      ${campo('Vehículo <span class="req">*</span>', `<input name="veh" list="dl-veh" required value="${vPre ? esc(etiquetaVeh(vPre)) : ''}" placeholder="Escriba la patente…" ${inc ? 'disabled' : ''}>`, '', 'full')}
      <div class="full field"><span>Tipo <span class="req">*</span></span><div class="seg">${o.tipos_incidente.map((t) => `<label><input type="radio" name="tipo" value="${esc(t)}" ${(inc?.tipo || pre.tipo) === t ? 'checked' : ''} required>${esc(t)}</label>`).join('')}</div></div>
      ${campo('Fecha <span class="req">*</span>', `<input name="fecha" type="date" required value="${inc?.fecha || todayISO()}" max="${todayISO()}">`)}
      ${campo('Conductor involucrado', `<select name="conductor_id">${opt(conductores, inc ? inc.conductor_id : vPre?.conductor_id, '— Ninguno / no se sabe —')}</select>`, inc ? '' : 'Se propone el conductor asignado.')}
      ${campo('¿Qué pasó?', `<textarea name="descripcion" rows="2" placeholder="Ej: Choque por alcance en semáforo de Av. Principal">${esc(inc?.descripcion || '')}</textarea>`, '', 'full')}
      ${campo('Costo ($)', `<input name="costo" inputmode="numeric" value="${inc?.costo != null ? nf(inc.costo) : ''}" placeholder="Monto de la multa o daño">`, 'Si se paga una reparación, regístrela también como gasto.')}
      ${campo('Estado', `<select name="estado">${opt([['Abierto', 'Abierto — pendiente de resolver'], ['Cerrado', 'Cerrado — resuelto']], inc?.estado || 'Abierto')}</select>`)}
      ${datalistVeh()}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions">
        ${inc ? '<button type="button" class="btn-danger" id="bDelInc" data-perm="eliminar" style="margin-right:auto">Eliminar</button>' : ''}
        <button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">${inc ? 'Guardar cambios' : 'Registrar incidente'}</button></div></div>
    </form>`, (d) => {
    const f = $('form', d);
    if (!inc) f.veh.addEventListener('input', () => { const v = resolverVeh(f.veh.value); if (v) f.conductor_id.value = v.conductor_id || ''; });
    if (inc) $('#bDelInc', d).onclick = async () => {
      if (!(await confirmDialog('Eliminar incidente', 'Se eliminará este incidente del historial. No se puede deshacer.'))) return;
      await api('/incidentes/' + inc.id, { method: 'DELETE' }); await despuesDeGuardar('Incidente eliminado');
    };
    bindForm(d, async (data) => {
      const body = { tipo: data.tipo, fecha: data.fecha, conductor_id: data.conductor_id || null, descripcion: data.descripcion, costo: data.costo, estado: data.estado };
      if (!body.tipo) throw new Error('Elija el tipo de incidente.');
      if (inc) { await api('/incidentes/' + inc.id, { method: 'PUT', body }); await despuesDeGuardar('Incidente actualizado'); }
      else {
        const v = resolverVeh(data.veh); if (!v) throw new Error('Elija el vehículo de la lista.');
        await api('/incidentes', { method: 'POST', body: { ...body, vehiculo_id: v.id } }); await despuesDeGuardar('Incidente registrado');
      }
    });
  });
}

// ---------------------------------------------------------------------
// Conductor
// ---------------------------------------------------------------------
async function conductorForm(c = null) {
  const o = await opciones();
  const val = (k) => c && c[k] != null ? esc(c[k]) : '';
  const libres = o.vehiculos.filter((v) => v.estado !== 'Inactivo');
  openModal(`
    <h2>${c ? 'Editar conductor' : 'Agregar conductor'}</h2>
    <p class="lead">El sistema avisa 30 días antes de que venza la licencia de conducir.</p>
    <form class="form" autocomplete="off">
      ${campo('Nombre completo <span class="req">*</span>', `<input name="nombre" required value="${val('nombre')}">`, '', 'full')}
      ${campo('RUT', `<input name="rut" maxlength="12" value="${val('rut')}">`, 'Incluya el dígito verificador.')}
      ${campo('Teléfono', `<input name="telefono" type="tel" value="${val('telefono')}" maxlength="24" autocomplete="tel">`)}
      ${campo('Correo', `<input name="email" type="email" maxlength="254" value="${val('email')}">`)}
      ${campo('Sede', `<input name="sede" list="dl-sedes" value="${val('sede')}">`)}
      ${campo('Clase de licencia', `<select name="licencia_clase">${opt(o.licencias, c?.licencia_clase, '— Elegir —')}</select>`, 'B: autos y camionetas · A4/A5: camiones · C: motos')}
      ${campo('Licencia vence', `<input name="venc_licencia" type="date" value="${val('venc_licencia')}">`)}
      ${c ? campo('Estado', `<select name="activo">${opt([['1', 'Activo'], ['0', 'Inactivo (ya no trabaja / sin acceso a vehículos)']], c.activo ? '1' : '0')}</select>`, 'Al desactivarlo se libera su vehículo.') : ''}
      ${campo('Asignar a vehículo', `<input name="veh" list="dl-veh2" placeholder="Opcional: escriba la patente">`, c?.vehiculos ? `Actualmente: <b>${esc(c.vehiculos)}</b>` : 'Puede hacerlo después desde la ficha del vehículo.')}
      ${campo('Notas', `<textarea name="notas" rows="2">${val('notas')}</textarea>`, '', 'full')}
      <datalist id="dl-sedes">${o.sedes.map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <datalist id="dl-veh2">${libres.map((v) => `<option value="${esc(etiquetaVeh(v))}">`).join('')}</datalist>
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions">
        ${c ? '<button type="button" class="btn-danger" id="bDelC" data-perm="eliminar" style="margin-right:auto">Eliminar</button>' : ''}
        <button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">${c ? 'Guardar cambios' : 'Agregar conductor'}</button></div></div>
    </form>`, (d) => {
    if (c) $('#bDelC', d).onclick = async () => {
      if (!(await confirmDialog('Eliminar conductor', `Se eliminará a <b>${esc(c.nombre)}</b>. Sus vehículos quedarán sin conductor y sus incidentes pasados quedarán sin conductor asociado. Si ya no trabaja, es mejor marcarlo como <i>Inactivo</i>.`))) return;
      await api('/conductores/' + c.id, { method: 'DELETE' }); await despuesDeGuardar('Conductor eliminado');
    };
    bindForm(d, async (data) => {
      if (data.rut?.trim()) {
        const checked = FlotaValidacion.rut(data.rut);
        if (!checked) throw new Error('Revise el RUT y el dígito verificador.');
        data.rut = checked;
      }
      let vAsig = null;
      if (data.veh) { vAsig = resolverVeh(data.veh); if (!vAsig) throw new Error('El vehículo a asignar no existe: elíjalo de la lista.'); }
      const { veh, ...body } = data;
      if (vAsig) body.vehiculo_asignar = vAsig.id;
      if (c) await api('/conductores/' + c.id, { method: 'PUT', body });
      else await api('/conductores', { method: 'POST', body });
      await despuesDeGuardar(c ? 'Conductor actualizado' : 'Conductor agregado');
    });
  });
}

// ---------------------------------------------------------------------
// Contraseña propia
// ---------------------------------------------------------------------

function passwordForm() {
  const porCorreo = ME.correo_habilitado && ME.email_verificado;
  openModal(`
    <h2>Cambiar mi contraseña</h2>
    <p class="lead">${porCorreo ? 'Le enviaremos un enlace de confirmación a <strong>' + esc(ME.email) + '</strong>. El enlace vence en 30 minutos.' : 'Ingrese su contraseña actual y elija una nueva de al menos 12 caracteres.'}</p>
    <form class="form">
      <div class="full">
        <label class="password-label" for="clave-actual">Contraseña actual</label>
        <div class="password-group">
          <input id="clave-actual" name="actual" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="none" maxlength="200" required>
          <button class="password-toggle" type="button" aria-controls="clave-actual" aria-label="Mostrar contraseña actual" data-password-toggle="contraseña actual">Mostrar</button>
        </div>
      </div>
      ${porCorreo ? '' : [['nueva', 'Nueva contraseña'], ['repetir', 'Confirmar contraseña']].map(([name, label]) => `
      <div>
        <label class="password-label" for="clave-panel-${name}">${label}</label>
        <div class="password-group">
          <input id="clave-panel-${name}" name="${name}" type="password" autocomplete="new-password" maxlength="200" minlength="12" required>
          <button class="password-toggle" type="button" aria-controls="clave-panel-${name}" aria-label="Mostrar ${label.toLowerCase()}" data-password-toggle="${label.toLowerCase()}">Mostrar</button>
        </div>
      </div>`).join('')}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">${porCorreo ? 'Enviar enlace' : 'Guardar contraseña'}</button></div></div>
    </form>`, (d) => {
    bindForm(d, async (data) => {
      const r = await api('/me/password', { method: 'POST', body: data });
      if (r.cambiado) { mostrarLogin('clave-actualizada'); return; }
      cerrarModal();
      toast(r.mensaje);
    });
  });
}


function aprobarRegistroForm(usuario, alGuardar) {
  openModal(`
    <h2>Aprobar acceso</h2>
    <p class="lead"><strong>${esc(usuario.nombre)}</strong> ${usuario.email_verificado ? 'verificó su correo.' : 'ya eligió su contraseña.'} Confirme el rol para habilitar su acceso.</p>
    <form class="form">
      ${campo('Rol', '<select name="rol" required><option value="">Seleccione un rol</option>' + opt([['lector', 'Consulta'], ['editor', 'Operador']], usuario.alta_manual ? usuario.rol : '') + '</select>', '', 'full')}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">Aprobar acceso</button></div></div>
    </form>`, (d) => bindForm(d, async (body) => {
      const result = await api('/usuarios/' + usuario.id + '/aprobar', { method: 'POST', body });
      cerrarModal();
      toast(result.correo_enviado ? 'Acceso aprobado. Se notificó por correo.' : result.correo_enviado === false
        ? 'El acceso quedó habilitado, pero el correo falló. Avise a la persona por el canal habitual.'
        : 'Acceso aprobado. Avise a la persona que ya puede entrar.', result.correo_enviado === false ? 'aviso' : 'exito', 'Aprobación de cuenta');
      alGuardar();
    }));
}

function usuarioForm(u = null, alGuardar) {
  const usaCorreo = ME.correo_habilitado;
  const roles = u?.rol === 'admin' ? [['admin', 'Administrador']] : [['editor', 'Operador'], ['lector', 'Consulta']];
  const correoBloqueado = u && (u.id === ME.id || (!usaCorreo && u.email_verificado && !u.alta_manual));
  openModal(`
    <h2>${u ? 'Editar usuario ' + esc(u.usuario) : usaCorreo ? 'Invitar usuario' : 'Enrolar usuario'}</h2>
    ${u ? '' : '<p class="lead">' + (usaCorreo ? 'La persona recibirá una invitación por correo.' : 'Comparta el enlace privado para que la persona elija su contraseña.') + ' Luego deberá aprobar su acceso.</p>'}
    <form class="form">
      ${campo('Usuario', `<input name="usuario" ${u ? 'disabled' : 'required'} value="${esc(u?.usuario)}" minlength="3" maxlength="30" pattern="[A-Za-z0-9._\\-]{3,30}">`, 'Use letras sin tilde, números, puntos o guiones.')}
      ${campo('Nombre completo', `<input name="nombre" required maxlength="120" value="${esc(u?.nombre)}">`)}
      ${campo('Correo electrónico', `<input name="email" type="email" ${usaCorreo && !u?.alta_manual ? 'required' : ''} maxlength="254" value="${esc(u?.email)}" ${correoBloqueado ? 'disabled' : ''}>`, !usaCorreo || u?.alta_manual ? 'Opcional. Se usa como dato de contacto.' : '')}
      ${campo('Rol', `<select name="rol" ${u?.rol === 'admin' ? 'disabled' : ''}>${opt(roles, u?.rol || 'editor')}</select>`)}
      ${u ? campo('Estado', `<select name="activo">${opt([['1', 'Activo'], ['0', 'Desactivado']], u.activo ? '1' : '0')}</select>`) : ''}
      <div class="full"><div class="form-error" role="alert"></div><div class="form-actions"><button type="button" data-close>Cancelar</button><button type="submit" class="btn-primary">${u ? 'Guardar cambios' : usaCorreo ? 'Crear y enviar invitación' : 'Generar enlace de alta'}</button></div></div>
    </form>`, (d) => {
    bindForm(d, async (data) => {
      if (!u) data.turnstileToken = await verificacionHumana.token('invitar', $('form', d));
      if (!d.isConnected) return;
      const response = await api('/usuarios' + (u ? '/' + u.id : ''), { method: u ? 'PUT' : 'POST', body: data });
      if (response.enlace) {
        mostrarEnlaceUsuario(response.enlace, data.usuario);
        alGuardar?.();
        return;
      }
      toast(response.correo_enviado === false ? 'Cuenta guardada. Use Reenviar para enviar la invitación.' :
        response.correo_enviado ? 'Invitación enviada' : 'Usuario actualizado', response.correo_enviado === false ? 'aviso' : 'exito', 'Gestión de usuarios');
      cerrarModal();
      alGuardar?.();
    });
  });
}

function mostrarEnlaceUsuario(enlace, usuario) {
  openModal(`
    <h2>Enlace privado de acceso</h2>
    <p class="lead">Comparta el enlace y el usuario <strong>${esc(usuario)}</strong> por un canal privado. El enlace vence en 24 horas y se puede usar una sola vez.</p>
    <div class="form">
      ${campo('Enlace', `<input id="enlace-usuario" type="text" readonly value="${esc(enlace)}">`, '', 'full')}
      <div class="full"><p id="estado-copia" class="small" role="status"></p><div class="form-actions"><button type="button" data-close>Cerrar</button><button type="button" class="btn-primary" id="copiar-enlace">Copiar enlace</button></div></div>
    </div>`, (d) => {
    $('#copiar-enlace', d).onclick = async () => {
      try { await navigator.clipboard.writeText(enlace); $('#estado-copia', d).textContent = 'Enlace copiado.'; }
      catch { $('#enlace-usuario', d).select(); $('#estado-copia', d).textContent = 'Copie el enlace seleccionado.'; }
    };
  });
}

// ---------------------------------------------------------------------
// Acción sugerida para resolver una alerta
// ---------------------------------------------------------------------
const ACCIONES = {
  mantencion: 'Registrar mantención', documento: 'Actualizar fecha', km: 'Registrar km', ficha: 'Completar ficha',
  gastos: 'Revisar gastos', licencia: 'Actualizar licencia', incidente: 'Ver / cerrar',
};
async function resolverAlerta(a) {
  switch (a.accion) {
    case 'mantencion': return gastoForm({ vehiculo_id: a.vehiculo_id, categoria: 'Mantenimiento', preventivo: true });
    case 'documento': return documentoForm(a.vehiculo_id, a.campo);
    case 'km': { const o = await opciones(); return kmForm(o.vehiculos.find((v) => v.id === a.vehiculo_id)); }
    case 'ficha': { const d = await api('/vehiculos/' + a.vehiculo_id); return vehiculoForm(d.vehiculo, a.mensaje.includes('conductor') ? 'asig' : 'id'); }
    case 'gastos': location.hash = `#/vehiculos/${a.vehiculo_id}?tab=gastos`; return;
    case 'licencia': { const cs = await api('/conductores'); return conductorForm(cs.find((c) => c.id === a.conductor_id)); }
    case 'incidente': { const is = await api('/incidentes?vehiculo_id=' + a.vehiculo_id); return incidenteForm(is.find((i) => i.id === a.incidente_id)); }
  }
}
const botonAccion = (a, i) => a.accion && (puede('editar') || a.accion === 'gastos') ? `<button class="btn-sm" data-accion="${i}">${ACCIONES[a.accion]} →</button>` : '';
function enlazarAcciones(cont, lista) { $$('[data-accion]', cont).forEach((b) => b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); resolverAlerta(lista[b.dataset.accion]); }); }
