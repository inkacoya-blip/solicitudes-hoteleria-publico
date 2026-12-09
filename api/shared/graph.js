/**
 * Cliente mínimo de Microsoft Graph, sin SDK — solo fetch/crypto nativos de Node 18+.
 * Menos dependencias = menos superficie de riesgo para algo que guarda un secreto de aplicación.
 * Autenticación app-only (client credentials) con el Entra ID App Registration que tiene
 * permiso Sites.Selected LIMITADO al sitio de Hotelería — nunca credenciales personales.
 */

let cachedToken; // { value, expiresAt } — vive mientras la instancia de la Function esté "tibia".

async function getAppOnlyToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60000) return cachedToken.value;

  const tenantId = requireEnv('ENTRA_TENANT_ID');
  const clientId = requireEnv('ENTRA_CLIENT_ID');
  const clientSecret = requireEnv('ENTRA_CLIENT_SECRET');

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials'
  });

  const response = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });

  if (!response.ok) {
    throw new Error(`No fue posible autenticar contra Entra ID (${response.status}).`);
  }

  const data = await response.json();
  cachedToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable de configuración ${name}.`);
  return value;
}

async function graphFetch(path, init) {
  const token = await getAppOnlyToken();
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init && init.headers)
    }
  });
  return response;
}

let siteIdCache;
async function getSiteId() {
  if (siteIdCache) return siteIdCache;
  siteIdCache = requireEnv('SHAREPOINT_SITE_ID');
  return siteIdCache;
}

const listIdCache = {};
async function getListId(listDisplayName) {
  if (listIdCache[listDisplayName]) return listIdCache[listDisplayName];
  const siteId = await getSiteId();
  const response = await graphFetch(`/sites/${siteId}/lists?$filter=displayName eq '${listDisplayName}'&$select=id`, { method: 'GET' });
  if (!response.ok) throw new Error(`No fue posible resolver la lista ${listDisplayName} (${response.status}).`);
  const data = await response.json();
  const list = data.value && data.value[0];
  if (!list) throw new Error(`La lista ${listDisplayName} no existe en el sitio.`);
  listIdCache[listDisplayName] = list.id;
  return list.id;
}

async function getListItems(listDisplayName, oDataQuery) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const response = await graphFetch(`/sites/${siteId}/lists/${listId}/items?expand=fields${oDataQuery ? `&${oDataQuery}` : ''}`, {
    method: 'GET',
    // Varias columnas usadas en filtros aqui (ej. ContratoId en ICH_CONTRATOS_TARIFAS) no
    // estan indexadas en SharePoint. Graph exige este header para permitirlo igual. Las
    // listas afectadas son pequenas (tarifas y solicitudes por contrato) - el riesgo real
    // de "may fail on large lists" es bajo para este volumen, pero seria mejor indexar
    // esas columnas en el esquema del ERP como arreglo definitivo.
    headers: { Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' }
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Lectura de ${listDisplayName} falló (${response.status}): ${detail}`);
  }
  const data = await response.json();
  return (data.value || []).map((item) => ({ id: item.id, fields: item.fields }));
}

/** Como getListItems, pero sigue las páginas (@odata.nextLink) hasta traer todo: para listas que crecen todos los días. */
async function getAllListItems(listDisplayName, oDataQuery) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const token = await getAppOnlyToken();
  let url = `https://graph.microsoft.com/v1.0/sites/${siteId}/lists/${listId}/items?expand=fields${oDataQuery ? `&${oDataQuery}` : ''}`;
  const all = [];
  for (let page = 0; url && page < 50; page += 1) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } });
    if (!response.ok) throw new Error(`Lectura de ${listDisplayName} falló (${response.status}): ${await response.text()}`);
    const data = await response.json();
    (data.value || []).forEach((item) => all.push({ id: item.id, fields: item.fields }));
    url = data['@odata.nextLink'];
  }
  return all;
}

const STRICT_MAX_PAGES = 200;

/**
 * Lectura COMPLETA o error: sigue todas las páginas, quita repetidos por id y, si una página
 * falla, un enlace se repite o se llega al tope de seguridad, lanza error en vez de devolver
 * datos a medias (una lista incompleta se ve igual que una correcta y engaña al cliente).
 */
async function getAllListItemsStrict(listDisplayName, oDataQuery) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const token = await getAppOnlyToken();
  let url = `https://graph.microsoft.com/v1.0/sites/${siteId}/lists/${listId}/items?expand=fields${oDataQuery ? `&${oDataQuery}` : ''}`;
  const byId = new Map();
  const seen = new Set();
  for (let page = 0; url; page += 1) {
    if (page >= STRICT_MAX_PAGES) throw new Error(`Lectura de ${listDisplayName} incompleta: se alcanzó el límite de seguridad de ${STRICT_MAX_PAGES} páginas.`);
    if (seen.has(url)) throw new Error(`Lectura de ${listDisplayName} incompleta: la paginación repitió una página.`);
    seen.add(url);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'HonorNonIndexedQueriesWarningMayFailRandomly' } });
    if (!response.ok) throw new Error(`Lectura de ${listDisplayName} falló (${response.status}): ${await response.text()}`);
    const data = await response.json();
    (data.value || []).forEach((item) => { if (!byId.has(String(item.id))) byId.set(String(item.id), { id: item.id, fields: item.fields }); });
    url = data['@odata.nextLink'];
  }
  return Array.from(byId.values());
}

async function getListItemById(listDisplayName, itemId) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const response = await graphFetch(`/sites/${siteId}/lists/${listId}/items/${itemId}?expand=fields`, { method: 'GET' });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Lectura de ${listDisplayName}/${itemId} falló (${response.status}).`);
  const item = await response.json();
  return { id: item.id, fields: item.fields };
}

async function createListItem(listDisplayName, fields) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const response = await graphFetch(`/sites/${siteId}/lists/${listId}/items`, {
    method: 'POST',
    body: JSON.stringify({ fields })
  });
  if (!response.ok) {
    const detail = await response.text();
    const error = new Error(`Creación en ${listDisplayName} falló (${response.status}): ${detail}`);
    error.status = response.status;
    error.detail = detail;
    throw error;
  }
  return response.json();
}

async function updateListItem(listDisplayName, itemId, fields) {
  const siteId = await getSiteId();
  const listId = await getListId(listDisplayName);
  const response = await graphFetch(`/sites/${siteId}/lists/${listId}/items/${itemId}/fields`, {
    method: 'PATCH',
    body: JSON.stringify(fields)
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Actualización en ${listDisplayName}/${itemId} falló (${response.status}): ${detail}`);
  }
}

/**
 * Sube un archivo pequeño a la biblioteca de documentos por defecto del sitio, por ruta
 * (Graph crea las carpetas intermedias solas). Pensado para fotos ya redimensionadas en
 * el navegador (unos cientos de KB) — no usa sesión de carga reanudable, solo sirve para
 * archivos bajo el límite de 4 MB de la carga directa de Graph.
 */
async function uploadFileToDrive(path, buffer, contentType) {
  const siteId = await getSiteId();
  const token = await getAppOnlyToken();
  const response = await fetch(`https://graph.microsoft.com/v1.0/sites/${siteId}/drive/root:/${path}:/content`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType || 'application/octet-stream'
    },
    body: buffer
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Subida de ${path} falló (${response.status}): ${detail}`);
  }
  const driveItem = await response.json();
  return driveItem.webUrl;
}

module.exports = { getSiteId, getListId, getListItems, getAllListItems, getAllListItemsStrict, getListItemById, createListItem, updateListItem, uploadFileToDrive };
