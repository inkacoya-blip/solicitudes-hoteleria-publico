/**
 * Acciones de la página de menú por trabajador (/api/menu/<acción>).
 * Se arma con `createHandlers(deps)` para probarla completa con un SharePoint simulado.
 *
 * Reglas que NO se negocian en el servidor (el celular solo las muestra):
 *  - El enlace (token) identifica a la empresa; el trabajador se identifica con su RUT, que debe estar
 *    en la lista de comensales de ESA empresa. No es una página abierta a cualquiera.
 *  - El celular nunca decide contrato ni qué comidas hay: todo se recalcula aquí (tarifas activas,
 *    días de servicio, hora de corte).
 *  - Pasada la hora de corte, el día ya no se puede cambiar.
 *  - Se guarda solo RUT + fecha + comida + opción: nada de salud en texto libre.
 *  - Intentos fallidos de RUT limitados por enlace (mejor esfuerzo, en memoria de la instancia).
 */
const { hashToken } = require('./hash');
const core = require('./menuCore');

const GENERIC_INVALID = { ok: false, message: 'Enlace no válido.' };
const GENERIC_ERROR = { ok: false, message: 'No fue posible completar la acción. Inténtalo de nuevo.' };
const NOT_LISTED = { ok: false, notListed: true, message: 'No encontramos ese RUT en la lista de tu empresa. Revisa que esté bien escrito o avisa a tu supervisor.' };
const TOO_MANY = { ok: false, message: 'Demasiados intentos. Espera unos minutos y vuelve a probar.' };
const MAX_FAILS = 20;
const FAIL_WINDOW_MS = 10 * 60 * 1000;

function isDuplicateValueError(error) {
  const detail = String((error && error.detail) || '').toLowerCase();
  return detail.includes('already has the value') || detail.includes('valor único') || detail.includes('unique');
}

function createHandlers(deps) {
  const repo = deps.repo;
  const nowFn = deps.now || (() => new Date());
  const fails = new Map();

  function tooMany(key, nowMs) {
    const recent = (fails.get(key) || []).filter((t) => nowMs - t < FAIL_WINDOW_MS);
    fails.set(key, recent);
    return recent.length >= MAX_FAILS;
  }
  function registerFail(key, nowMs) {
    fails.set(key, [...(fails.get(key) || []), nowMs]);
  }

  async function channelFor(body) {
    const token = body && typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) return null;
    const channel = await repo.findChannelByTokenHash(hashToken(token));
    if (!channel) return null;
    const f = channel.fields;
    const expired = Boolean(f.FechaExpiracion) && new Date(f.FechaExpiracion).getTime() < nowFn().getTime();
    if (f.Estado !== 'Activo' || expired || !Number(f.ContratoId)) return null;
    return channel;
  }

  async function dinerFor(channel, body, nowMs) {
    const key = String(channel.id);
    if (tooMany(key, nowMs)) return { error: TOO_MANY };
    const rut = core.normalizeRut(body && body.rut);
    if (!core.validateRut(rut)) {
      registerFail(key, nowMs);
      return { error: { ok: false, message: 'El RUT no es válido. Escríbelo completo, con su dígito verificador.' } };
    }
    const diner = await repo.findDiner(rut, channel.fields.ContratoId);
    if (!diner) {
      registerFail(key, nowMs);
      return { error: NOT_LISTED };
    }
    return { rut, diner };
  }

  /** Días editables con lo que se ofrece cada día, lo que el trabajador ya eligió y el menú de la minuta si existe. */
  async function buildDays(channel, rut, now) {
    const contratoId = Number(channel.fields.ContratoId);
    const contract = await repo.getContract(contratoId);
    const days = core.editableDays(now, channel.fields.HoraCorte, contract && contract.fields.DiasServicio);
    if (days.length === 0) return { days: [], choiceByClave: {}, contratoId };
    const [rates, choices, menus] = await Promise.all([
      repo.listActiveRates(contratoId),
      repo.listChoicesOf(rut, contratoId),
      repo.listMenusBetween(days[0], days[days.length - 1]).catch(() => [])
    ]);
    const byClave = {};
    choices.forEach((item) => { byClave[item.fields.Clave] = item; });
    const out = [];
    days.forEach((fecha) => {
      const meals = core.mealsOffered(core.activeTypesOn(rates, fecha));
      if (meals.length === 0) return;
      const minuta = menus.find((item) => String(item.fields.Fecha || '').slice(0, 10) === fecha);
      out.push({
        fecha,
        comidas: meals.map((meal) => {
          const existing = byClave[core.claveEleccion(rut, contratoId, fecha, meal.comida)];
          const text = core.menuText(minuta, meal.comida);
          return {
            comida: meal.comida,
            opciones: meal.opciones,
            actual: existing && meal.opciones.includes(existing.fields.Opcion) ? existing.fields.Opcion : null,
            menuNormal: text.normal,
            menuHipo: meal.opciones.includes('Hipocalórico') ? text.hipo : ''
          };
        })
      });
    });
    return { days: out, choiceByClave: byClave, contratoId };
  }

  return {
    /** Token → nombre de la empresa y hora de corte. Nada más: no revela nombres ni listas. */
    async resolve(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const empresa = await repo.getClientName(Number(channel.fields.ClienteId));
      return {
        ok: true,
        empresa: empresa || '',
        horaCorte: core.horaCorteOf(channel.fields.HoraCorte),
        maxDias: core.MAX_DIAS_ADELANTE
      };
    },

    /** Token + RUT → primer nombre y los días que puede elegir. */
    async lookup(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const found = await dinerFor(channel, body, now.getTime());
      if (found.error) return found.error;
      const built = await buildDays(channel, found.rut, now);
      const nombre = String(found.diner.fields.Nombres || '').trim().split(/\s+/)[0] || '';
      return { ok: true, nombre, dias: built.days || [], horaCorte: core.horaCorteOf(channel.fields.HoraCorte) };
    },

    /** Token + RUT + elecciones → guarda solo lo que cambió y que todavía se puede cambiar. */
    async save(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const found = await dinerFor(channel, body, now.getTime());
      if (found.error) return found.error;
      const built = await buildDays(channel, found.rut, now);
      const allowed = {};
      (built.days || []).forEach((day) => day.comidas.forEach((meal) => { allowed[`${day.fecha}|${meal.comida}`] = meal.opciones; }));
      const { validas, rechazadas } = core.validateChoices(body.elecciones, allowed);
      let guardadas = 0;
      const stamp = now.toISOString();
      for (const choice of validas) {
        const clave = core.claveEleccion(found.rut, built.contratoId, choice.fecha, choice.comida);
        const existing = built.choiceByClave[clave];
        if (existing && existing.fields.Opcion === choice.opcion) continue;
        const fields = { Opcion: choice.opcion, Registrado: stamp, Canal: 'Página' };
        if (existing) {
          await repo.updateChoice(existing.id, fields);
        } else {
          try {
            await repo.createChoice({
              Title: clave,
              Clave: clave,
              Rut: found.rut,
              Dia: core.diaNumber(choice.fecha),
              Fecha: choice.fecha,
              ClienteId: Number(channel.fields.ClienteId) || undefined,
              ContratoId: built.contratoId,
              Comida: choice.comida,
              ...fields
            });
          } catch (error) {
            // Doble toque: la otra solicitud ya creó la fila. Se vuelve a leer y se actualiza.
            if (!isDuplicateValueError(error)) throw error;
            const again = (await repo.listChoicesOf(found.rut, built.contratoId)).find((item) => item.fields.Clave === clave);
            if (again) await repo.updateChoice(again.id, fields);
          }
        }
        guardadas += 1;
      }
      return { ok: true, guardadas, rechazadas, message: rechazadas > 0 ? 'Algunos días ya cerraron y no se pudieron cambiar.' : '' };
    }
  };
}

const ACTIONS = { resolve: 'resolve', lookup: 'lookup', save: 'save' };

module.exports = { createHandlers, ACTIONS, GENERIC_ERROR };
