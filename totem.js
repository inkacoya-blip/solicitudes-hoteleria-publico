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
    orna: document.getElementById('orna')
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
  var cerradoHasta = ''; // fuera de horario: hora en que vuelve a abrir (la manda el servidor)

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
    // Si el servidor o el internet no responden en 15 s, se corta: el tótem muestra el error y sigue atendiendo
    // (antes quedaba esperando para siempre y no reaccionaba a ningún carnet hasta recargar la página).
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? window.setTimeout(function () { ctrl.abort(); }, 15000) : null;
    return fetch(API + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined })
      .then(function (response) { return response.json(); })
      .then(function (data) { if (timer) window.clearTimeout(timer); return data; },
        function (error) { if (timer) window.clearTimeout(timer); throw error; });
  }

  function focusScan() { try { els.scan.focus(); } catch (e) { /* nada */ } }

  // ---------- Horario y menú ----------

  /** Menú del día de la comida que toca (normal e hipocalórico). */
  function renderMenu(meal) {
    var text = menus[meal];
    els.menu.innerHTML = '';
    els.menu.hidden = !text;
    if (!text) return;
    var title = document.createElement('h2');
    title.textContent = meal === 'Cena' ? 'Menú de la cena de hoy' : 'Menú del día · ' + meal;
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

  /** La comida que toca ahora, con su horario. No son botones: la comida la decide solo el horario. */
  function renderMeals() {
    // El menú solo se muestra en el desayuno, y es el de la CENA: para que elijan su cena (normal o hipocalórica). En almuerzo y cena no se muestra.
    renderMenu(autoMeal === 'Desayuno' ? 'Cena' : '');
    els.meals.innerHTML = '';
    // Solo se muestra la comida que toca ahora (fuera de horario no se muestra ninguna).
    els.meals.hidden = autoMeal === '';
    MEALS.forEach(function (meal) {
      if (meal !== autoMeal) return;
      var node = document.createElement('div');
      node.textContent = meal;
      var w = horarios && horarios[meal];
      if (w) {
        var small = document.createElement('small');
        small.textContent = w.desde + '–' + w.hasta;
        node.appendChild(small);
      }
      if (meal === autoMeal) node.className = 'on';
      els.meals.appendChild(node);
    });
  }

  /** Hora de 24 h de Chile («HH:MM»). */
  function tick() {
    els.clock.textContent = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Santiago' });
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
    // Las 11 fiestas (fechas, frases, adornos y efectos) viven en totem-temas.js; si no cargó, quedan Navidad y Año Nuevo de arriba.
    var TT = window.TotemTemas;
    if (TT) {
      var fiesta = TT.actual();
      var fid = fiesta ? fiesta.id : '';
      els.greeting.textContent = fiesta ? TT.frase(fiesta) : '';
      document.body.setAttribute('data-tema', fid);
      if (fid === themeId) return;
      themeId = fid;
      TT.montar(fiesta, els.fx, els.orna);
      return;
    }
    var theme = currentTheme();
    var id = theme ? theme.id : '';
    els.greeting.textContent = theme ? theme.saludo : '';
    if (id === themeId) return;
    themeId = id;
    els.fx.innerHTML = '';
    if (!theme) return;
    var count = 26;
    for (var i = 0; i < count; i++) {
      var node = document.createElement('span');
      node.className = 'p ' + theme.fx;
      var size = theme.fx === 'nieve' ? 4 + Math.random() * 8 : 6 + Math.random() * 6;
      node.style.left = (Math.random() * 98) + '%';
      node.style.width = size + 'px';
      node.style.height = (theme.fx === 'nieve' ? size : size * 1.6) + 'px';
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

  /** Pantalla en espera: reverso del carnet (gris claro) con el QR marcado y una flecha al lector, sobre el azul. */
  function showIdle() {
    if (cerradoHasta) { showClosed(cerradoHasta, 0); return; }
    var icon = document.createElement('div');
    icon.className = 'scanicon';
    icon.innerHTML = '<svg viewBox="0 0 260 230" width="260" height="230" aria-hidden="true">' +
      '<rect x="20" y="8" width="220" height="138" rx="12" fill="#E9EDF2" stroke="#fff" stroke-width="1.5"/>' +
      '<rect x="38" y="70" width="28" height="22" rx="4" fill="none" stroke="#9AA6B5" stroke-width="1.5"/>' +
      '<rect x="38" y="112" width="184" height="4" rx="2" fill="#C3CBD6"/><rect x="38" y="121" width="184" height="4" rx="2" fill="#C3CBD6"/><rect x="38" y="130" width="150" height="4" rx="2" fill="#C3CBD6"/>' +
      '<rect x="94" y="18" width="70" height="70" rx="6" fill="#fff" stroke="#FF7A1A" stroke-width="3"/>' +
      '<g fill="#083D8F"><rect x="103" y="27" width="16" height="16" rx="2"/><rect x="139" y="27" width="16" height="16" rx="2"/><rect x="103" y="63" width="16" height="16" rx="2"/>' +
      '<rect x="125" y="29" width="5" height="5"/><rect x="125" y="40" width="5" height="5"/><rect x="132" y="48" width="5" height="5"/><rect x="105" y="50" width="5" height="5"/><rect x="114" y="50" width="5" height="5"/><rect x="125" y="55" width="5" height="5"/>' +
      '<rect x="141" y="52" width="5" height="5"/><rect x="150" y="48" width="5" height="5"/><rect x="128" y="66" width="5" height="5"/><rect x="139" y="63" width="5" height="5"/><rect x="148" y="70" width="5" height="5"/><rect x="132" y="75" width="5" height="5"/></g>' +
      '<g fill="#fff"><rect x="107" y="31" width="8" height="8"/><rect x="143" y="31" width="8" height="8"/><rect x="107" y="67" width="8" height="8"/></g>' +
      '<path d="M129 96 V182" stroke="#FF7A1A" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="2 7"/>' +
      '<path d="M121 176 L129 186 L137 176" fill="none" stroke="#FF7A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<rect x="89" y="194" width="80" height="22" rx="6" fill="none" stroke="#fff" stroke-width="2"/><rect x="104" y="203" width="50" height="4" rx="2" fill="#FF7A1A"/></svg>';
    show('idle', [icon, p('big', 'Escanea el QR de tu carnet'), p('sub', 'Da vuelta tu carnet y acércalo al lector')], 0);
    focusScan();
  }

  /** Fuera de horario: aviso grande y amable con la hora en que vuelve el servicio. */
  function showClosed(hasta, autoResetMs) {
    var icon = document.createElement('div');
    icon.className = 'closed-icon';
    icon.setAttribute('aria-hidden', 'true');
    show('closed', [
      icon,
      p('closed-title', 'Servicio no disponible'),
      p('closed-hours', 'hasta las ' + hasta),
      p('closed-sorry', 'Disculpe las molestias.'),
      p('closed-sign', 'Equipo Inka Coya')
    ], autoResetMs || 0);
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
    row('v-main', v.comida.toUpperCase() + extra);
    row('v-fecha', stampHora(v.fechaHora) + '  ' + stampFecha(v.fechaHora));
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
      return btn(opcion === 'Hipocalórico' ? 'Hipocalórico' : 'Normal', e.actual === opcion ? 'on' : 'primary', function () { onPick(opcion); });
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
    var picked = null; // lo que tocó: manda sobre el plazo y sobre la persona siguiente
    function currentChoice() { return picked || e.actual || (v.cena && v.cena.opcion) || 'Normal'; }
    pending = { flush: function () { done(currentChoice()); } };
    timer = window.setTimeout(function () { done(currentChoice()); }, DINNER_AUTO_MS);
    var box = document.createElement('div');
    box.className = 'dinner';
    box.appendChild(p('line', '¿Cómo quieres tu CENA de hoy?'));
    box.appendChild(dinnerButtons(e, function (opcion) {
      if (finished || picked) return;
      // Tocó a tiempo: se detiene el plazo y el voucher espera a que su elección quede guardada (nunca sale «Normal» si eligió otra).
      if (timer) { window.clearTimeout(timer); timer = null; }
      picked = opcion;
      post('eleccion', { token: token, codigo: base.codigo, contratoId: e.contratoId || base.contratoId, opcion: opcion })
        .then(function (r) { if (!(r && r.ok)) picked = null; done(r && r.ok ? r.opcion : currentChoice()); })
        .catch(function () { picked = null; done(currentChoice()); });
    }));
    box.appendChild(p('nota', 'Puedes cambiarla hasta las 10:00 volviendo a pasar tu carnet.'));
    show('ok', [p('name', v.nombre), p('line', v.empresa + ' · ' + v.comida), box], 0);
  }

  function showVoucherDone(v, base) {
    if (v.comida === 'Desayuno' && v.eleccion && v.eleccion.opciones) { offerDinnerThenPrint(v, base); return; }
    finishVoucher(v, v.cena && v.cena.opcion);
  }

  function showChoose(v, base) {
    var nodes = [p('name', v.nombre), p('line', 'Figura en más de una empresa. ¿Cuál es?')];
    nodes.push(actions(v.escoger.map(function (o) {
      return btn(o.etiqueta || ('Contrato ' + o.contratoId), 'primary', function () {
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
      box.appendChild(p('line', (e.actual ? 'Tu cena de hoy: ' + e.actual + '. ¿Quieres cambiarla?' : '¿Cómo quieres tu CENA de hoy?')));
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
    var body = { token: token, codigo: extra.codigo };
    if (extra.contratoId) body.contratoId = extra.contratoId;
    show('idle', [p('big', 'Un momento…')], 0);
    post('vale', body).then(function (v) {
      busy = false;
      if (v.invalido) { showError('Este tótem no está autorizado. Avisa al administrador.'); return; }
      if (v.fueraHorario && v.proximaApertura) { cerradoHasta = v.proximaApertura; showClosed(v.proximaApertura, ERROR_MS); return; }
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
      if (info.ok) {
        autoMeal = info.comida || ''; menus = info.menus || {}; horarios = info.horarios || null; renderMeals();
        var antes = cerradoHasta;
        cerradoHasta = info.comida ? '' : (info.proximaApertura || '');
        // Si la pantalla está en reposo (o en el aviso de cerrado), se actualiza sola al abrir o cerrar el servicio.
        if (antes !== cerradoHasta && /\b(idle|closed)\b/.test(els.result.className)) showIdle();
      }
      else if (info.invalido) showError('Este tótem no está autorizado. Abre el enlace que entrega el administrador.');
    }).catch(function () { /* se reintenta en un minuto */ });
  }

  token = extractToken();
  showIdle();
  tick();
  applyTheme();
  renderMeals();
  if (!token) showError('Falta la llave del tótem. Abre el enlace que entrega el administrador.');
  else refreshMeal();
  window.setInterval(function () { tick(); applyTheme(); }, 15000);
  window.setInterval(refreshMeal, 60000);
  focusScan();
})();
