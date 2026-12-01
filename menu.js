(function () {
  'use strict';

  var app = document.getElementById('app');
  var API = '/api/menu/';
  var ISSUE_MESSAGE = 'No fue posible conectar. Revisa tu señal e inténtalo de nuevo.';

  /**
   * Mismo patrón que las otras páginas: el token viaja en el fragmento (#/m/<token>), nunca llega al
   * servidor por URL ni queda en registros de acceso, y se borra de la barra de direcciones de inmediato.
   */
  function extractToken() {
    var match = /^#\/m\/(.+)$/.exec(window.location.hash);
    var token = match ? decodeURIComponent(match[1]) : null;
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    // El QR es el mismo para todos y se pega en el casino: se recuerda en el teléfono para poder abrir la página
    // como una app desde la pantalla de inicio sin volver a escanear.
    try {
      if (token) window.localStorage.setItem('menuToken', token);
      else token = window.localStorage.getItem('menuToken');
    } catch (e) { /* sin almacenamiento: solo funciona escaneando */ }
    return token;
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
    return fetch(API + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (response) { return response.json(); });
  }

  function say(box, text, type) {
    box.textContent = text;
    box.className = 'message ' + type;
    box.hidden = !text;
  }

  function header(empresa) {
    var h = el('header', { class: 'brand-header' });
    h.appendChild(el('img', { class: 'brand-logo', src: 'assets/logo-inka-coya.png', alt: 'Inka Coya Hotelería' }));
    var block = el('div', {});
    block.appendChild(el('h1', { text: 'Elige tu menú' }));
    if (empresa) block.appendChild(el('p', { class: 'modalidad', text: empresa }));
    h.appendChild(block);
    return h;
  }

  function dayLabel(fecha) {
    var parts = fecha.split('-').map(Number);
    var date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
    var text = date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  var PRIVACY = 'Usamos tu RUT y lo que eliges solo para saber cuántas comidas preparar. Se borra a los 30 días. Si prefieres no usar esta página, avisa a tu supervisor: igual tendrás tu comida.';

  function renderInvalid() {
    app.innerHTML = '';
    app.appendChild(header(''));
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Enlace no válido' }));
    body.appendChild(el('p', { class: 'subtitle', text: 'Este enlace no está disponible. Pide uno nuevo a tu supervisor.' }));
    app.appendChild(body);
  }

  // ---------- Paso 1: RUT ----------
  function renderRut(token, info) {
    app.innerHTML = '';
    app.appendChild(header(info.empresa));
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('p', { class: 'subtitle', text: 'Escribe tu RUT para elegir qué comes cada día. Elige hasta las ' + info.horaCorte + ' del mismo día y una sola vez: lo elegido no se cambia.' }));
    var form = el('form', {});
    form.appendChild(el('label', { text: 'Tu RUT', for: 'rut' }));
    var rut = el('input', { type: 'text', id: 'rut', name: 'rut', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', maxlength: '14', placeholder: '12345678-9', required: 'required' });
    form.appendChild(rut);
    var submit = el('button', { type: 'submit', text: 'Continuar' });
    form.appendChild(submit);
    var box = el('div', { class: 'message', hidden: 'hidden' });
    form.appendChild(box);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit.disabled = true;
      submit.textContent = 'Buscando…';
      say(box, '', 'error');
      post('lookup', { token: token, rut: rut.value.trim() })
        .then(function (data) {
          if (data.ok && data.escoger) { renderPickCompany(token, info, rut.value.trim(), data); return; }
          if (data.ok) { renderChoices(token, info, rut.value.trim(), data); return; }
          say(box, data.message || 'No fue posible continuar.', 'error');
          submit.disabled = false;
          submit.textContent = 'Continuar';
        })
        .catch(function () {
          say(box, ISSUE_MESSAGE, 'error');
          submit.disabled = false;
          submit.textContent = 'Continuar';
        });
    });
    body.appendChild(form);
    body.appendChild(el('p', { class: 'menu-privacy', text: PRIVACY }));
    app.appendChild(body);
  }

  // ---------- Paso 1b: misma persona en más de una empresa ----------
  function renderPickCompany(token, info, rutText, data) {
    app.innerHTML = '';
    app.appendChild(header(''));
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Hola, ' + (data.nombre ? data.nombre.charAt(0) + data.nombre.slice(1).toLowerCase() : '') }));
    body.appendChild(el('p', { class: 'subtitle', text: 'Apareces en más de una empresa. ¿Para cuál vas a elegir tu menú?' }));
    var box = el('div', { class: 'message', hidden: 'hidden' });
    body.appendChild(box);
    data.escoger.forEach(function (option) {
      var button = el('button', { type: 'button', text: option.etiqueta || 'Empresa' });
      button.addEventListener('click', function () {
        button.disabled = true;
        post('lookup', { token: token, rut: rutText, contratoId: option.contratoId })
          .then(function (fresh) {
            if (fresh.ok && fresh.dias) renderChoices(token, info, rutText, fresh);
            else { say(box, fresh.message || 'No fue posible continuar.', 'error'); button.disabled = false; }
          })
          .catch(function () { say(box, ISSUE_MESSAGE, 'error'); button.disabled = false; });
      });
      body.appendChild(button);
    });
    var other = el('button', { type: 'button', class: 'secondary-button', text: 'No soy yo / cambiar RUT' });
    other.addEventListener('click', function () { renderRut(token, info); });
    body.appendChild(other);
    app.appendChild(body);
  }

  // ---------- Paso 2: elegir ----------
  function renderChoices(token, info, rutText, data, doneMessage) {
    app.innerHTML = '';
    app.appendChild(header(data.empresa || info.empresa));
    var body = el('div', { class: 'form-body' });
    body.appendChild(el('h1', { text: 'Hola, ' + (data.nombre ? data.nombre.charAt(0) + data.nombre.slice(1).toLowerCase() : '') }));
    body.appendChild(el('p', { class: 'menu-note', text: 'Elige para cada día. Si no eliges, se te prepara el menú Normal. Puedes elegir hasta las ' + data.horaCorte + ' del mismo día, y una sola vez: lo que elijas no se puede cambiar.' }));

    var message = el('div', { class: 'message', hidden: 'hidden' });
    if (doneMessage) say(message, doneMessage, 'success');
    body.appendChild(message);

    var selects = [];
    if (data.dias.length === 0) body.appendChild(el('p', { class: 'subtitle', text: 'No hay días para elegir por ahora.' }));

    data.dias.forEach(function (day) {
      var card = el('section', { class: 'menu-day' });
      card.appendChild(el('h2', { text: dayLabel(day.fecha) }));
      day.comidas.forEach(function (meal) {
        var wrap = el('div', { class: 'menu-meal' });
        var id = 'sel-' + day.fecha + '-' + meal.comida;
        wrap.appendChild(el('label', { text: meal.comida, for: id }));
        var select = el('select', { id: id });
        meal.opciones.forEach(function (option) { select.appendChild(el('option', { value: option, text: option })); });
        var initial = meal.actual || 'Normal';
        if (meal.opciones.length === 1 || meal.bloqueada) select.setAttribute('disabled', 'disabled');
        select.value = initial;
        select.setAttribute('data-initial', initial);
        select.setAttribute('data-had', meal.actual ? '1' : '');
        select.setAttribute('data-fecha', day.fecha);
        select.setAttribute('data-comida', meal.comida);
        selects.push(select);
        wrap.appendChild(select);
        var warn = el('p', { class: 'menu-warn', text: 'La solicitud de tu empresa para este día aún no ha sido cargada. Comunícate con tu supervisor.' });
        warn.hidden = true;
        var text = el('p', { class: 'menu-text' });
        function refreshText() {
          var value = select.value;
          text.textContent = value === 'Hipocalórico' ? (meal.menuHipo || '') : value === 'Normal' ? (meal.menuNormal || '') : '';
          text.hidden = !text.textContent;
          select.className = value !== initial ? 'menu-changed' : '';
          // Solo importa si quiere hipocalórico: sin la solicitud de su empresa, el supervisor no puede dejarlo.
          warn.hidden = !(meal.sinSolicitud && value === 'Hipocalórico');
        }
        select.addEventListener('change', refreshText);
        refreshText();
        wrap.appendChild(text);
        if (meal.bloqueada) wrap.appendChild(el('p', { class: 'menu-text', text: '✓ Ya elegiste: ' + (meal.actual || 'Normal') + '. No se puede cambiar.' }));
        wrap.appendChild(warn);
        card.appendChild(wrap);
      });
      body.appendChild(card);
    });

    var sticky = el('div', { class: 'menu-sticky' });
    var save = el('button', { type: 'button', text: 'Guardar mis elecciones' });
    save.style.marginTop = '0';
    save.addEventListener('click', function () {
      var changes = selects.filter(function (s) { return s.value !== s.getAttribute('data-initial'); }).map(function (s) {
        return { fecha: s.getAttribute('data-fecha'), comida: s.getAttribute('data-comida'), opcion: s.value };
      });
      if (changes.length === 0) { say(message, 'No cambiaste nada. Si no eliges, se te prepara el menú Normal.', 'success'); window.scrollTo(0, 0); return; }
      save.disabled = true;
      save.textContent = 'Guardando…';
      post('save', { token: token, rut: rutText, contratoId: data.contratoId, elecciones: changes })
        .then(function (result) {
          if (!result.ok) {
            say(message, result.message || 'No fue posible guardar.', 'error');
            save.disabled = false;
            save.textContent = 'Guardar mis elecciones';
            window.scrollTo(0, 0);
            return null;
          }
          // Se vuelve a leer: lo que se ve es lo que quedó guardado.
          return post('lookup', { token: token, rut: rutText, contratoId: data.contratoId }).then(function (fresh) {
            if (fresh.ok) renderChoices(token, info, rutText, fresh, '¡Listo! Guardamos tus elecciones.' + (result.message ? ' ' + result.message : ''));
            else { say(message, 'Guardado. ' + (fresh.message || ''), 'success'); save.disabled = false; save.textContent = 'Guardar mis elecciones'; }
            window.scrollTo(0, 0);
          });
        })
        .catch(function () {
          say(message, ISSUE_MESSAGE, 'error');
          save.disabled = false;
          save.textContent = 'Guardar mis elecciones';
          window.scrollTo(0, 0);
        });
    });
    sticky.appendChild(save);
    body.appendChild(sticky);

    var other = el('button', { type: 'button', class: 'secondary-button', text: 'No soy yo / cambiar RUT' });
    other.addEventListener('click', function () { renderRut(token, info); });
    body.appendChild(other);
    body.appendChild(el('p', { class: 'menu-privacy', text: PRIVACY }));
    app.appendChild(body);
    if (!doneMessage) window.scrollTo(0, 0);
  }

  var token = extractToken();
  if (!token) { renderInvalid(); return; }
  post('resolve', { token: token })
    .then(function (info) { if (info.ok) renderRut(token, info); else renderInvalid(); })
    .catch(function () {
      app.innerHTML = '';
      app.appendChild(el('p', { text: ISSUE_MESSAGE }));
    });
}());
