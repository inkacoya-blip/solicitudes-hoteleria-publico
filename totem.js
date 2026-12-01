(function () {
  'use strict';

  var API = '/api/totem/';
  var MEALS = ['Desayuno', 'Almuerzo', 'Cena'];
  var ERROR_MS = 8000;
  var DONE_MS = 5000;
  var CHOOSE_MS = 25000;
  var MANUAL_MS = 5 * 60 * 1000;

  var els = {
    clock: document.getElementById('clock'),
    meals: document.getElementById('meals'),
    form: document.getElementById('scan-form'),
    scan: document.getElementById('scan'),
    result: document.getElementById('result'),
    menu: document.getElementById('menu'),
    voucher: document.getElementById('voucher')
  };

  var token = null;
  var autoMeal = 'Almuerzo';
  var menus = {};
  var horarios = null;
  var manualMeal = null;
  var manualUntil = 0;
  var busy = false;
  var resetTimer = null;
  var idleTimer = null;

  /** Llave del tótem: viaja en el fragmento (#/t/<llave>), se borra de la barra y queda guardada en la tablet. */
  function extractToken() {
    var match = /^#\/t\/(.+)$/.exec(window.location.hash);
    var value = match ? decodeURIComponent(match[1]) : null;
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    try {
      if (value) window.localStorage.setItem('totemKey', value);
      else value = window.localStorage.getItem('totemKey');
    } catch (e) { /* sin almacenamiento: hay que abrir siempre con el enlace completo */ }
    return value;
  }

  function post(action, body) {
    return fetch(API + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (response) { return response.json(); });
  }

  function manualMealNow() {
    if (manualMeal && Date.now() < manualUntil) return manualMeal;
    manualMeal = null;
    return '';
  }

  function currentMeal() {
    return manualMealNow() || autoMeal;
  }

  function focusScan() { try { els.scan.focus(); } catch (e) { /* nada */ } }

  /** Menú del día de la comida elegida (normal e hipocalórico), como lo muestra el tótem actual. */
  function renderMenu(meal) {
    var text = menus[meal];
    els.menu.innerHTML = '';
    els.menu.hidden = !text;
    if (!text) return;
    var title = document.createElement('h2');
    title.textContent = 'Menú del día · ' + meal;
    els.menu.appendChild(title);
    var cols = document.createElement('div');
    cols.className = 'cols';
    [['Menú normal', text.normal], ['Menú hipocalórico', text.hipo]].forEach(function (pair) {
      if (!pair[1]) return;
      var col = document.createElement('div');
      col.className = 'col';
      var head = document.createElement('strong');
      head.textContent = pair[0];
      var body = document.createElement('span');
      body.textContent = pair[1];
      col.appendChild(head);
      col.appendChild(body);
      cols.appendChild(col);
    });
    els.menu.appendChild(cols);
  }

  function renderMeals() {
    var now = currentMeal();
    renderMenu(now);
    els.meals.innerHTML = '';
    MEALS.forEach(function (meal) {
      var node = document.createElement('button');
      node.type = 'button';
      node.textContent = meal;
      if (meal === manualMealNow()) node.className = 'on';
      node.addEventListener('click', function () {
        manualMeal = meal === manualMeal ? null : meal;
        manualUntil = Date.now() + MANUAL_MS;
        renderMeals();
        focusScan();
      });
      els.meals.appendChild(node);
    });
  }

  function tick() {
    els.clock.textContent = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  }

  function show(kind, nodes, autoResetMs) {
    if (resetTimer) { window.clearTimeout(resetTimer); resetTimer = null; }
    els.result.className = 'result ' + kind;
    els.result.innerHTML = '';
    nodes.forEach(function (node) { els.result.appendChild(node); });
    if (autoResetMs) resetTimer = window.setTimeout(showIdle, autoResetMs);
  }

  function p(cls, text) {
    var node = document.createElement('p');
    node.className = cls;
    node.textContent = text;
    return node;
  }

  function btn(label, primary, onClick) {
    var node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    if (primary) node.className = 'primary';
    node.addEventListener('click', onClick);
    return node;
  }

  function actions(list) {
    var box = document.createElement('div');
    box.className = 'actions';
    list.forEach(function (item) { box.appendChild(item); });
    return box;
  }

  function showIdle() {
    show('idle', [p('big', 'Pasa tu carnet')], 0);
    focusScan();
  }

  function showError(message) {
    show('err', [p('big', message)], ERROR_MS);
  }

  var hint = document.getElementById('meals-hint');
  if (hint) hint.textContent = 'La comida se elige sola según el horario de la empresa. Toca una solo para forzarla (5 minutos).';

  /** Imprime el voucher con el formato de siempre: nombre, empresa, RUT, tipo, comida y fecha/hora. */
  function printVoucher(v) {
    els.voucher.innerHTML = '';
    function row(cls, text) {
      var node = document.createElement('div');
      node.className = cls;
      node.textContent = text;
      els.voucher.appendChild(node);
    }
    row('v-name', v.nombre);
    row('v-row', 'Empresa: ' + v.empresa);
    row('v-row', 'RUT: ' + v.rut);
    row('v-row', 'Tipo: ' + v.comida);
    row('v-comida', 'Comida: ' + (v.opcion === 'Hipocalórico' ? 'HIPOCALÓRICO' : v.opcion === 'Reforzado' ? 'REFORZADO' : 'Normal'));
    row('v-row', 'Fecha/Hora: ' + v.fechaHora);
    row('v-cut', '');
    window.print();
  }

  /** La cena de hoy se elige aquí hasta las 10:00 (el servidor lo controla); la nueva reemplaza a la anterior. Solo la cena. */
  function dinnerChoice(v, base) {
    var e = v.eleccion;
    if (!e) return [];
    if (!e.opciones) return [];
    var box = document.createElement('div');
    box.className = 'dinner';
    box.appendChild(p('line', (e.actual ? 'Tu cena de hoy: ' + e.actual + '. ¿Quieres cambiarla?' : '¿Cómo quieres tu CENA de hoy?') + ' Puedes cambiarla hasta las 10:00.'));
    var chosen = actions(e.opciones.map(function (opcion) {
      return btn(opcion === 'Hipocalórico' ? 'Hipocalórico' : 'Normal', true, function () {
        post('eleccion', { token: token, codigo: base.codigo, contratoId: e.contratoId || base.contratoId, opcion: opcion }).then(function (r) {
          if (r.ok) show('ok', [p('name', v.nombre), p('big', 'Cena ' + r.opcion + ' registrada')], DONE_MS);
          else show('err', [p('name', v.nombre), p('big', r.message || 'No se pudo registrar.')], ERROR_MS);
        }).catch(function () { showError('Sin conexión con el servidor. Revisa el internet de la tablet.'); });
      });
    }));
    box.appendChild(chosen);
    return [box];
  }

  function showVoucherDone(v, base) {
    var tag = document.createElement('span');
    tag.className = 'tag' + (v.opcion === 'Hipocalórico' ? ' hipo' : '');
    tag.textContent = v.opcion === 'Hipocalórico' ? 'HIPOCALÓRICO' : v.opcion === 'Reforzado' ? 'REFORZADO' : 'Normal';
    var nodes = [p('name', v.nombre), p('line', v.empresa + ' · ' + v.comida), tag, p('line', 'Retira tu voucher')].concat(dinnerChoice(v, base));
    show('ok', nodes, v.eleccion && v.eleccion.opciones ? CHOOSE_MS : DONE_MS);
  }

  function showChoose(v, base) {
    var nodes = [p('name', v.nombre), p('line', 'Figura en más de una empresa. ¿Cuál es?')];
    nodes.push(actions(v.escoger.map(function (o) {
      return btn(o.etiqueta || ('Contrato ' + o.contratoId), true, function () {
        send({ codigo: base.codigo, comida: base.comida, contratoId: o.contratoId });
      });
    })));
    show('warn', nodes, 0);
  }

  function showDuplicate(v, base) {
    var when = v.duplicado && v.duplicado.hora ? new Date(v.duplicado.hora).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '';
    // Un solo vale por persona y comida: no hay botón para imprimir otro.
    show('err', [
      p('name', v.nombre),
      p('big', 'YA RETIRÓ SU ' + v.comida.toUpperCase()),
      p('line', (when ? 'A las ' + when + ' · ' : '') + (v.duplicado.opcion || 'Normal') + '. No se imprime otro voucher.')
    ].concat(dinnerChoice(v, base)), v.eleccion && v.eleccion.opciones ? CHOOSE_MS : ERROR_MS);
  }

  function send(extra) {
    if (busy) return;
    busy = true;
    // La comida la decide el servidor según la hora y el horario de la empresa; solo se manda si el supervisor tocó una.
    var body = { token: token, codigo: extra.codigo };
    var forced = extra.comida || manualMealNow();
    if (forced) body.comida = forced;
    if (extra.contratoId) body.contratoId = extra.contratoId;
    show('idle', [p('big', 'Un momento…')], 0);
    post('vale', body).then(function (v) {
      busy = false;
      if (v.invalido) { showError('Este tótem no está autorizado. Avisa al administrador.'); return; }
      if (!v.ok) { showError(v.message || 'No fue posible. Inténtalo de nuevo.'); return; }
      if (v.escoger) { showChoose(v, body); return; }
      if (v.duplicado) { showDuplicate(v, body); return; }
      showVoucherDone(v, body);
      printVoucher(v);
    }).catch(function () {
      busy = false;
      showError('Sin conexión con el servidor. Revisa el internet de la tablet.');
    });
  }

  function submitScan() {
    if (idleTimer) { window.clearTimeout(idleTimer); idleTimer = null; }
    var code = els.scan.value.trim();
    els.scan.value = '';
    if (!code) return;
    send({ codigo: code });
  }

  els.form.addEventListener('submit', function (event) { event.preventDefault(); submitScan(); });
  // Si la pistola no manda Enter al final, el QR (enlace largo) se envía solo tras una breve pausa.
  els.scan.addEventListener('input', function () {
    if (idleTimer) window.clearTimeout(idleTimer);
    var value = els.scan.value;
    if (/RUN|http/i.test(value) && value.length >= 30) idleTimer = window.setTimeout(submitScan, 900);
  });
  document.addEventListener('click', function (event) { if (!event.target.closest('button')) focusScan(); });
  window.setInterval(function () { if (document.activeElement && document.activeElement.tagName !== 'BUTTON') focusScan(); }, 2000);

  function refreshMeal() {
    if (!token) return;
    post('resolve', { token: token }).then(function (info) {
      if (info.ok) { autoMeal = info.comida || autoMeal; menus = info.menus || {}; horarios = info.horarios || null; renderMeals(); }
      else if (info.invalido) showError('Este tótem no está autorizado. Abre el enlace que entrega el administrador.');
    }).catch(function () { /* se reintenta en un minuto */ });
  }

  token = extractToken();
  tick();
  renderMeals();
  if (!token) showError('Falta la llave del tótem. Abre el enlace que entrega el administrador.');
  else refreshMeal();
  window.setInterval(function () { tick(); renderMeals(); }, 15000);
  window.setInterval(refreshMeal, 60000);
  focusScan();
})();
