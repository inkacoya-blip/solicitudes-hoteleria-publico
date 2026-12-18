const { getListItems, updateListItem } = require('./graph');

const LIST = 'ICH_FICHA_LINKS';

function odataText(value) {
  return encodeURIComponent(String(value ?? '').replace(/'/g, "''"));
}

async function findLinkByTokenHash(tokenHash) {
  const items = await getListItems(LIST, `filter=fields/TokenHash eq '${odataText(tokenHash)}'&top=1`);
  return items && items.length > 0 ? items[0] : null;
}

async function updateLink(id, fields) {
  return updateListItem(LIST, id, fields);
}

module.exports = { findLinkByTokenHash, updateLink };
