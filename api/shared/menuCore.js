/**
 * Menú por trabajador — reglas puras (sin SharePoint). Se prueban en pruebas/_menu.test.js.
 * Cada trabajador elige, día por día, su almuerzo y/o cena: Normal o Hipocalórico (el hipocalórico solo si el contrato lo tiene).
 * Quien no elige = Normal (no se guarda nada).
 */
const { chileWallClock } = require('./time');
const { operatesOnWeekday } = require('./serviceCatalog');

/** Título de la fila de ICH_MENU_CANALES que es la llave del tótem (no sirve como QR de los trabajadores). */
const TOTEM_TITLE = 'Tótem';
const MAX_DIAS_ADELANTE = 14;
// Regla de la empresa: se elige hasta las 10:00 DEL MISMO DÍA del servicio (la cena del 1-dic, hasta las 10:00 del 1-dic).
const HORA_CORTE_DEFECTO = '10:00';
const COMIDAS = ['Almuerzo', 'Cena'];
const OPCIONES = ['Normal', 'Hipocalórico'];
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Mismo criterio que normalizeRut del ERP (utils.ts): solo dígitos y K, en mayúscula. */
function normalizeRut(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[^0-9kK]/g, '').toUpperCase();
}

/** Módulo 11 (mismo cálculo que validateRut del ERP). */
function validateRut(value) {
  const rut = normalizeRut(value);
  if (rut.length < 2 || rut.length > 9) return false;
  const body = rut.slice(0, -1);
  if (!/^\d+$/.test(body)) return false;
  let sum = 0;
  let multiplier = 2;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const expectedNumber = 11 - (sum % 11);
  const expected = expectedNumber === 11 ? '0' : expectedNumber === 10 ? 'K' : String(expectedNumber);
  return rut.slice(-1) === expected;
}

function horaCorteOf(value) {
  return typeof value === 'string' && HORA.test(value) ? value : HORA_CORTE_DEFECTO;
}

function addDays(fechaIso, dias) {
  const [y, m, d] = fechaIso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d) + dias * 24 * 60 * 60 * 1000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function isIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;
}

/** AAAAMMDD como número (para filtrar en SharePoint sin comparar fechas). */
function diaNumber(fechaIso) {
  return Number(fechaIso.replace(/-/g, ''));
}

/** true si ya pasó la hora de corte: «horaCorte del mismo día del servicio», hora de Chile. */
function cutoffPassed(fechaIso, horaCorte, now) {
  return chileWallClock(now) > `${fechaIso} ${horaCorteOf(horaCorte)}`;
}

/**
 * Días que el trabajador todavía puede elegir o cambiar: desde hoy hasta 14 días adelante,
 * solo los días en que el contrato opera y solo si no pasó la hora de corte.
 */
function editableDays(now, horaCorte, diasServicioJson) {
  const today = chileWallClock(now).slice(0, 10);
  const days = [];
  for (let offset = 0; offset <= MAX_DIAS_ADELANTE; offset += 1) {
    const fecha = addDays(today, offset);
    if (!operatesOnWeekday(diasServicioJson, fecha)) continue;
    if (cutoffPassed(fecha, horaCorte, now)) continue;
    days.push(fecha);
  }
  return days;
}

/**
 * Comidas que se pueden elegir según las tarifas ACTIVAS del contrato (y que ya empezaron ese día).
 * «Hipocalórico» solo si el contrato tiene tarifa hipocalórica de esa comida.
 */
function mealsOffered(activeTypes) {
  const meals = [];
  COMIDAS.forEach((comida) => {
    const normal = activeTypes.includes(comida);
    const hipo = activeTypes.includes(`${comida} hipocalórico`) || activeTypes.includes(`${comida} hipocalórica`);
    if (!normal && !hipo) return;
    meals.push({ comida, opciones: hipo ? ['Normal', 'Hipocalórico'] : ['Normal'] });
  });
  return meals;
}

/**
 * Claves «fecha|comida» para las que la empresa YA tiene solicitud vigente (oficial, no reemplazada, con cantidad).
 * Cuenta también la fila hipocalórica de esa comida (si ya se aplicó antes, la normal puede haber bajado a 0).
 * Igual criterio que el ERP: una sugerencia automática o una extraordinaria pendiente NO es solicitud vigente.
 */
function mealsWithRequest(requests) {
  const replaced = new Set();
  requests.forEach((item) => { if (item.fields.ReemplazaSolicitudId) replaced.add(Number(item.fields.ReemplazaSolicitudId)); });
  const out = new Set();
  requests.forEach((item) => {
    const f = item.fields;
    if (replaced.has(Number(item.id)) || f.EstadoSolicitud !== 'Oficial' || !(Number(f.CantidadOficial) > 0)) return;
    const tipo = String(f.TipoServicio || '');
    COMIDAS.forEach((comida) => {
      if (tipo === comida || tipo === `${comida} hipocalórica` || tipo === `${comida} hipocalórico`) out.add(`${String(f.FechaServicio || '').slice(0, 10)}|${comida}`);
    });
  });
  return out;
}

/**
 * RUT que trae un código leído por la pistola del tótem. El QR del carnet es un enlace del Registro Civil
 * (…docstatus?RUN=12345678-5&type=CEDULA&…); también se acepta un RUT suelto, escrito a mano o con puntos y guion.
 * La pistola escribe como teclado y, según la distribución del teclado de la tablet, puede cambiar símbolos
 * (= por ' o ¿, - por ' …), por eso se busca «RUN» seguido de cualquier separador. Devuelve el RUT normalizado o ''.
 */
function parseScannedRut(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim().slice(0, 600);
  if (!text) return '';
  const run = /RUN[^0-9A-Za-z]{0,3}(\d{1,2}[.]?\d{3}[.]?\d{3})[^0-9A-Za-z]{0,3}([0-9kK])/i.exec(text);
  if (run) {
    const rut = normalizeRut(run[1] + run[2]);
    return validateRut(rut) ? rut : '';
  }
  // Sin «RUN»: solo si todo el texto es un RUT (con o sin puntos y guion).
  if (/^[0-9.]{7,12}[-–]?[0-9kK]$/.test(text)) {
    const rut = normalizeRut(text);
    return validateRut(rut) ? rut : '';
  }
  return '';
}

/**
 * Horarios del tótem. La comida que se imprime sale de la hora de Chile y del horario de la empresa del trabajador:
 * cada empresa puede tener el suyo (lista ICH_TOTEM_HORARIOS, que se edita en el ERP); sin horario propio se usa el general
 * (contrato 0) y, si tampoco hay, estos. «24:00» como término = hasta el final del día.
 *
 * Cada comida tiene DOS horas de término:
 *  - «hasta»: hasta cuándo se puede sacar ticket de verdad (regla interna, nunca se muestra).
 *  - «muestra»: hasta cuándo se ve que funciona en la pantalla del tótem y en los mensajes.
 * Ej. desayuno: se ve 05:00–09:00, pero se puede sacar ticket hasta las 10:30.
 */
const TOTEM_COMIDAS = ['Desayuno', 'Almuerzo', 'Cena'];
const TOTEM_HORARIOS_DEFECTO = {
  Desayuno: { desde: '05:00', hasta: '10:30', muestra: '09:00' },
  Almuerzo: { desde: '13:00', hasta: '15:00', muestra: '14:00' },
  Cena: { desde: '18:00', hasta: '23:00', muestra: '22:00' }
};
const HORA_VENTANA = /^([01]\d|2[0-3]):[0-5]\d$/;
const validDesde = (value) => typeof value === 'string' && HORA_VENTANA.test(value);
const validHasta = (value) => validDesde(value) || value === '24:00';

/** Ventanas efectivas de una empresa: las propias, si no las generales, si no las de fábrica (cada comida por separado). */
function totemWindows(schedules, contratoId) {
  const windows = {};
  TOTEM_COMIDAS.forEach((comida) => { windows[comida] = Object.assign({}, TOTEM_HORARIOS_DEFECTO[comida]); });
  const apply = (id) => (Array.isArray(schedules) ? schedules : []).forEach((row) => {
    const f = (row && row.fields) || row || {};
    if (Number(f.ContratoId || 0) !== id || !TOTEM_COMIDAS.includes(f.Comida)) return;
    if (validDesde(f.Desde) && validHasta(f.Hasta) && f.Desde < f.Hasta) {
      // «Muestra» (lo que se ve) es opcional y nunca puede pasar del término real; sin ella se muestra el término real.
      const muestra = validHasta(f.Muestra) && f.Muestra > f.Desde && f.Muestra <= f.Hasta ? f.Muestra : f.Hasta;
      windows[f.Comida] = { desde: f.Desde, hasta: f.Hasta, muestra };
    }
  });
  apply(0);
  if (Number(contratoId) > 0) apply(Number(contratoId));
  return windows;
}

/** Comida que corresponde a esa hora («HH:MM», Chile) según las ventanas; '' si cae fuera de todas. */
function totemMealIn(horaChile, windows) {
  return TOTEM_COMIDAS.find((comida) => windows[comida] && windows[comida].desde <= horaChile && horaChile < windows[comida].hasta) || '';
}

/** Texto para el usuario: SIEMPRE con la hora que se muestra, nunca con el término real (interno). */
function totemWindowsText(windows) {
  return TOTEM_COMIDAS.map((comida) => `${comida} ${windows[comida].desde}–${windows[comida].muestra || windows[comida].hasta}`).join(' · ');
}

/**
 * Cuándo vuelve a abrir el tótem si ahora está cerrado: el inicio de la próxima comida (ej. 10:45 → «13:00»;
 * 15:30 → «18:00»; 23:30 o 03:00 → «05:00» del día siguiente). '' si ahora está abierto.
 */
function totemNextOpening(horaChile, windows) {
  if (totemMealIn(horaChile, windows)) return '';
  const starts = TOTEM_COMIDAS.map((comida) => windows[comida].desde).sort();
  return starts.find((desde) => desde > horaChile) || starts[0];
}

/** Horario que se envía a la tablet: solo lo visible. El término real no sale del servidor. */
function totemWindowsPublic(windows) {
  const out = {};
  TOTEM_COMIDAS.forEach((comida) => { out[comida] = { desde: windows[comida].desde, hasta: windows[comida].muestra || windows[comida].hasta }; });
  return out;
}

/** Fecha y hora de Chile legibles para el voucher: «AAAA-MM-DD HH:MM:SS». */
function chileStamp(date) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(date).map((part) => [part.type, part.value]));
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}:${p.second}`;
}

/** RUT con puntos y guion para el voucher. */
function formatRut(rut) {
  const clean = normalizeRut(rut);
  if (clean.length < 2) return clean;
  return `${clean.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${clean.slice(-1)}`;
}

function claveEleccion(rut, contratoId, fechaIso, comida) {
  return `${normalizeRut(rut)}|${contratoId}|${fechaIso}|${comida}`;
}

/** Texto corto del menú del día desde una minuta vigente (puede faltar). */
function menuText(minuta, comida) {
  if (!minuta) return { normal: '', hipo: '' };
  const f = minuta.fields || minuta;
  const join = (...parts) => parts.map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean).join(' · ');
  if (comida === 'Almuerzo') {
    return { normal: join(f.AlmuerzoEntrada, f.AlmuerzoProteico, f.AlmuerzoAcompanamiento, f.AlmuerzoPostre), hipo: join(f.AlmuerzoHipocalorico) };
  }
  return { normal: join(f.CenaEntrada, f.CenaEntrada2, f.CenaProteico, f.CenaAcompanamiento, f.CenaPostre1), hipo: join(f.CenaHipocalorica) };
}

/** Tarifas ya vigentes ese día: [{tipo, desde}] → nombres de servicio. */
function activeTypesOn(rates, fechaIso) {
  return Array.from(new Set(rates.filter((r) => !r.desde || r.desde <= fechaIso).map((r) => r.tipo)));
}

/**
 * Valida lo que envía el celular contra lo que realmente se puede elegir ahora.
 * `allowed`: { 'AAAA-MM-DD|Comida': ['Normal', ...] }. Devuelve { validas, rechazadas }. Nunca confía en el navegador.
 */
function validateChoices(rawChoices, allowed) {
  const validas = [];
  let rechazadas = 0;
  const seen = new Set();
  (Array.isArray(rawChoices) ? rawChoices : []).slice(0, 200).forEach((item) => {
    const fecha = item && item.fecha;
    const comida = item && item.comida;
    const opcion = item && item.opcion;
    const key = `${fecha}|${comida}`;
    const opciones = Object.prototype.hasOwnProperty.call(allowed, key) ? allowed[key] : null;
    if (!isIsoDate(fecha) || !opciones || !opciones.includes(opcion) || seen.has(key)) { rechazadas += 1; return; }
    seen.add(key);
    validas.push({ fecha, comida, opcion });
  });
  return { validas, rechazadas };
}

module.exports = {
  TOTEM_TITLE,
  MAX_DIAS_ADELANTE,
  HORA_CORTE_DEFECTO,
  COMIDAS,
  OPCIONES,
  mealsWithRequest,
  normalizeRut,
  validateRut,
  horaCorteOf,
  addDays,
  isIsoDate,
  diaNumber,
  cutoffPassed,
  editableDays,
  mealsOffered,
  claveEleccion,
  parseScannedRut,
  totemWindows,
  totemMealIn,
  totemWindowsText,
  TOTEM_HORARIOS_DEFECTO,
  TOTEM_COMIDAS,
  totemWindowsPublic,
  totemNextOpening,
  chileStamp,
  formatRut,
  menuText,
  activeTypesOn,
  validateChoices
};
