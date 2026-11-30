/**
 * Menú por trabajador — reglas puras (sin SharePoint). Se prueban en pruebas/_menu.test.js.
 * Cada trabajador elige, día por día, su almuerzo y/o cena: Normal o Hipocalórico (el hipocalórico solo si el contrato lo tiene).
 * Quien no elige = Normal (no se guarda nada).
 */
const { chileWallClock } = require('./time');
const { operatesOnWeekday } = require('./serviceCatalog');

const MAX_DIAS_ADELANTE = 14;
const HORA_CORTE_DEFECTO = '20:00';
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

/** true si ya pasó la hora de corte: «horaCorte del día anterior al servicio», hora de Chile. */
function cutoffPassed(fechaIso, horaCorte, now) {
  return chileWallClock(now) > `${addDays(fechaIso, -1)} ${horaCorteOf(horaCorte)}`;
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
  menuText,
  activeTypesOn,
  validateChoices
};
