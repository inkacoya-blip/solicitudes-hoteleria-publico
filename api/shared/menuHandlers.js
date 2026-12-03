/**
 * Acciones de la página de menú por trabajador (/api/menu/<acción>).
 * Se arma con `createHandlers(deps)` para probarla completa con un SharePoint simulado.
 *
 * Reglas que NO se negocian en el servidor (el celular solo las muestra):
 *  - Hay dos tipos de enlace: el GENERAL (un solo QR para todas las empresas, sin contrato) y el de un contrato.
 *    En ambos el trabajador se identifica con su RUT, que debe estar en la lista de comensales. Con el enlace general
 *    el RUT decide la empresa; si la misma persona figura en más de un contrato, elige cuál. No es una página abierta
 *    a cualquiera.
 *  - El celular nunca decide contrato ni qué comidas hay: todo se recalcula aquí (tarifas activas,
 *    días de servicio, hora de corte). El contrato que manda el celular solo vale si está entre los de ese RUT.
 *  - Pasada la hora de corte, el día ya no se puede cambiar.
 *  - Se guarda solo RUT + fecha + comida + opción (Normal o Hipocalórico): nada de salud en texto libre.
 *  - Intentos fallidos de RUT limitados (mejor esfuerzo, en memoria de la instancia): por enlace en los de contrato,
 *    por enlace y dispositivo (IP) en el general, para que un curioso no bloquee a todos.
 */
const { hashToken } = require('./hash');
const core = require('./menuCore');
const { horarioFormFor } = require('./horarioForm');

const GENERIC_INVALID = { ok: false, message: 'Enlace no válido.' };
const GENERIC_ERROR = { ok: false, message: 'No fue posible completar la acción. Inténtalo de nuevo.' };
const NOT_LISTED = { ok: false, notListed: true, message: 'No encontramos ese RUT en la lista. Revisa que esté bien escrito o avisa a tu supervisor.' };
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
    if (f.Estado !== 'Activo' || expired || f.Title === core.TOTEM_TITLE) return null;
    return channel;
  }

  const isGeneral = (channel) => !Number(channel.fields.ContratoId);

  /** Etiqueta para que la persona reconozca su empresa (solo se muestra a quien ya puso su RUT). */
  async function labelOf(diner) {
    const f = diner.fields;
    const [name, contract] = await Promise.all([
      repo.getClientName(Number(f.ClienteId)).catch(() => ''),
      repo.getContract(Number(f.ContratoId)).catch(() => undefined)
    ]);
    const apodo = contract && contract.fields && contract.fields.ApodoServicio ? ` · ${contract.fields.ApodoServicio}` : '';
    return `${name || f.Empresa || ''}${apodo}`.trim();
  }

  /**
   * RUT → la persona (y su contrato). Con enlace de contrato, solo ese contrato. Con el general, cualquiera;
   * si hay varios contratos y no vino `contratoId`, devuelve la lista para que elija.
   */
  async function dinerFor(channel, body, nowMs, meta) {
    const key = isGeneral(channel) ? `${channel.id}|${(meta && meta.ip) || '?'}` : String(channel.id);
    if (tooMany(key, nowMs)) return { error: TOO_MANY };
    const rut = core.normalizeRut(body && body.rut);
    if (!core.validateRut(rut)) {
      registerFail(key, nowMs);
      return { error: { ok: false, message: 'El RUT no es válido. Escríbelo completo, con su dígito verificador.' } };
    }
    let candidates = await repo.findDiners(rut);
    candidates = candidates.filter((d) => Number(d.fields.ContratoId) > 0 && d.fields.Activo !== false);
    if (!isGeneral(channel)) candidates = candidates.filter((d) => Number(d.fields.ContratoId) === Number(channel.fields.ContratoId));
    if (candidates.length === 0) {
      registerFail(key, nowMs);
      return { error: NOT_LISTED };
    }
    const wanted = Number(body && body.contratoId);
    let diner;
    if (wanted) diner = candidates.find((d) => Number(d.fields.ContratoId) === wanted);
    else if (candidates.length === 1) diner = candidates[0];
    if (!diner && wanted) {
      registerFail(key, nowMs);
      return { error: NOT_LISTED };
    }
    if (!diner) {
      const opciones = [];
      for (const d of candidates) opciones.push({ contratoId: Number(d.fields.ContratoId), etiqueta: await labelOf(d) });
      return { rut, choose: opciones, first: candidates[0] };
    }
    return { rut, diner };
  }

  /** Días editables con lo que se ofrece cada día, lo que el trabajador ya eligió y el menú de la minuta si existe. */
  async function buildDays(channel, diner, rut, now) {
    const contratoId = Number(diner.fields.ContratoId);
    const contract = await repo.getContract(contratoId);
    const days = core.editableDays(now, undefined, contract && contract.fields.DiasServicio);
    if (days.length === 0) return { days: [], choiceByClave: {}, contratoId };
    const [rates, choices, menus, requests] = await Promise.all([
      repo.listActiveRates(contratoId),
      repo.listChoicesOf(rut, contratoId),
      repo.listMenusBetween(days[0], days[days.length - 1]).catch(() => []),
      // Si no se puede leer, no se avisa nada (mejor callar que decir algo falso).
      repo.listRequestsSince(contratoId, days[0]).catch(() => undefined)
    ]);
    const withRequest = requests ? core.mealsWithRequest(requests) : undefined;
    const byHorario = Boolean(contract && horarioFormFor(contract.fields.FormularioPorHorario, days[0]));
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
            menuHipo: meal.opciones.includes('Hipocalórico') ? text.hipo : '',
            // true = la empresa aún no cargó su solicitud de esta comida ese día (no aplica a contratos que piden por horario).
            sinSolicitud: withRequest !== undefined && !byHorario && !withRequest.has(`${fecha}|${meal.comida}`)
          };
        })
      });
    });
    return { days: out, choiceByClave: byClave, contratoId };
  }

  return {
    /** Token → nombre de la empresa (vacío en el enlace general) y hora de corte. Nada más: no revela nombres ni listas. */
    async resolve(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const general = isGeneral(channel);
      const empresa = general ? '' : await repo.getClientName(Number(channel.fields.ClienteId));
      return {
        ok: true,
        general,
        empresa: empresa || '',
        horaCorte: core.horaCorteOf(undefined),
        maxDias: core.MAX_DIAS_ADELANTE
      };
    },

    /** Token + RUT (+ contrato si eligió) → primer nombre, su empresa y los días que puede elegir. */
    async lookup(body, meta) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const found = await dinerFor(channel, body, now.getTime(), meta);
      if (found.error) return found.error;
      const nombreDe = (d) => String(d.fields.Nombres || '').trim().split(/\s+/)[0] || '';
      if (found.choose) return { ok: true, escoger: found.choose, nombre: nombreDe(found.first), horaCorte: core.horaCorteOf(undefined) };
      const built = await buildDays(channel, found.diner, found.rut, now);
      return {
        ok: true,
        nombre: nombreDe(found.diner),
        empresa: await labelOf(found.diner),
        contratoId: built.contratoId,
        dias: built.days || [],
        horaCorte: core.horaCorteOf(undefined)
      };
    },

    /** Token + RUT + elecciones → guarda solo lo que cambió y que todavía se puede cambiar. */
    async save(body, meta) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const found = await dinerFor(channel, body, now.getTime(), meta);
      if (found.error) return found.error;
      if (found.choose) return { ok: false, message: 'Elige primero tu empresa.' };
      const built = await buildDays(channel, found.diner, found.rut, now);
      const allowed = {};
      (built.days || []).forEach((day) => day.comidas.forEach((meal) => { allowed[`${day.fecha}|${meal.comida}`] = meal.opciones; }));
      const checked = core.validateChoices(body.elecciones, allowed);
      const validas = checked.validas;
      const rechazadas = checked.rechazadas;
      let guardadas = 0;
      const changedMeals = new Map();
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
              ClienteId: Number(found.diner.fields.ClienteId) || undefined,
              ContratoId: built.contratoId,
              Comida: choice.comida,
              ...fields
            });
          } catch (error) {
            // Doble toque (o el tótem justo antes): la otra solicitud ya creó la fila. Se vuelve a leer y la última elección reemplaza a la anterior.
            if (!isDuplicateValueError(error)) throw error;
            const again = (await repo.listChoicesOf(found.rut, built.contratoId)).find((item) => item.fields.Clave === clave);
            if (again) await repo.updateChoice(again.id, fields);
          }
        }
        guardadas += 1;
        changedMeals.set(`${choice.fecha}|${choice.comida}`, { fecha: choice.fecha, comida: choice.comida });
      }
      // Lo elegido pasa solo a Solicitudes (descuenta de la comida normal y suma a la hipocalórica). Nunca hace fallar el guardado.
      if (deps.applyHipo) {
        for (const meal of changedMeals.values()) {
          try { await deps.applyHipo({ contratoId: built.contratoId, fecha: meal.fecha, comida: meal.comida }); } catch (error) { /* el ERP lo corrige al abrir Menú */ }
        }
      }
      return { ok: true, guardadas, rechazadas, message: rechazadas > 0 ? 'Algunos días ya cerraron y no se pudieron cambiar.' : '' };
    }
  };
}

const ACTIONS = { resolve: 'resolve', lookup: 'lookup', save: 'save' };

module.exports = { createHandlers, ACTIONS, GENERIC_ERROR };
