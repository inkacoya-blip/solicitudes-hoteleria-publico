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

  var FIELDS = [
    { section: '1. Tus datos' },
    { key: 'nombres', label: 'Nombres', type: 'text' },
    { key: 'apellidos', label: 'Apellidos', type: 'text' },
    { key: 'rut', label: 'RUT', type: 'text', placeholder: 'Ej. 12.345.678-9' },
    { key: 'nacionalidad', label: 'Nacionalidad', type: 'text', value: 'Chilena' },
    { key: 'fechaNacimiento', label: 'Fecha de nacimiento', type: 'date' },
    { key: 'estadoCivil', label: 'Estado civil', type: 'select', list: 'estadosCiviles' },
    { key: 'domicilio', label: 'Domicilio (calle y número)', type: 'text', full: true },
    { key: 'comuna', label: 'Comuna', type: 'text' },
    { key: 'telefono', label: 'Teléfono', type: 'tel', placeholder: '+56 9 1234 5678' },
    { key: 'correo', label: 'Correo personal (opcional)', type: 'email', full: true },
    { key: 'permisoTipo', label: 'Permiso de residencia o de trabajo', type: 'text', foreign: true, placeholder: 'Ej. Residencia temporal' },
    { key: 'permisoVence', label: 'Vence el permiso', type: 'date', foreign: true },
    { section: '2. Contacto de emergencia' },
    { key: 'contactoEmergencia', label: 'Nombre y parentesco', type: 'text', placeholder: 'Ej. María Soto (madre)' },
    { key: 'telefonoEmergencia', label: 'Teléfono', type: 'tel' },
    { section: '3. Previsión' },
    { key: 'afp', label: 'AFP', type: 'select', list: 'afps' },
    { key: 'saludTipo', label: 'Salud', type: 'select', values: ['Fonasa', 'Isapre'] },
    { key: 'isapre', label: 'Isapre y plan', type: 'text', isapre: true, placeholder: 'Ej. Colmena plan 123' },
    { section: '4. Cuenta para el pago del sueldo (opcional)' },
    { key: 'banco', label: 'Banco', type: 'text', placeholder: 'Ej. BancoEstado' },
    { key: 'tipoCuenta', label: 'Tipo de cuenta', type: 'select', list: 'tiposCuenta', optional: true },
    { key: 'numeroCuenta', label: 'Número de cuenta', type: 'text', full: true },
    { section: '5. Tallas de ropa de trabajo y zapato' },
    { key: 'tallaRopa', label: 'Polera', type: 'select', list: 'tallas' },
    { key: 'tallaChaqueta', label: 'Chaqueta', type: 'select', list: 'tallas' },
    { key: 'tallaPantalon', label: 'Pantalón', type: 'select', list: 'tallasPantalon' },
    { key: 'tallaCalzado', label: 'Zapato', type: 'select', list: 'tallasCalzado' },
    { key: 'tallaPrimeraCapa', label: 'Primera capa', type: 'select', list: 'tallas' }
  ];

  function isForeign() { return !/^\s*chilen[oa]\s*$/i.test(draft.nacionalidad || ''); }

  function renderForm(errorText) {
    app.innerHTML = '';
    app.appendChild(header());
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('p', { class: 'subtitle', text: 'Completa tus datos. Con ellos RR.HH. prepara tu contrato y pide tu ropa de trabajo. Al final revisas todo antes de enviar.' }));
    var grid = null;
    FIELDS.forEach(function (f) {
      if (f.section) {
        body.appendChild(el('h2', { class: 'ficha-section', text: f.section }));
        grid = el('div', { class: 'ficha-grid' });
        body.appendChild(grid);
        return;
      }
      var label = el('label', { class: f.full ? 'full' : '' });
      label.appendChild(document.createTextNode(f.label));
      var input;
      if (f.type === 'select') {
        input = el('select', {});
        input.appendChild(el('option', { value: '', text: f.optional ? '—' : 'Elige' }));
        (f.values || options[f.list] || []).forEach(function (v) { input.appendChild(el('option', { value: v, text: v })); });
      } else {
        input = el('input', { type: f.type });
        if (f.placeholder) input.setAttribute('placeholder', f.placeholder);
      }
      input.value = draft[f.key] !== undefined ? draft[f.key] : (f.value || '');
      draft[f.key] = input.value;
      input.addEventListener('input', function () { draft[f.key] = input.value; sync(); });
      input.addEventListener('change', function () { draft[f.key] = input.value; sync(); });
      label.appendChild(input);
      if (f.foreign) label.setAttribute('data-foreign', '1');
      if (f.isapre) label.setAttribute('data-isapre', '1');
      grid.appendChild(label);
    });

    body.appendChild(el('h2', { class: 'ficha-section', text: '6. Preguntas' }));
    draft.flags = draft.flags || {};
    Object.keys(options.preguntas).forEach(function (key) {
      var row = el('label', { class: 'ficha-check' });
      var box = el('input', { type: 'checkbox' });
      box.checked = draft.flags[key] === true;
      box.addEventListener('change', function () { draft.flags[key] = box.checked; });
      row.appendChild(box);
      row.appendChild(document.createTextNode(options.preguntas[key] + ' (marca solo si es «sí»)'));
      body.appendChild(row);
    });

    var msg = el('div', { class: 'message error' });
    msg.hidden = !errorText;
    if (errorText) msg.textContent = errorText;
    body.appendChild(msg);
    var actions = el('div', { class: 'ficha-actions' });
    var next = el('button', { type: 'button', text: 'Revisar antes de enviar' });
    next.addEventListener('click', function () {
      var missing = FIELDS.filter(function (f) {
        if (!f.key || f.optional || f.key === 'correo' || f.key === 'banco' || f.key === 'numeroCuenta' || f.key === 'permisoVence') return false;
        if (f.foreign && !isForeign()) return false;
        if (f.isapre && draft.saludTipo !== 'Isapre') return false;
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
    var foreign = isForeign();
    Array.prototype.forEach.call(app.querySelectorAll('[data-foreign]'), function (n) { n.hidden = !foreign; });
    Array.prototype.forEach.call(app.querySelectorAll('[data-isapre]'), function (n) { n.hidden = draft.saludTipo !== 'Isapre'; });
  }

  function payload() {
    var p = {};
    FIELDS.forEach(function (f) { if (f.key) p[f.key] = String(draft[f.key] || '').trim(); });
    p.salud = draft.saludTipo === 'Isapre' ? 'Isapre ' + String(draft.isapre || '').trim() : 'Fonasa';
    delete p.saludTipo; delete p.isapre;
    if (!isForeign()) { p.permisoTipo = ''; p.permisoVence = ''; }
    p.flags = draft.flags || {};
    return p;
  }

  function renderReview(errorText) {
    app.innerHTML = '';
    app.appendChild(header());
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Revisa tus datos' }));
    body.appendChild(el('p', { class: 'subtitle', text: 'Si algo está mal, vuelve y corrígelo.' }));
    var table = el('table', { class: 'ficha-summary' });
    var p = payload();
    FIELDS.forEach(function (f) {
      if (!f.key || f.key === 'saludTipo' || f.key === 'isapre') return;
      if (f.foreign && !isForeign()) return;
      var tr = el('tr', {});
      tr.appendChild(el('th', { text: f.label }));
      var shown = f.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(p[f.key] || '') ? p[f.key].split('-').reverse().join('-') : p[f.key];
      tr.appendChild(el('td', { text: shown || '—' }));
      table.appendChild(tr);
      if (f.key === 'afp') {
        var tr2 = el('tr', {});
        tr2.appendChild(el('th', { text: 'Salud' }));
        tr2.appendChild(el('td', { text: p.salud }));
        table.appendChild(tr2);
      }
    });
    Object.keys(options.preguntas).forEach(function (key) {
      var tr = el('tr', {});
      tr.appendChild(el('th', { text: options.preguntas[key] }));
      tr.appendChild(el('td', { text: p.flags[key] ? 'Sí' : 'No' }));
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
