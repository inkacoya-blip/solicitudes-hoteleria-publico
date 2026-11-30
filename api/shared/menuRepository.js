/**
 * Acceso a SharePoint (vía Graph, solo desde el servidor) para la página de menú por trabajador.
 * Filtra siempre por columnas indexadas (TokenHash, Rut, Clave); lo demás se filtra en JS
 * (los filtros de fecha y de columnas sin índice de Graph han fallado con «Invalid request»).
 */
const { getListItems, getListItemById, createListItem, updateListItem } = require('./graph');
const { getContract, getClientName, listRecentServiceRequests } = require('./repository');

const LISTS = {
  channels: 'ICH_MENU_CANALES',
  diners: 'ICH_COMENSALES',
  choices: 'ICH_MENU_ELECCIONES',
  rates: 'ICH_CONTRATOS_TARIFAS',
  menus: 'ICH_MINUTAS_DIARIAS',
  vouchers: 'ICH_MENU_VALES',
  totemSchedules: 'ICH_TOTEM_HORARIOS'
};

const num = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error('Identificador no válido.');
  return n;
};
/** Solo se usa dentro de un filtro OData: la validación de formato va aparte, esto es la segunda barrera. */
const safeText = (value) => String(value).replace(/'/g, "''");

async function findChannelByTokenHash(tokenHash) {
  const items = await getListItems(LISTS.channels, `filter=fields/TokenHash eq '${safeText(tokenHash)}'&top=1`);
  return items[0];
}

/** El comensal activo de ESE contrato con ese RUT (normalizado, sin puntos ni guion). */
async function findDiner(rut, contratoId) {
  const items = await getListItems(LISTS.diners, `filter=fields/Rut eq '${safeText(rut)}'&top=20`);
  return items.find((item) => Number(item.fields.ContratoId) === num(contratoId) && item.fields.Activo !== false);
}

/** Todas las filas de la lista de comensales con ese RUT (una por empresa/contrato donde figure). */
async function findDiners(rut) {
  return getListItems(LISTS.diners, `filter=fields/Rut eq '${safeText(rut)}'&top=20`);
}

/** Tarifas ACTIVAS del contrato con su fecha de inicio (para saber qué comidas se ofrecen cada día). */
async function listActiveRates(contratoId) {
  const items = await getListItems(LISTS.rates, `filter=fields/ContratoId eq ${num(contratoId)}&top=500`);
  return items.filter((item) => item.fields.Activo).map((item) => ({
    tipo: item.fields.TipoServicio,
    desde: item.fields.VigenciaDesde ? String(item.fields.VigenciaDesde).slice(0, 10) : ''
  }));
}

/** Minutas vigentes (no borradores) en el rango, por fecha. */
async function listMenusBetween(desdeIso, hastaIso) {
  const items = await getListItems(LISTS.menus, `filter=fields/Estado eq 'Vigente'&top=999`);
  return items.filter((item) => {
    const fecha = String(item.fields.Fecha || '').slice(0, 10);
    return fecha >= desdeIso && fecha <= hastaIso;
  });
}

async function listChoicesOf(rut, contratoId) {
  const items = await getListItems(LISTS.choices, `filter=fields/Rut eq '${safeText(rut)}'&top=500`);
  return items.filter((item) => Number(item.fields.ContratoId) === num(contratoId));
}

/** Solicitudes del contrato desde una fecha (para saber si la empresa ya cargó la de cada día). */
function listRequestsSince(contratoId, desdeIso) {
  return listRecentServiceRequests(num(contratoId), desdeIso);
}

/** Horarios del tótem (general y por empresa). Pocas filas: se leen todas. */
async function listTotemSchedules() {
  return getListItems(LISTS.totemSchedules, 'top=200');
}

/** El vale que ya se imprimió para ese RUT, día y comida (Clave = rut|fecha|comida, única). */
async function findVoucher(clave) {
  const items = await getListItems(LISTS.vouchers, `filter=fields/Clave eq '${safeText(clave)}'&top=1`);
  return items[0];
}

function createVoucher(fields) {
  return createListItem(LISTS.vouchers, fields);
}

function createChoice(fields) {
  return createListItem(LISTS.choices, fields);
}

function updateChoice(id, fields) {
  return updateListItem(LISTS.choices, num(id), fields);
}

module.exports = {
  findChannelByTokenHash,
  findDiner,
  findDiners,
  listActiveRates,
  listMenusBetween,
  listChoicesOf,
  listRequestsSince,
  createChoice,
  updateChoice,
  listTotemSchedules,
  findVoucher,
  createVoucher,
  getContract,
  getClientName,
  getListItemById
};
