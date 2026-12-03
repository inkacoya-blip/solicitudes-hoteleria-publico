const { sendJson } = require('../shared/respond');
const repo = require('../shared/menuRepository');
const { createHandlers, ACTIONS, GENERIC_ERROR } = require('../shared/menuHandlers');

/**
 * Página de menú por trabajador: una sola Function con ruta /api/menu/<acción>.
 * Toda la lógica está en shared/menuHandlers.js (se prueba con SharePoint simulado).
 * Siempre responde 200 con { ok, message }: el detalle técnico queda solo en los registros del servidor.
 */
const { createHipoApplier, realDeps, withBudget } = require('../shared/hipoAplicar');
// Lo que eligen los trabajadores pasa solo a Solicitudes (hasta 6 s de espera; si tarda más sigue en segundo plano).
const hipo = createHipoApplier(realDeps((message) => console.error(message)));
const handlers = createHandlers({ repo, applyHipo: (params) => withBudget(hipo.apply(params), 6000) });

module.exports = async function (context, req) {
  try {
    const action = context.bindingData && context.bindingData.action;
    const method = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : null;
    if (!method) {
      sendJson(context, 200, GENERIC_ERROR);
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const forwarded = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-azure-clientip'])) || '').split(',')[0].trim().replace(/:[0-9]+$/, '');
    sendJson(context, 200, await handlers[method](body, { ip: forwarded }));
  } catch (error) {
    context.log.error('Error inesperado en /api/menu', error);
    sendJson(context, 200, GENERIC_ERROR);
  }
};
