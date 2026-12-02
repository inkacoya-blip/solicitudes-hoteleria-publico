/**
 * Tótem del casino (/api/totem/<acción>): la tablet con pistola lectora y la impresora de vouchers.
 * Se arma con `createTotemHandlers(deps)` para probarlo completo con un SharePoint simulado.
 *
 * Reglas que se resuelven aquí (la tablet solo muestra y manda a imprimir):
 *  - La llave del tótem es un enlace secreto aparte del QR de los trabajadores (fila «Tótem» de ICH_MENU_CANALES);
 *    sin ella no se puede preguntar por nadie, porque el voucher lleva nombre completo y empresa.
 *  - El código que lee la pistola (QR del carnet = enlace del Registro Civil con el RUN) se convierte en RUT aquí.
 *  - Solo entra quien está en la lista de comensales. Si figura en varias empresas, se elige cuál.
 *  - La comida (desayuno, almuerzo o cena) sale de la hora de Chile y del horario de la empresa del trabajador
 *    (ICH_TOTEM_HORARIOS: general y por empresa). Fuera de todos los horarios no imprime. La tablet NO puede forzar otra comida.
 *  - Desayuno: «Reforzado» si el contrato tiene tarifa de desayuno reforzado y no de desayuno normal.
 *  - Normal o hipocalórico = lo que el trabajador eligió (sin elección = Normal). El voucher no permite cambiarlo.
 *  - La CENA (y solo la cena) también se elige en el tótem, al pasar el carnet, igual que en el celular: hasta las 10:00 de hoy; la última elección
 *    reemplaza a la anterior (también la del celular). Acción `eleccion`.
 *  - UN solo vale por RUT, día y comida, sin excepciones: si pasa de nuevo, no imprime y avisa. Además la lista
 *    de vales no admite la misma clave dos veces, así que ni dos lecturas simultáneas generan dos vouchers.
 */
const { hashToken } = require('./hash');
const core = require('./menuCore');
const { chileWallClock } = require('./time');

const GENERIC_INVALID = { ok: false, invalido: true, message: 'Llave del tótem no válida. Pide una nueva al administrador.' };
const GENERIC_ERROR = { ok: false, message: 'No fue posible completar la acción. Inténtalo de nuevo.' };

function isDuplicateValueError(error) {
  const detail = String((error && error.detail) || '').toLowerCase();
  return detail.includes('already has the value') || detail.includes('valor único') || detail.includes('unique');
}

function createTotemHandlers(deps) {
  const rawRepo = deps.repo;
  const nowFn = deps.now || (() => new Date());

  /**
   * Velocidad: lo que casi no cambia (llave del tótem, horarios, tarifas, nombres de empresa, lista de comensales) se guarda
   * en memoria unos segundos para no ir a SharePoint en cada carnet. Solo se activa si se entrega `cacheMs` (la Function lo hace;
   * las pruebas no, para ver siempre los datos al día). Lo que cambia con cada pasada (vales y elecciones) nunca se guarda.
   */
  const cacheMs = Number(deps.cacheMs) || 0;
  const memo = new Map();
  const cached = (key, fn) => {
    if (!cacheMs) return fn();
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < cacheMs) return hit.value;
    const value = Promise.resolve(fn()).catch((error) => { memo.delete(key); throw error; });
    memo.set(key, { at: Date.now(), value });
    if (memo.size > 500) memo.delete(memo.keys().next().value);
    return value;
  };
  const repo = Object.assign({}, rawRepo, {
    findChannelByTokenHash: (hash) => cached('ch|' + hash, () => rawRepo.findChannelByTokenHash(hash)),
    listTotemSchedules: () => cached('sch', () => rawRepo.listTotemSchedules()),
    listActiveRates: (id) => cached('rt|' + id, () => rawRepo.listActiveRates(id)),
    findDiners: (rut) => cached('dn|' + rut, () => rawRepo.findDiners(rut)),
    getClientName: (id) => cached('cl|' + id, () => rawRepo.getClientName(id)),
    getContract: (id) => cached('ct|' + id, () => rawRepo.getContract(id))
  });

  async function channelFor(body) {
    const token = body && typeof body.token === 'string' ? body.token.trim() : '';
    if (!token) return null;
    const channel = await repo.findChannelByTokenHash(hashToken(token));
    if (!channel) return null;
    const f = channel.fields;
    const expired = Boolean(f.FechaExpiracion) && new Date(f.FechaExpiracion).getTime() < nowFn().getTime();
    if (f.Title !== core.TOTEM_TITLE || f.Estado !== 'Activo' || expired) return null;
    return channel;
  }

  async function etiqueta(diner) {
    const f = diner.fields;
    const [name, contract] = await Promise.all([
      repo.getClientName(Number(f.ClienteId)).catch(() => ''),
      repo.getContract(Number(f.ContratoId)).catch(() => undefined)
    ]);
    const apodo = contract && contract.fields && contract.fields.ApodoServicio ? ` · ${contract.fields.ApodoServicio}` : '';
    return `${name || f.Empresa || ''}${apodo}`.trim();
  }

  /**
   * ¿Puede esta persona elegir hoy su cena aquí? Solo la cena, solo si su empresa tiene cena hipocalórica y hasta las
   * 10:00 de hoy (hora de Chile). Si ya había elegido (celular o tótem) puede cambiarla: la nueva reemplaza a la anterior.
   * Devuelve { comida, opciones, contratoId, actual, choiceId } si puede elegir, o undefined.
   */
  async function cenaChoice(rut, contratoId, fecha, types, now, choices) {
    const offered = core.mealsOffered(types).find((m) => m.comida === 'Cena');
    if (!offered || !offered.opciones.includes('Hipocalórico')) return undefined;
    const clave = core.claveEleccion(rut, contratoId, fecha, 'Cena');
    const found = (choices || await repo.listChoicesOf(rut, contratoId)).find((item) => item.fields.Clave === clave);
    if (core.cutoffPassed(fecha, undefined, now)) return undefined;
    return { comida: 'Cena', opciones: ['Normal', 'Hipocalórico'], contratoId, actual: found ? found.fields.Opcion : null, choiceId: found ? found.id : undefined };
  }

  /** Guarda (o reemplaza) la cena elegida hoy. `info` es lo que devuelve cenaChoice. */
  async function saveCena(rut, diner, contratoId, fecha, info, opcion, now) {
    const clave = core.claveEleccion(rut, contratoId, fecha, 'Cena');
    if (info.choiceId) {
      if (info.actual !== opcion) await repo.updateChoice(info.choiceId, { Opcion: opcion, Registrado: now.toISOString(), Canal: 'Tótem' });
      return;
    }
    try {
      await repo.createChoice({
        Title: clave,
        Clave: clave,
        Rut: rut,
        Dia: core.diaNumber(fecha),
        Fecha: fecha,
        ClienteId: Number(diner.fields.ClienteId) || undefined,
        ContratoId: contratoId,
        Comida: 'Cena',
        Opcion: opcion,
        Registrado: now.toISOString(),
        Canal: 'Tótem'
      });
    } catch (error) {
      // Dos toques casi juntos (o el celular justo antes): la fila ya existe; se actualiza con la elección de ahora.
      if (!isDuplicateValueError(error)) throw error;
      const again = (await repo.listChoicesOf(rut, contratoId)).find((item) => item.fields.Clave === clave);
      if (again) await repo.updateChoice(again.id, { Opcion: opcion, Registrado: now.toISOString(), Canal: 'Tótem' });
    }
  }

  /**
   * Versión de la pantalla del tótem que entiende «pideCena». Una pantalla más vieja (la tablet no se recargó) no manda
   * `cliente`: a esa se le registra el vale al tiro, como antes, para que nunca quede un desayuno entregado sin registrar.
   * La pantalla compara este número en cada consulta (cada minuto) y se recarga sola si es más nuevo.
   */
  const TOTEM_CLIENT_VERSION = 2;

  const fullName = (diner) => `${String(diner.fields.Nombres || '').trim()} ${String(diner.fields.Apellidos || '').trim()}`.trim();

  return {
    /** Valida la llave y dice qué comida toca ahora (la tablet lo consulta al abrir y cada minuto). */
    async resolve(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const fecha = chileWallClock(now).slice(0, 10);
      // Menú del día (de la minuta vigente) para mostrarlo en la pantalla, como lo hace el tótem actual. Si no se puede leer, se omite.
      const minutas = await repo.listMenusBetween(fecha, fecha).catch(() => []);
      const minuta = minutas.find((item) => String(item.fields.Fecha || '').slice(0, 10) === fecha);
      const menus = {};
      ['Almuerzo', 'Cena'].forEach((comida) => {
        const text = core.menuText(minuta, comida);
        if (text.normal || text.hipo) menus[comida] = text;
      });
      const schedules = await repo.listTotemSchedules().catch(() => []);
      const horarios = core.totemWindows(schedules, 0);
      // A la tablet solo va el horario visible; el término real (hasta cuándo se puede sacar ticket) es interno.
      const horaChile = chileWallClock(now).slice(11, 16);
      return { ok: true, version: TOTEM_CLIENT_VERSION, comida: core.totemMealIn(horaChile, horarios), proximaApertura: core.totemNextOpening(horaChile, horarios), comidas: core.TOTEM_COMIDAS, hora: core.chileStamp(now), menus, horarios: core.totemWindowsPublic(horarios) };
    },

    /**
     * Pasó un carnet: devuelve el vale a imprimir (y lo deja registrado).
     * body: { token, codigo, comida?, contratoId?, cena? }
     * Desayuno de alguien cuya empresa tiene cena hipocalórica (hasta las 10:00): la primera pasada NO registra nada y
     * responde `pideCena`; el tótem muestra «Cena normal / Cena hipocalórica» y vuelve a llamar con `cena`. Recién ahí
     * se guarda la cena elegida y se registra el desayuno (César, 01-12-2026). Si no elige, no queda nada registrado.
     */
    async vale(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();

      const rut = core.parseScannedRut(body.codigo);
      if (!rut) return { ok: false, sinRut: true, message: 'No pude leer el RUT. Pasa el carnet de nuevo o escríbelo.' };

      let candidates = await repo.findDiners(rut);
      candidates = candidates.filter((d) => Number(d.fields.ContratoId) > 0 && d.fields.Activo !== false);
      if (candidates.length === 0) {
        return { ok: false, noListado: true, rut: core.formatRut(rut), message: 'No está en la lista de comensales. Avisa al supervisor.' };
      }

      const wanted = Number(body.contratoId);
      let diner;
      if (wanted) diner = candidates.find((d) => Number(d.fields.ContratoId) === wanted);
      else if (candidates.length === 1) diner = candidates[0];
      if (!diner && wanted) return { ok: false, noListado: true, rut: core.formatRut(rut), message: 'No está en la lista de comensales. Avisa al supervisor.' };
      if (!diner) {
        const opciones = [];
        for (const d of candidates) opciones.push({ contratoId: Number(d.fields.ContratoId), etiqueta: await etiqueta(d) });
        return { ok: true, escoger: opciones, nombre: fullName(candidates[0]), rut: core.formatRut(rut) };
      }

      const fecha = chileWallClock(now).slice(0, 10);
      const contratoId = Number(diner.fields.ContratoId);

      // La comida SOLO la decide la hora de Chile y el horario de la empresa de esta persona. Nadie puede forzarla desde la tablet
      // (el campo «comida» que mande el navegador se ignora): así no sale una cena a mediodía por un toque equivocado.
      // Todo lo que hace falta se lee en paralelo para que el voucher salga lo más rápido posible.
      const [schedules, rates, choices] = await Promise.all([
        repo.listTotemSchedules().catch(() => []),
        repo.listActiveRates(contratoId),
        repo.listChoicesOf(rut, contratoId)
      ]);
      const windows = core.totemWindows(schedules, contratoId);
      const comida = core.totemMealIn(chileWallClock(now).slice(11, 16), windows);
      if (!comida) {
        const proximaApertura = core.totemNextOpening(chileWallClock(now).slice(11, 16), windows);
        return { ok: false, fueraHorario: true, proximaApertura, message: `Servicio no disponible hasta las ${proximaApertura}. Disculpe las molestias. Equipo Inka Coya` };
      }

      const types = core.activeTypesOn(rates, fecha);
      // ¿Esta empresa tiene hipocalórico de esta comida? (solo almuerzo y cena)
      let hipoOk = false;
      if (comida !== 'Desayuno') {
        const offered = core.mealsOffered(types).find((m) => m.comida === comida);
        hipoOk = Boolean(offered && offered.opciones.includes('Hipocalórico'));
      }
      // La cena se elige solo al pasar por el desayuno (y hasta las 10:00). En el almuerzo y la cena ya no se ofrece elegir.
      const eleccion = comida === 'Desayuno' ? await cenaChoice(rut, contratoId, fecha, types, now, choices).catch(() => undefined) : undefined;
      const reforzado = comida === 'Desayuno' && types.includes('Desayuno reforzado') && !types.includes('Desayuno');

      // Lo que eligió en el celular (sin elección = Normal).
      let elegida = 'Normal';
      if (hipoOk) {
        const found = choices.find((item) => item.fields.Clave === core.claveEleccion(rut, contratoId, fecha, comida));
        if (found && found.fields.Opcion === 'Hipocalórico') elegida = 'Hipocalórico';
      }

      const opcion = reforzado ? 'Reforzado' : elegida;
      // Trazabilidad: el voucher del desayuno lleva escrita la cena que eligió (solo si su empresa tiene cena hipocalórica).
      let cena;
      if (comida === 'Desayuno') {
        const offeredCena = core.mealsOffered(types).find((m) => m.comida === 'Cena');
        if (offeredCena && offeredCena.opciones.includes('Hipocalórico')) {
          const foundCena = choices.find((item) => item.fields.Clave === core.claveEleccion(rut, contratoId, fecha, 'Cena'));
          cena = { opcion: foundCena && foundCena.fields.Opcion === 'Hipocalórico' ? 'Hipocalórico' : 'Normal' };
        }
      }

      const clave = `${rut}|${fecha}|${comida}`;
      const existing = await repo.findVoucher(clave);
      const base = {
        ok: true,
        nombre: fullName(diner),
        empresa: String(diner.fields.Empresa || '').trim() || await etiqueta(diner),
        rut: core.formatRut(rut),
        contratoId,
        comida,
        puedeHipo: hipoOk,
        elegida
      };

      // UN solo vale por RUT, día y comida: no hay forma de pedir otro desde el tótem.
      if (existing) {
        return { ...base, duplicado: { opcion: existing.fields.Opcion, hora: existing.fields.Impreso || '' }, opcion: existing.fields.Opcion, eleccion };
      }

      let cenaElegida;
      if (eleccion && Number(body.cliente) >= TOTEM_CLIENT_VERSION) {
        if (body.cena !== 'Normal' && body.cena !== 'Hipocalórico') {
          return { ...base, opcion, pideCena: true, eleccion };
        }
        await saveCena(rut, diner, contratoId, fecha, eleccion, body.cena, now);
        cenaElegida = { opcion: body.cena };
      }

      try {
        await repo.createVoucher({
          Title: clave,
          Clave: clave,
          Rut: rut,
          Dia: core.diaNumber(fecha),
          Fecha: fecha,
          Comida: comida,
          ClienteId: Number(diner.fields.ClienteId) || undefined,
          ContratoId: contratoId,
          Nombre: base.nombre,
          Empresa: base.empresa,
          Opcion: opcion,
          Impreso: now.toISOString()
        });
      } catch (error) {
        // Dos pasadas casi juntas: la otra ya creó el vale (la lista no admite repetidos). Se avisa como duplicado.
        if (!isDuplicateValueError(error)) throw error;
        const again = await repo.findVoucher(clave);
        return { ...base, duplicado: { opcion: again ? again.fields.Opcion : opcion, hora: again ? again.fields.Impreso || '' : '' }, opcion: again ? again.fields.Opcion : opcion, eleccion };
      }
      return { ...base, opcion, fechaHora: core.chileStamp(now), eleccion, cena: cenaElegida || cena };
    },

    /**
     * La persona toca «Normal» o «Hipocalórico» para su cena de hoy. Hasta las 10:00; la nueva reemplaza a la anterior.
     * body: { token, codigo, contratoId?, opcion }
     */
    async eleccion(body) {
      const channel = await channelFor(body);
      if (!channel) return GENERIC_INVALID;
      const now = nowFn();
      const rut = core.parseScannedRut(body.codigo);
      if (!rut) return { ok: false, sinRut: true, message: 'No pude leer el RUT. Pasa el carnet de nuevo.' };
      if (body.opcion !== 'Normal' && body.opcion !== 'Hipocalórico') return { ok: false, message: 'Opción no válida.' };
      const candidates = (await repo.findDiners(rut)).filter((d) => Number(d.fields.ContratoId) > 0 && d.fields.Activo !== false);
      const wanted = Number(body.contratoId);
      const diner = wanted ? candidates.find((d) => Number(d.fields.ContratoId) === wanted) : (candidates.length === 1 ? candidates[0] : undefined);
      if (!diner) return { ok: false, noListado: true, message: 'No está en la lista de comensales. Avisa al supervisor.' };
      const contratoId = Number(diner.fields.ContratoId);
      const fecha = chileWallClock(now).slice(0, 10);
      const types = core.activeTypesOn(await repo.listActiveRates(contratoId), fecha);
      const info = await cenaChoice(rut, contratoId, fecha, types, now);
      if (!info) return { ok: false, cerrada: true, message: 'Ya no se puede elegir la cena de hoy (pasaron las 10:00 o tu empresa no tiene cena hipocalórica).' };
      await saveCena(rut, diner, contratoId, fecha, info, body.opcion, now);
      return { ok: true, comida: 'Cena', opcion: body.opcion };
    }
  };
}

const ACTIONS = { resolve: 'resolve', vale: 'vale', eleccion: 'eleccion' };

module.exports = { createTotemHandlers, ACTIONS, GENERIC_ERROR };
