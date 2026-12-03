const { sendJson } = require('../shared/respond');
const repo = require('../shared/menuRepository');
const { createTotemHandlers, ACTIONS, GENERIC_ERROR } = require('../shared/totemHandlers');

/**
 * Tótem del casino: una sola Function con ruta /api/totem/<acción>. Toda la lógica está en shared/totemHandlers.js
 * (se prueba con SharePoint simulado). Siempre responde 200 con { ok, message }; el detalle técnico queda en los registros.
 */
const { createHipoApplier, realDeps, withBudget } = require('../shared/hipoAplicar');
// Lo que eligen los trabajadores pasa solo a Solicitudes (hasta 6 s de espera; si tarda más sigue en segundo plano).
const hipo = createHipoApplier(realDeps((message) => console.error(message)));
const handlers = createTotemHandlers({ repo, cacheMs: 45000, applyHipo: (params) => withBudget(hipo.apply(params), 6000) });

module.exports = async function (context, req) {
  try {
    const action = context.bindingData && context.bindingData.action;
    const method = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
    if (!method) {
      sendJson(context, 200, GENERIC_ERROR);
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    sendJson(context, 200, await handlers[method](body));
  } catch (error) {
    context.log.error('Error inesperado en /api/totem', error);
    sendJson(context, 200, GENERIC_ERROR);
  }
};
