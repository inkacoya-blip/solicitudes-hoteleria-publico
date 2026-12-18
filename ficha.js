(function () {
  'use strict';

  /**
   * Ficha de ingreso por link (#/f/<token>). El token viaja en el fragmento, se borra de la barra
   * de direcciones y se guarda solo en esta pestaña (sessionStorage) por si la persona recarga.
   * Esta página nunca recibe datos de nadie: solo el cargo y las listas de opciones.
   */
  var app = document.getElementById('app');
  var STORE = 'ich-ficha-token';
  var token = null;
  var options = null;
  var cargo = '';
  var draft = {};

  function extractToken() {
    var match = /^#\/f\/([0-9a-f]{64})$/.exec(window.location.hash);
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    if (match) {
      try { sessionStorage.setItem(STORE, match[1]); } catch (e) { /* sin almacenamiento: sigue igual */ }
      return match[1];
    }
    try { return sessionStorage.getItem(STORE); } catch (e) { return null; }
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { node.appendChild(child); });
    return node;
  }

  function post(action, body) {
    return fetch('/api/ficha/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, message: 'Sin conexión. Revisa tu internet e intenta de nuevo.' }; });
  }

  function header() {
    var h = el('header', { class: 'brand-header' });
    h.appendChild(el('img', { class: 'brand-logo', src: 'assets/logo-inka-coya.png', alt: 'Inka Coya Hotelería' }));
    var t = el('div', {});
    t.appendChild(el('h1', { text: 'Ficha de ingreso' }));
    if (cargo) t.appendChild(el('p', { class: 'modalidad', text: 'Cargo: ' + cargo }));
    h.appendChild(t);
    return h;
  }

  function renderInvalid(text) {
    app.innerHTML = '';
    app.appendChild(header());
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Link no válido' }));
    body.appendChild(el('p', { class: 'subtitle', text: text || 'Este link no es válido o ya se usó. Pide uno nuevo a RR.HH.' }));
    app.appendChild(body);
  }

  var SI_TIENE = 'Sí, tengo';
  // Cada campo: key, label, type (text, date, tel, email, number, select, checks), lista (list = clave de options, o values),
  // optional (puede quedar vacío), when (solo se ve y se pide si se cumple), hint (texto de ayuda debajo).
  var FIELDS = [
    { section: '1. Tus datos' },
    { key: 'nombres', label: 'Nombres', type: 'text' },
    { key: 'apellidos', label: 'Apellidos', type: 'text' },
    { key: 'rut', label: 'RUT (sin puntos y sin guión)', type: 'text', placeholder: 'Ej. 123456789', hint: 'Escribe solo números y el dígito final, sin puntos ni guión. Si termina en K, escribe la K.' },
    { key: 'nacionalidad', label: 'Nacionalidad', type: 'text', value: 'Chilena' },
    { key: 'fechaNacimiento', label: 'Fecha de nacimiento', type: 'date' },
    { key: 'estadoCivil', label: 'Estado civil', type: 'select', list: 'estadosCiviles' },
    { key: 'domicilio', label: 'Domicilio (calle y número)', type: 'text', full: true },
    { key: 'comuna', label: 'Comuna', type: 'text' },
    { key: 'telefono', label: 'Teléfono', type: 'tel', placeholder: '+56 9 1234 5678' },
    { key: 'correo', label: 'Correo personal', type: 'email', full: true, hint: 'Es obligatorio: será el medio oficial por el que la empresa te enviará avisos, el Reglamento Interno y sus cambios.' },
    { key: 'permisoTipo', label: 'Permiso de residencia o de trabajo', type: 'text', foreign: true, placeholder: 'Ej. Residencia temporal' },
    { key: 'permisoVence', label: 'Vence el permiso', type: 'date', foreign: true, optional: true },
    { section: '2. Contacto de emergencia' },
    { key: 'contactoEmergencia', label: 'Nombre', type: 'text', placeholder: 'Ej. María Soto' },
    { key: 'parentescoEmergencia', label: 'Parentesco', type: 'select', list: 'parentescos' },
    { key: 'telefonoEmergencia', label: 'Teléfono', type: 'tel' },
    { section: '3. Previsión' },
    { key: 'afp', label: 'AFP', type: 'select', list: 'afps' },
    { key: 'saludTipo', label: 'Salud', type: 'select', values: ['Fonasa', 'Isapre'] },
    { key: 'isapre', label: 'Isapre y plan', type: 'text', when: function () { return draft.saludTipo === 'Isapre'; }, placeholder: 'Ej. Colmena plan 123' },
    { section: '4. Cuenta para el pago del sueldo' },
    { key: 'banco', label: 'Banco', type: 'text', placeholder: 'Ej. BancoEstado' },
    { key: 'tipoCuenta', label: 'Tipo de cuenta', type: 'select', list: 'tiposCuenta' },
    { key: 'numeroCuenta', label: 'Número de cuenta', type: 'text', full: true, hint: 'La cuenta debe estar a tu nombre.' },
    { section: '5. Estudios' },
    { key: 'nivelEducacional', label: 'Nivel educacional', type: 'select', list: 'nivelesEducacionales' },
    { key: 'tituloProfesional', label: 'Título profesional o técnico (si tienes)', type: 'text', optional: true },
    { section: '6. Licencia de conducir' },
    { key: 'licencias', label: '¿Qué licencias de conducir tienes? Marca todas las que tengas.', type: 'checks', list: 'clasesLicencia', full: true },
    { key: 'licenciaVence', label: 'Vence tu licencia', type: 'date', when: function () { return hasLicense(); } },
    { section: '7. Salud para emergencias' },
    { note: 'Solo se usa para atenderte si sufres un accidente o una emergencia. Debes responder, pero puedes elegir «Prefiero no informar». Se guarda con reserva y no forma parte del contrato.' },
    { key: 'grupoSanguineo', label: 'Grupo sanguíneo', type: 'select', list: 'gruposSanguineos' },
    { key: 'enfermedadesOpcion', label: 'Enfermedades', type: 'select', list: 'saludRespuestas' },
    { key: 'enfermedadesDetalle', label: '¿Cuál o cuáles?', type: 'text', when: function () { return draft.enfermedadesOpcion === SI_TIENE; } },
    { key: 'alergiasOpcion', label: 'Alergias', type: 'select', list: 'saludRespuestas' },
    { key: 'alergiasDetalle', label: '¿A qué?', type: 'text', when: function () { return draft.alergiasOpcion === SI_TIENE; } },
    { section: '8. Preguntas' },
    { key: 'empleoAnterior', label: '¿Trabajaste con contrato en otra empresa?', type: 'select', values: ['Sí', 'No'], full: true, hint: 'Si respondes «Sí», debes traer el finiquito de tu último trabajo. Si es tu primer trabajo, responde «No».' },
    { key: 'cargasFamiliares', label: '¿Quieres tramitar cargas familiares (hijos, cónyuge u otros)?', type: 'select', values: ['Sí', 'No'], full: true },
    { key: 'numeroCargas', label: '¿Cuántas cargas?', type: 'select', values: ['1', '2', '3', '4', '5', '6', '7', '8'], when: function () { return draft.cargasFamiliares === 'Sí'; } },
    { section: '9. Tallas de ropa de trabajo y zapato' },
    { key: 'tallaRopa', label: 'Polera', type: 'select', list: 'tallas' },
    { key: 'tallaChaqueta', label: 'Chaqueta', type: 'select', list: 'tallas' },
    { key: 'tallaPantalon', label: 'Pantalón', type: 'select', list: 'tallasPantalon' },
    { key: 'tallaCalzado', label: 'Zapato', type: 'select', list: 'tallasCalzado' },
    { key: 'tallaPrimeraCapa', label: 'Primera capa', type: 'select', list: 'tallas' },
    { key: 'estatura', label: 'Estatura en cm (voluntario)', type: 'number', optional: true },
    { key: 'peso', label: 'Peso en kg (voluntario)', type: 'number', optional: true }
  ];

  function isForeign() { return !/^\s*chilen[oa]\s*$/i.test(draft.nacionalidad || ''); }
  function licenseList() { return Array.isArray(draft.licencias) ? draft.licencias : []; }
  function hasLicense() { return licenseList().some(function (v) { return v !== 'No posee'; }); }
  function visible(f) {
    if (f.foreign && !isForeign()) return false;
    if (typeof f.when === 'function' && !f.when()) return false;
    return true;
  }

  function checksInput(f) {
    var box = el('div', { class: 'ficha-checks' });
    (options[f.list] || []).forEach(function (v) {
      var row = el('label', { class: 'ficha-check' });
      var input = el('input', { type: 'checkbox', value: v });
      input.checked = licenseList().indexOf(v) >= 0;
      input.addEventListener('change', function () {
        var list = licenseList().filter(function (x) { return x !== v; });
        if (input.checked) {
          // «No posee» no se mezcla con una clase: marcar uno desmarca el otro.
          list = v === 'No posee' ? ['No posee'] : list.filter(function (x) { return x !== 'No posee'; }).concat([v]);
        }
        draft.licencias = list;
        Array.prototype.forEach.call(box.querySelectorAll('input'), function (other) { other.checked = list.indexOf(other.value) >= 0; });
        sync();
      });
      row.appendChild(input);
      row.appendChild(document.createTextNode(v));
      box.appendChild(row);
    });
    return box;
  }

  function renderForm(errorText) {
    app.innerHTML = '';
    app.appendChild(header());
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('p', { class: 'subtitle', text: 'Completa tus datos. Con ellos RR.HH. prepara tu contrato y pide tu ropa de trabajo. Todos los campos son obligatorios, salvo los que dicen «si tienes» o «voluntario». Al final revisas todo antes de enviar.' }));
    var grid = null;
    FIELDS.forEach(function (f, index) {
      if (f.section) {
        body.appendChild(el('h2', { class: 'ficha-section', text: f.section }));
        grid = el('div', { class: 'ficha-grid' });
        body.appendChild(grid);
        return;
      }
      if (f.note) { grid.appendChild(el('p', { class: 'full ficha-hint', text: f.note })); return; }
      var label = el('label', { class: f.full ? 'full' : '', 'data-field': String(index) });
      label.appendChild(document.createTextNode(f.label));
      if (f.type === 'checks') {
        label.appendChild(checksInput(f));
      } else {
        var input;
        if (f.type === 'select') {
          input = el('select', {});
          input.appendChild(el('option', { value: '', text: 'Elige' }));
          (f.values || options[f.list] || []).forEach(function (v) { input.appendChild(el('option', { value: v, text: v })); });
        } else {
          input = el('input', { type: f.type });
          if (f.placeholder) input.setAttribute('placeholder', f.placeholder);
          if (f.type === 'number') input.setAttribute('inputmode', 'numeric');
        }
        input.value = draft[f.key] !== undefined ? draft[f.key] : (f.value || '');
        draft[f.key] = input.value;
        input.addEventListener('input', function () { draft[f.key] = input.value; sync(); });
        input.addEventListener('change', function () { draft[f.key] = input.value; sync(); });
        label.appendChild(input);
      }
      if (f.hint) label.appendChild(el('small', { class: 'ficha-hint', text: f.hint }));
      grid.appendChild(label);
    });

    var msg = el('div', { class: 'message error' });
    msg.hidden = !errorText;
    if (errorText) msg.textContent = errorText;
    body.appendChild(msg);
    var actions = el('div', { class: 'ficha-actions' });
    var next = el('button', { type: 'button', text: 'Revisar antes de enviar' });
    next.addEventListener('click', function () {
      var missing = FIELDS.filter(function (f) {
        if (!f.key || f.optional || !visible(f)) return false;
        if (f.type === 'checks') return licenseList().length === 0;
        return !String(draft[f.key] || '').trim();
      });
      if (missing.length > 0) { renderForm('Falta: ' + missing.map(function (f) { return f.label; }).join(', ') + '.'); window.scrollTo(0, document.body.scrollHeight); return; }
      renderReview();
    });
    actions.appendChild(next);
    body.appendChild(actions);
    app.appendChild(body);
    sync();
  }

  function sync() {
    FIELDS.forEach(function (f, index) {
      var node = app.querySelector('[data-field="' + index + '"]');
      if (node) node.hidden = !visible(f);
    });
  }

  function healthAnswer(option, detail) {
    return option === SI_TIENE ? String(detail || '').trim() : String(option || '');
  }

  function payload() {
    var p = {};
    FIELDS.forEach(function (f) { if (f.key && f.type !== 'checks') p[f.key] = visible(f) ? String(draft[f.key] || '').trim() : ''; });
    p.rut = p.rut.replace(/[^0-9kK]/g, '').toUpperCase();
    p.salud = draft.saludTipo === 'Isapre' ? 'Isapre ' + String(draft.isapre || '').trim() : 'Fonasa';
    p.enfermedades = healthAnswer(draft.enfermedadesOpcion, draft.enfermedadesDetalle);
    p.alergias = healthAnswer(draft.alergiasOpcion, draft.alergiasDetalle);
    p.licencias = licenseList().slice();
    if (p.cargasFamiliares !== 'Sí') p.numeroCargas = '0';
    ['saludTipo', 'isapre', 'enfermedadesOpcion', 'enfermedadesDetalle', 'alergiasOpcion', 'alergiasDetalle'].forEach(function (k) { delete p[k]; });
    p.flags = { empleoAnterior: draft.empleoAnterior === 'Sí', cargasFamiliares: draft.cargasFamiliares === 'Sí' };
    delete p.empleoAnterior; delete p.cargasFamiliares;
    return p;
  }

  /** Lo que se ve en la revisión: etiqueta y valor, en el orden del formulario. */
  function reviewRows() {
    var p = payload();
    var rows = [];
    FIELDS.forEach(function (f) {
      if (!f.key || !visible(f)) return;
      if (f.key === 'isapre' || /Opcion$|Detalle$/.test(f.key)) return;
      var value;
      if (f.key === 'saludTipo') { rows.push(['Salud', p.salud]); return; }
      if (f.type === 'checks') value = p.licencias.join(', ');
      else if (f.key === 'empleoAnterior' || f.key === 'cargasFamiliares') value = draft[f.key];
      else value = p[f.key];
      if (f.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value || '')) value = value.split('-').reverse().join('-');
      rows.push([f.label, value || '—']);
    });
    rows.push(['Enfermedades', p.enfermedades]);
    rows.push(['Alergias', p.alergias]);
    return rows;
  }

  function renderReview(errorText) {
    app.innerHTML = '';
    app.appendChild(header());
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Revisa tus datos' }));
    body.appendChild(el('p', { class: 'subtitle', text: 'Si algo está mal, vuelve y corrígelo.' }));
    var table = el('table', { class: 'ficha-summary' });
    reviewRows().forEach(function (row) {
      var tr = el('tr', {});
      tr.appendChild(el('th', { text: row[0] }));
      tr.appendChild(el('td', { text: row[1] }));
      table.appendChild(tr);
    });
    body.appendChild(table);
    var row = el('label', { class: 'ficha-check' });
    var box = el('input', { type: 'checkbox' });
    row.appendChild(box);
    row.appendChild(document.createTextNode(options.declaracion));
    body.appendChild(row);
    var msg = el('div', { class: 'message error' });
    msg.hidden = !errorText;
    if (errorText) msg.textContent = errorText;
    body.appendChild(msg);
    var actions = el('div', { class: 'ficha-actions' });
    var back = el('button', { type: 'button', class: 'secondary-button', text: 'Volver y corregir' });
    back.addEventListener('click', function () { renderForm(); });
    var send = el('button', { type: 'button', text: 'Enviar mi ficha' });
    send.addEventListener('click', function () {
      if (!box.checked) { msg.textContent = 'Para enviar debes aceptar la declaración.'; msg.hidden = false; return; }
      send.disabled = true;
      send.textContent = 'Enviando…';
      var data = payload();
      data.declaracion = true;
      post('submit', { token: token, ficha: data }).then(function (r) {
        if (r.ok) { renderDone(r.message); return; }
        renderReview(r.message || 'No se pudo enviar.');
      });
    });
    actions.appendChild(back);
    actions.appendChild(send);
    body.appendChild(actions);
    app.appendChild(body);
  }

  function renderDone(text) {
    try { sessionStorage.removeItem(STORE); } catch (e) { /* nada */ }
    app.innerHTML = '';
    app.appendChild(header());
    var box = el('div', { class: 'submission-receipt' });
    box.appendChild(el('div', { class: 'submission-receipt-icon', text: '✓' }));
    box.appendChild(el('h2', { text: 'Ficha enviada' }));
    box.appendChild(el('p', { class: 'subtitle', text: text }));
    app.appendChild(box);
  }

  token = extractToken();
  if (!token) { renderInvalid(); return; }
  post('resolve', { token: token }).then(function (r) {
    if (!r.ok) { try { sessionStorage.removeItem(STORE); } catch (e) { /* nada */ } renderInvalid(r.message); return; }
    options = r.opciones;
    cargo = r.cargo || '';
    renderForm();
  });
})();
