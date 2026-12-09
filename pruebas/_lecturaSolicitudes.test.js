/**
 * Lector general de solicitudes de un contrato (repository.listRecentServiceRequests):
 * antes leía UNA página de 1.000 y a un contrato grande (Mecamin, 1.316) le faltaban las más nuevas.
 * Aquí se simula Graph/SharePoint en memoria (páginas de 200, umbral de 5.000 con columnas indexadas)
 * y se prueba con 1.316 y con más de 5.000 solicitudes, «Mis solicitudes», la página de menú
 * y que abrirlas no escribe nada.
 */
const assert = require('assert');

process.env.ENTRA_TENANT_ID = 't';
process.env.ENTRA_CLIENT_ID = 'c';
process.env.ENTRA_CLIENT_SECRET = 's';
process.env.SHAREPOINT_SITE_ID = 'sitio';

const { hashToken } = require('../api/shared/hash');
const { chileWallClock } = require('../api/shared/time');

const PAGE = 200;
const INDEXED = { ICH_SOLICITUDES_SERVICIO: ['ContratoId', 'FechaServicio', 'TipoServicio', 'EstadoSolicitud', 'ClienteId', 'CodigoCanal', 'ClaveFila'], ICH_CANALES_SOLICITUDES: ['TokenHash'] };
const lists = {};
const writes = [];
let failDateFilter = false;
let calls = 0;

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const TODAY = chileWallClock(new Date()).slice(0, 10);

/** Filtro OData mínimo: «fields/X eq N», «fields/X eq 'txt'», «fields/X ge 'fecha'», unidos con «and». */
function parseFilter(filter) {
  return filter.split(' and ').map((part) => {
    const m = /^fields\/(\w+) (eq|ge) (?:'(.*)'|(\S+))$/.exec(part.trim());
    if (!m) throw new Error(`filtro no soportado: ${part}`);
    return { col: m[1], op: m[2], value: m[3] !== undefined ? m[3].replace(/''/g, "'") : Number(m[4]) };
  });
}
function matches(item, conds) {
  return conds.every(({ col, op, value }) => {
    const v = item.fields[col];
    if (op === 'eq') return typeof value === 'number' ? Number(v) === value : String(v) === value;
    return String(v || '') >= String(value); // ge sobre fecha ISO UTC
  });
}
function json(body, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) };
}

global.fetch = async (url, init) => {
  calls += 1;
  const method = (init && init.method) || 'GET';
  if (String(url).startsWith('https://login.microsoftonline.com/')) return json({ access_token: 'tok', expires_in: 3600 });
  if (method !== 'GET') { writes.push(`${method} ${url}`); return json({}, 201); }
  const u = new URL(String(url));
  const lm = /\/sites\/sitio\/lists\?\$filter=displayName eq '([^']+)'/.exec(decodeURIComponent(u.pathname + u.search));
  if (lm) return json({ value: [{ id: lm[1] }] });
  const im = /\/sites\/sitio\/lists\/([^/]+)\/items$/.exec(u.pathname);
  if (!im) throw new Error(`URL inesperada ${url}`);
  const name = im[1];
  const all = lists[name] || [];
  const filter = u.searchParams.get('filter') || '';
  const conds = filter ? parseFilter(filter) : [];
  if (failDateFilter && conds.some((c) => c.col === 'FechaServicio')) return json({ error: 'simulado' }, 400);
  // Umbral de SharePoint: sobre 5.000 elementos, el primer filtro debe ir por una columna indexada.
  if (all.length > 5000 && conds.length && !(INDEXED[name] || []).includes(conds[0].col)) return json({ error: 'threshold' }, 400);
  const top = Math.min(Number(u.searchParams.get('top') || PAGE), PAGE);
  const skip = Number(u.searchParams.get('skip') || 0);
  const rows = all.filter((item) => matches(item, conds));
  const page = rows.slice(skip, skip + top);
  const body = { value: page.map((it) => ({ id: it.id, fields: it.fields })) };
  if (skip + top < rows.length) { u.searchParams.set('skip', String(skip + top)); body['@odata.nextLink'] = u.toString(); }
  return json(body);
};

const graph = require('../api/shared/graph');
const repo = require('../api/shared/repository');
const menuRepo = require('../api/shared/menuRepository');
const portal = require('../api/portal-mis-solicitudes/index');
const { createHandlers } = require('../api/shared/menuHandlers');

/** Lista de solicitudes: «big» filas del contrato 2 (fechas de hace 69 días a +3, ids crecientes) y relleno de otros contratos. */
function buildRequests(big, total) {
  const rows = [];
  let id = 1;
  const desde = addDays(TODAY, -69);
  const days = 73;
  for (let i = 0; i < big; i += 1) {
    const fecha = addDays(desde, Math.floor((i * days) / big));
    rows.push({ id: String(id++), fields: { ContratoId: 2, ClienteId: 2, TipoServicio: i % 2 ? 'Cena' : 'Almuerzo', EstadoSolicitud: 'Oficial', CantidadOficial: 10 + (i % 7), FechaServicio: `${fecha}T03:00:00Z`, FechaRecepcion: `${fecha}T12:00:00Z` } });
  }
  for (let i = big; i < total; i += 1) {
    const fecha = addDays(desde, i % days);
    rows.push({ id: String(id++), fields: { ContratoId: 5 + (i % 3), ClienteId: 7, TipoServicio: 'Almuerzo', EstadoSolicitud: 'Oficial', CantidadOficial: 3, FechaServicio: `${fecha}T03:00:00Z` } });
  }
  return rows;
}

const expected = (rows, since) => rows.filter((r) => r.fields.ContratoId === 2 && r.fields.FechaServicio.slice(0, 10) >= since);

async function scenario(label, big, total) {
  lists.ICH_SOLICITUDES_SERVICIO = buildRequests(big, total);
  const rows = lists.ICH_SOLICITUDES_SERVICIO;
  const since = addDays(TODAY, -30);
  const want = expected(rows, since);
  const newest = rows.filter((r) => r.fields.ContratoId === 2).map((r) => r.fields.FechaServicio.slice(0, 10)).sort().pop();

  // Así leía antes: una sola página. Se prueba que de verdad dejaba cosas fuera (si no, la prueba no prueba nada).
  if (total <= 5000) {
    const old = (await graph.getListItems('ICH_SOLICITUDES_SERVICIO', 'filter=fields/ContratoId eq 2&top=1000'))
      .filter((it) => (it.fields.FechaServicio || '').slice(0, 10) >= since);
    assert.ok(old.length < want.length, `${label}: la lectura vieja debía quedar corta`);
  }

  const got = await repo.listRecentServiceRequests(2, since);
  assert.strictEqual(got.length, want.length, `${label}: cantidad`);
  assert.deepStrictEqual(new Set(got.map((r) => r.id)), new Set(want.map((r) => r.id)), `${label}: mismas filas`);
  assert.strictEqual(new Set(got.map((r) => r.id)).size, got.length, `${label}: sin repetidos`);
  assert.ok(got.every((r) => Number(r.fields.ContratoId) === 2), `${label}: solo su contrato`);
  for (let i = 1; i < got.length; i += 1) {
    const a = got[i - 1], b = got[i];
    assert.ok(a.fields.FechaServicio < b.fields.FechaServicio || (a.fields.FechaServicio === b.fields.FechaServicio && Number(a.id) < Number(b.id)), `${label}: orden`);
  }
  assert.strictEqual(got[got.length - 1].fields.FechaServicio.slice(0, 10), newest, `${label}: trae la más nueva`);
  assert.strictEqual(got[0].fields.FechaServicio.slice(0, 10), since, `${label}: trae la más antigua del período`);

  // Desde el inicio (sin fecha): todas, también las antiguas.
  const desdeInicio = await repo.listRecentServiceRequests(2, addDays(TODAY, -365));
  assert.strictEqual(desdeInicio.length, big, `${label}: todas las del contrato`);

  // Si el filtro por fecha fallara en Graph, vuelve a leer por contrato completo y da lo mismo.
  failDateFilter = true;
  const fallback = await repo.listRecentServiceRequests(2, since);
  failDateFilter = false;
  assert.deepStrictEqual(fallback.map((r) => r.id), got.map((r) => r.id), `${label}: respaldo igual`);

  console.log(`  ${label}: ${got.length} solicitudes de los últimos 30 días (de ${big} del contrato, ${total} en la lista), hasta ${newest}`);
  return { since, want };
}

(async () => {
  // Datos de entrada raros: no revientan ni leen otro contrato.
  lists.ICH_SOLICITUDES_SERVICIO = buildRequests(50, 60);
  assert.deepStrictEqual(await repo.listRecentServiceRequests(undefined, TODAY), []);
  assert.deepStrictEqual(await repo.listRecentServiceRequests('abc', TODAY), []);
  assert.strictEqual((await repo.listRecentServiceRequests(2, "2026-01-01' or 1 eq 1")).length, 50); // fecha inválida → sin filtro de fecha, solo su contrato

  await scenario('Mecamin real (1.316)', 1316, 2783);
  await scenario('Lista sobre 5.000 (12.000, contrato con 6.000)', 6000, 12000);

  // Paginación que no termina o que falla: error, nunca datos a medias.
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    const r = await realFetch(url, init);
    if (!String(url).includes('/items')) return r;
    const body = await r.json();
    body['@odata.nextLink'] = 'https://graph.microsoft.com/v1.0/sites/sitio/lists/ICH_SOLICITUDES_SERVICIO/items?expand=fields&filter=fields/ContratoId eq 2&top=999&skip=0';
    return json(body);
  };
  await assert.rejects(() => graph.getAllListItemsStrict('ICH_SOLICITUDES_SERVICIO', 'filter=fields/ContratoId eq 2&top=999'), /repitió/);
  let n = 0;
  global.fetch = async (url, init) => (String(url).includes('/items') && ++n === 3 ? json({ error: 'x' }, 503) : realFetch(url, init));
  await assert.rejects(() => graph.getAllListItemsStrict('ICH_SOLICITUDES_SERVICIO', 'filter=fields/ContratoId eq 2&top=999'), /falló \(503\)/);
  global.fetch = realFetch;

  // ---------- «Mis solicitudes» (endpoint real) con 1.316 ----------
  lists.ICH_SOLICITUDES_SERVICIO = buildRequests(1316, 2783);
  const TOKEN = 'token-mecamin-prueba';
  lists.ICH_CANALES_SOLICITUDES = [{ id: '3', fields: { Estado: 'Activo', ContratoId: 2, ClienteId: 2, TokenHash: hashToken(TOKEN) } }];
  writes.length = 0;
  const ctx = { log: Object.assign(() => {}, { error: (...a) => { throw new Error(`log.error: ${a.join(' ')}`); } }) };
  await portal(ctx, { body: { token: TOKEN } });
  const res = typeof ctx.res.body === 'string' ? JSON.parse(ctx.res.body) : ctx.res.body;
  assert.strictEqual(res.ok, true);
  const fechas = res.solicitudes.map((s) => s.fecha);
  const since30 = addDays(TODAY, -30);
  const want30 = expected(lists.ICH_SOLICITUDES_SERVICIO, since30);
  assert.strictEqual(res.solicitudes.length, want30.length, 'Mis solicitudes: todas las del período');
  assert.strictEqual(fechas[0], want30.map((r) => r.fields.FechaServicio.slice(0, 10)).sort().pop(), 'Mis solicitudes: la más nueva arriba');
  assert.strictEqual(fechas[fechas.length - 1], since30, 'Mis solicitudes: llega hasta la más antigua del período');
  assert.ok(fechas.every((f, i) => i === 0 || fechas[i - 1] >= f), 'Mis solicitudes: de la más nueva a la más antigua');
  assert.strictEqual(writes.length, 0, 'Mis solicitudes no escribe nada');
  console.log(`  Mis solicitudes: ${res.solicitudes.length} filas, de ${fechas[0]} a ${fechas[fechas.length - 1]}, 0 escrituras`);

  // ---------- Página de menú: aviso «tu empresa aún no cargó la solicitud» ----------
  const RUT = '761234560';
  const menuRepoFake = Object.assign({}, menuRepo, {
    findChannelByTokenHash: async () => lists.ICH_CANALES_SOLICITUDES[0],
    findDiner: async () => ({ id: '10', fields: { Rut: RUT, Nombres: 'JUAN', ContratoId: 2, Activo: true } }),
    findDiners: async () => [{ id: '10', fields: { Rut: RUT, Nombres: 'JUAN', ContratoId: 2, Activo: true } }],
    listActiveRates: async () => [{ tipo: 'Almuerzo', desde: '' }, { tipo: 'Cena', desde: '' }],
    listMenusBetween: async () => [],
    listChoicesOf: async () => [],
    getContract: async () => ({ id: '2', fields: { DiasServicio: JSON.stringify(['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']) } }),
    getClientName: async () => 'MECAMIN'
    // listRequestsSince queda el REAL: pasa por el lector corregido y por Graph simulado.
  });
  writes.length = 0;
  const view = await createHandlers({ repo: menuRepoFake, now: () => new Date() }).lookup({ token: TOKEN, rut: '76.123.456-0' });
  assert.strictEqual(view.ok, true);
  const conSolicitud = new Set(lists.ICH_SOLICITUDES_SERVICIO.filter((r) => r.fields.ContratoId === 2).map((r) => `${r.fields.FechaServicio.slice(0, 10)}|${r.fields.TipoServicio}`));
  let revisados = 0;
  view.dias.forEach((d) => d.comidas.forEach((m) => {
    assert.strictEqual(m.sinSolicitud, !conSolicitud.has(`${d.fecha}|${m.comida}`), `menú ${d.fecha} ${m.comida}`);
    if (!m.sinSolicitud) revisados += 1;
  }));
  assert.ok(revisados > 0, 'el menú vio solicitudes recientes del contrato');
  assert.strictEqual(writes.length, 0, 'abrir el menú no escribe nada');
  console.log(`  Página de menú: ${revisados} comidas con solicitud reconocidas, avisos correctos, 0 escrituras`);

  console.log(`OK lectura de solicitudes (${calls} llamadas simuladas)`);
})().catch((error) => { console.error(error); process.exit(1); });
