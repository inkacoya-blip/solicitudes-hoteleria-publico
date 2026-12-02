(function () {
  'use strict';

  var API = '/api/totem/';
  var MEALS = ['Desayuno', 'Almuerzo', 'Cena'];
  var ERROR_MS = 8000;
  var DONE_MS = 4000;
  var CHOOSE_MS = 25000;
  var DINNER_AUTO_MS = 10000;

  /**
   * Temas de temporada. Para agregar una fiesta basta una línea: desde/hasta como MM-DD (si «hasta» es menor que «desde»,
   * cruza el fin de año), saludo que se muestra abajo y efecto (nieve | confeti).
   */
  var THEMES = [
    { id: 'navidad', desde: '12-01', hasta: '12-26', saludo: 'Feliz Navidad', fx: 'nieve' },
    { id: 'ano-nuevo', desde: '12-27', hasta: '01-07', saludo: 'Feliz Año Nuevo', fx: 'confeti' }
  ];
  var CONFETI = ['#FFC107', '#FF7A1A', '#ffffff', '#ffd966'];

  var els = {
    clock: document.getElementById('clock'),
    meals: document.getElementById('meals'),
    form: document.getElementById('scan-form'),
    scan: document.getElementById('scan'),
    result: document.getElementById('result'),
    menu: document.getElementById('menu'),
    voucher: document.getElementById('voucher'),
    fx: document.getElementById('fx'),
    greeting: document.getElementById('greeting'),
    date: document.getElementById('date'),
    cenaq: document.getElementById('cena-q')
  };

  var token = null;
  var autoMeal = '';
  var menus = {};
  var horarios = null;
  var busy = false;
  var resetTimer = null;
  var idleTimer = null;
  var pending = null; // voucher que espera que la persona elija su cena antes de imprimirse
  var themeId = null;
  var picked = ''; // elección de cena con que se envió el carnet actual
  var preChoice = ''; // «No / Sí» tocado antes de pasar el carnet (solo en el desayuno): Normal | Hipocalórico

  /** Nombre de la instalación en el título. Hoy es Chiu-Chiu; cuando el servidor mande `titulo` para otra instalación, se usa ese. */
  var TITULO_DEFECTO = 'Tótem Casino Chiu-Chiu';
  function setTitulo(nombre) {
    var text = nombre ? String(nombre) : TITULO_DEFECTO;
    var node = document.getElementById('titulo-texto');
    if (node && node.textContent !== text) node.textContent = text;
    document.title = text + ' — Inka Coya Hotelería';
  }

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

  function focusScan() { try { els.scan.focus(); } catch (e) { /* nada */ } }

  // ---------- Horario y menú ----------

  /** Menú del día de la comida que toca (normal e hipocalórico). */
  function renderMenu(meal) {
    // En el desayuno se muestra el menú de la noche (ahí se decide la cena).
    var night = meal === 'Desayuno';
    var text = night ? menus.Cena : menus[meal];
    els.menu.innerHTML = '';
    els.menu.hidden = !text;
    if (!text) return;
    var title = document.createElement('h2');
    title.textContent = night || meal === 'Cena' ? 'Menú de la noche' : 'Menú del día';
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

  var CLOCHE = '<svg viewBox="0 0 64 48" aria-hidden="true"><path d="M20 8c-3-3 3-5 0-8M32 8c-3-3 3-5 0-8M44 8c-3-3 3-5 0-8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".8"/><path d="M6 40a26 26 0 0 1 52 0z" fill="#fff"/><rect x="2" y="40" width="60" height="6" rx="3" fill="#fff"/><circle cx="32" cy="14" r="3" fill="#fff"/></svg>';

  /** La comida que toca ahora, en un solo botón con su horario (no se toca: la decide el horario). Fuera de horario, muestra los tres. */
  function renderMeals() {
    renderMenu(autoMeal);
    els.meals.innerHTML = '';
    var node = document.createElement('div');
    if (autoMeal) {
      node.className = 'comida';
      var w = horarios && horarios[autoMeal];
      node.innerHTML = CLOCHE + '<span class="sep"></span><span><b></b><small></small></span>';
      node.querySelector('b').textContent = autoMeal;
      node.querySelector('small').textContent = w ? w.desde + '–' + w.hasta : '';
    } else {
      node.className = 'comida off';
      var lines = MEALS.map(function (meal) { var h = horarios && horarios[meal]; return h ? meal + ' ' + h.desde + '–' + h.hasta : ''; }).filter(Boolean).join(' · ');
      node.innerHTML = '<span><b>Sin servicio ahora</b><small></small></span>';
      node.querySelector('small').textContent = lines;
    }
    els.meals.appendChild(node);
    // La pregunta de la cena solo va en el desayuno.
    els.cenaq.hidden = autoMeal !== 'Desayuno';
    if (els.cenaq.hidden) preChoice = '';
    paintPreChoice();
  }

  function paintPreChoice() {
    Array.prototype.forEach.call(els.cenaq.querySelectorAll('button'), function (button) {
      button.className = button.getAttribute('data-op') === preChoice ? 'on' : '';
    });
  }

  /** Hora de 24 h de Chile («HH:MM»). */
  function tick() {
    els.clock.textContent = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' });
    if (els.date) els.date.textContent = new Date().toLocaleDateString('es-CL', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Santiago' }).replace(/[.]/g, '').split(' ').map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // ---------- Tema de temporada ----------

  function chileMonthDay() {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    var m = {};
    parts.forEach(function (part) { m[part.type] = part.value; });
    return m.month + '-' + m.day;
  }

  function currentTheme() {
    var md = chileMonthDay();
    for (var i = 0; i < THEMES.length; i++) {
      var t = THEMES[i];
      var inside = t.desde <= t.hasta ? (md >= t.desde && md <= t.hasta) : (md >= t.desde || md <= t.hasta);
      if (inside) return t;
    }
    return null;
  }

  function applyTheme() {
    var theme = currentTheme();
    var id = theme ? theme.id : '';
    els.greeting.textContent = theme ? theme.saludo : 'Buen provecho';
    document.body.setAttribute('data-tema', theme ? theme.id : '');
    if (id === themeId) return;
    themeId = id;
    els.fx.innerHTML = '';
    if (!theme) return;
    var count = 34;
    for (var i = 0; i < count; i++) {
      var node = document.createElement('span');
      node.className = 'p ' + theme.fx;
      var size = theme.fx === 'nieve' ? 14 + Math.random() * 20 : 6 + Math.random() * 6;
      node.style.left = (Math.random() * 98) + '%';
      if (theme.fx === 'nieve') { node.textContent = '\u2744'; node.style.fontSize = size + 'px'; }
      else { node.style.width = size + 'px'; node.style.height = (size * 1.6) + 'px'; }
      node.style.animationDuration = (6 + Math.random() * 8) + 's';
      node.style.animationDelay = (-Math.random() * 12) + 's';
      if (theme.fx === 'confeti') node.style.background = CONFETI[i % CONFETI.length];
      els.fx.appendChild(node);
    }
  }

  // ---------- Pantallas ----------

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

  function btn(label, cls, onClick) {
    var node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    if (cls) node.className = cls;
    node.addEventListener('click', onClick);
    return node;
  }

  function actions(list) {
    var box = document.createElement('div');
    box.className = 'actions';
    list.forEach(function (item) { box.appendChild(item); });
    return box;
  }

  /** Pantalla en espera: solo una línea chica; lo importante es el resultado de pasar el carnet. */
  function showIdle() {
    show('idle', [p('hint', 'Pasa el carnet por el lector')], 0);
    focusScan();
  }

  function showError(message) {
    show('err', [p('big', message)], ERROR_MS);
  }

  // ---------- Voucher (lo mínimo de papel) ----------

  function stampHora(stamp) { return String(stamp || '').slice(11, 16); }
  function stampFecha(stamp) {
    var d = String(stamp || '').slice(0, 10).split('-');
    return d.length === 3 ? d[2] + '-' + d[1] + '-' + d[0].slice(2) : '';
  }

  /**
   * Imprime el voucher en 3 o 4 líneas: nombre · empresa y RUT · comida con hora y fecha · (desayuno) cena elegida.
   * `cenaOpcion` solo viaja en el desayuno de quien tiene cena hipocalórica: queda escrito lo que eligió, para trazabilidad.
   */
  function printVoucher(v, cenaOpcion) {
    els.voucher.innerHTML = '';
    function row(cls, text) {
      var node = document.createElement('div');
      node.className = cls;
      node.textContent = text;
      els.voucher.appendChild(node);
    }
    var extra = v.opcion === 'Hipocalórico' ? ' · HIPOCALÓRICO' : v.opcion === 'Reforzado' ? ' · REFORZADO' : (v.puedeHipo ? ' · NORMAL' : '');
    row('v-name', v.nombre);
    row('v-sub', v.empresa + ' · ' + v.rut);
    row('v-main', v.comida.toUpperCase() + extra + '  ' + stampHora(v.fechaHora) + '  ' + stampFecha(v.fechaHora));
    if (v.comida === 'Desayuno' && cenaOpcion) row('v-cena', 'CENA: ' + cenaOpcion.toUpperCase());
    window.print();
  }

  function tagFor(opcion) {
    var tag = document.createElement('span');
    tag.className = 'tag' + (opcion === 'Hipocalórico' ? ' hipo' : '');
    tag.textContent = opcion === 'Hipocalórico' ? 'HIPOCALÓRICO' : opcion === 'Reforzado' ? 'REFORZADO' : 'Normal';
    return tag;
  }

  /** Voucher listo: se imprime y se muestra la confirmación. */
  function finishVoucher(v, cenaOpcion) {
    printVoucher(v, cenaOpcion);
    var nodes = [p('name', v.nombre), p('line', v.empresa + ' · ' + v.comida), tagFor(v.opcion)];
    if (v.comida === 'Desayuno' && cenaOpcion) nodes.push(p('line', 'Cena: ' + cenaOpcion));
    nodes.push(p('line', 'Retira tu voucher'));
    show('ok', nodes, DONE_MS);
  }

  /** Botones Normal / Hipocalórico de la cena (resalta la elección actual). */
  function dinnerButtons(e, onPick) {
    return actions(e.opciones.map(function (opcion) {
      return btn((e.actual === opcion ? '\u2714 ' : '') + (opcion === 'Hipocalórico' ? 'Sí' : 'No'), e.actual === opcion ? 'on' : '', function () { onPick(opcion); });
    }));
  }

  /**
   * Desayuno de alguien con cena hipocalórica, antes de las 10:00: primero elige la cena y recién ahí se imprime el voucher,
   * con la cena escrita. Si no toca nada en unos segundos, se imprime con la elección que ya tenía (o Normal).
   */
  function offerDinnerThenPrint(v, base) {
    var e = v.eleccion;
    var finished = false;
    var timer = null;
    function done(opcion) {
      if (finished) return;
      finished = true;
      if (timer) window.clearTimeout(timer);
      pending = null;
      finishVoucher(v, opcion);
    }
    function currentChoice() { return e.actual || (v.cena && v.cena.opcion) || 'Normal'; }
    pending = { flush: function () { done(currentChoice()); } };
    timer = window.setTimeout(function () { done(currentChoice()); }, DINNER_AUTO_MS);
    var box = document.createElement('div');
    box.className = 'dinner';
    box.appendChild(p('line', '¿Tu cena requiere hipocalórico?'));
    box.appendChild(dinnerButtons(e, function (opcion) {
      if (finished) return;
      post('eleccion', { token: token, codigo: base.codigo, contratoId: e.contratoId || base.contratoId, opcion: opcion })
        .then(function (r) { done(r && r.ok ? r.opcion : currentChoice()); })
        .catch(function () { done(currentChoice()); });
    }));
    box.appendChild(p('nota', 'Puedes cambiarla hasta las 10:00 volviendo a pasar tu carnet.'));
    show('ok', [p('name', v.nombre), p('line', v.empresa + ' · ' + v.comida), box], 0);
  }

  function showVoucherDone(v, base) {
    var e = v.comida === 'Desayuno' && v.eleccion && v.eleccion.opciones ? v.eleccion : null;
    // Si tocó No / Sí antes de pasar el carnet y le corresponde elegir, se usa esa elección y no se le pregunta de nuevo.
    if (e && picked && e.opciones.indexOf(picked) >= 0) {
      var chosen = picked;
      var fallback = e.actual || (v.cena && v.cena.opcion) || 'Normal';
      post('eleccion', { token: token, codigo: base.codigo, contratoId: e.contratoId || base.contratoId, opcion: chosen })
        .then(function (r) { finishVoucher(v, r && r.ok ? r.opcion : fallback); })
        .catch(function () { finishVoucher(v, fallback); });
      return;
    }
    if (e) { offerDinnerThenPrint(v, base); return; }
    finishVoucher(v, v.cena && v.cena.opcion);
  }

  function showChoose(v, base) {
    var nodes = [p('name', v.nombre), p('line', 'Figura en más de una empresa. ¿Cuál es?')];
    nodes.push(actions(v.escoger.map(function (o) {
      return btn(o.etiqueta || ('Contrato ' + o.contratoId), '', function () {
        send({ codigo: base.codigo, contratoId: o.contratoId });
      });
    })));
    show('warn', nodes, 0);
  }

  /** Ya retiró: no se imprime otro. Si todavía puede cambiar su cena (desayuno, antes de las 10:00), puede hacerlo aquí. */
  function showDuplicate(v, base) {
    var when = v.duplicado && v.duplicado.hora ? new Date(v.duplicado.hora).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' }) : '';
    var nodes = [
      p('name', v.nombre),
      p('big', 'YA RETIRÓ SU ' + v.comida.toUpperCase()),
      p('line', (when ? 'A las ' + when + ' · ' : '') + (v.duplicado.opcion || 'Normal') + '. No se imprime otro voucher.')
    ];
    var e = v.comida === 'Desayuno' && v.eleccion && v.eleccion.opciones ? v.eleccion : null;
    if (e) {
      var box = document.createElement('div');
      box.className = 'dinner';
      box.appendChild(p('line', (e.actual ? 'Tu cena de hoy: ' + e.actual + '. ¿Quieres cambiarla?' : '¿Tu cena requiere hipocalórico?')));
      box.appendChild(dinnerButtons(e, function (opcion) {
        post('eleccion', { token: token, codigo: base.codigo, contratoId: e.contratoId || base.contratoId, opcion: opcion }).then(function (r) {
          if (r.ok) show('ok', [p('name', v.nombre), p('big', 'Cena ' + r.opcion + ' registrada')], DONE_MS);
          else show('err', [p('name', v.nombre), p('big', r.message || 'No se pudo registrar.')], ERROR_MS);
        }).catch(function () { showError('Sin conexión con el servidor. Revisa el internet de la tablet.'); });
      }));
      box.appendChild(p('nota', 'Hasta las 10:00 puedes cambiarla.'));
      nodes.push(box);
    }
    show('err', nodes, e ? CHOOSE_MS : ERROR_MS);
  }

  // ---------- Pasada del carnet ----------

  function send(extra) {
    if (busy) return;
    // Si la persona anterior aún no tocaba su cena, su voucher sale ya, con lo que tenía, antes de atender al siguiente.
    if (pending) pending.flush();
    busy = true;
    // La comida NO se manda: la decide el servidor solo por la hora y el horario de la empresa.
    picked = preChoice;
    preChoice = '';
    paintPreChoice();
    var body = { token: token, codigo: extra.codigo };
    if (extra.contratoId) body.contratoId = extra.contratoId;
    show('idle', [p('big', 'Un momento…')], 0);
    post('vale', body).then(function (v) {
      busy = false;
      if (v.invalido) { showError('Este tótem no está autorizado. Avisa al administrador.'); return; }
      if (!v.ok) { showError(v.message || 'No fue posible. Inténtalo de nuevo.'); return; }
      if (v.escoger) { showChoose(v, body); return; }
      if (v.duplicado) { showDuplicate(v, body); return; }
      showVoucherDone(v, body);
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

  els.cenaq.addEventListener('click', function (event) {
    var button = event.target.closest('button');
    if (!button) return;
    preChoice = button.getAttribute('data-op');
    paintPreChoice();
    focusScan();
  });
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
      if (info.ok) { setTitulo(info.titulo); autoMeal = info.comida || ''; menus = info.menus || {}; horarios = info.horarios || null; renderMeals(); }
      else if (info.invalido) showError('Este tótem no está autorizado. Abre el enlace que entrega el administrador.');
    }).catch(function () { /* se reintenta en un minuto */ });
  }

  token = extractToken();
  showIdle();
  var f5 = document.getElementById('f5');
  if (f5) f5.addEventListener('click', function () { window.location.reload(); });
  tick();
  applyTheme();
  renderMeals();
  if (!token) showError('Falta la llave del tótem. Abre el enlace que entrega el administrador.');
  else refreshMeal();
  window.setInterval(function () { tick(); applyTheme(); }, 15000);
  window.setInterval(refreshMeal, 60000);
  focusScan();
})();
