const { sendJson } = require('../shared/respond');
const repo = require('../shared/fichaRepository');
const { createHandlers, ACTIONS, GENERIC_INVALID } = require('../shared/fichaHandlers');

/** Ficha de ingreso por link: /api/ficha/resolve y /api/ficha/submit. Lógica en shared/fichaHandlers.js. */
module.exports = async function (context, req) {
  try {
    const action = context.bindingData && context.bindingData.action;
    const method = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
    if (!method) {
      sendJson(context, 200, GENERIC_INVALID);
      return;
    }
    const handlers = createHandlers({ repo, log: (error) => context.log.error('Error en /api/ficha', error) });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    sendJson(context, 200, await handlers[method](body));
  } catch (error) {
    context.log.error('Error inesperado en /api/ficha', error);
    sendJson(context, 200, GENERIC_INVALID);
  }
};
