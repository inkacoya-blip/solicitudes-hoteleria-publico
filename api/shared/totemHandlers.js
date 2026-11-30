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
 *    (ICH_TOTEM_HORARIOS: general y por empresa). Fuera de todos los horarios no imprime, salvo que el supervisor toque una comida.
 *  - Desayuno: «Reforzado» si el contrato tiene tarifa de desayuno reforzado y no de desayuno normal.
 *  - Normal o hipocalórico = lo que el trabajador eligió en el celular (sin elección = Normal). Desde el tótem no se cambia.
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
  const repo = deps.repo;
  const nowFn = deps.now || (() => new Date());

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
      return { ok: true, comida: core.totemMealIn(chileWallClock(now).slice(11, 16), horarios), comidas: core.TOTEM_COMIDAS, hora: core.chileStamp(now), menus, horarios };
    },

    /**
     * Pasó un carnet: devuelve el vale a imprimir (y lo deja registrado).
     * body: { token, codigo, comida?, contratoId? }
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

      // La comida la fija el supervisor si tocó una; si no, la hora y el horario de la empresa de esta persona.
      let comida = core.TOTEM_COMIDAS.includes(body.comida) ? body.comida : '';
      if (!comida) {
        const windows = core.totemWindows(await repo.listTotemSchedules().catch(() => []), contratoId);
        comida = core.totemMealIn(chileWallClock(now).slice(11, 16), windows);
        if (!comida) return { ok: false, fueraHorario: true, message: `Fuera de horario. ${core.totemWindowsText(windows)}` };
      }

      const types = core.activeTypesOn(await repo.listActiveRates(contratoId), fecha);
      // ¿Esta empresa tiene hipocalórico de esta comida? (solo almuerzo y cena)
      let hipoOk = false;
      if (comida !== 'Desayuno') {
        const offered = core.mealsOffered(types).find((m) => m.comida === comida);
        hipoOk = Boolean(offered && offered.opciones.includes('Hipocalórico'));
      }
      const reforzado = comida === 'Desayuno' && types.includes('Desayuno reforzado') && !types.includes('Desayuno');

      // Lo que eligió en el celular (sin elección = Normal).
      let elegida = 'Normal';
      if (hipoOk) {
        const choices = await repo.listChoicesOf(rut, contratoId);
        const found = choices.find((item) => item.fields.Clave === core.claveEleccion(rut, contratoId, fecha, comida));
        if (found && found.fields.Opcion === 'Hipocalórico') elegida = 'Hipocalórico';
      }

      const opcion = reforzado ? 'Reforzado' : elegida;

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
        return { ...base, duplicado: { opcion: existing.fields.Opcion, hora: existing.fields.Impreso || '' }, opcion: existing.fields.Opcion };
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
        return { ...base, duplicado: { opcion: again ? again.fields.Opcion : opcion, hora: again ? again.fields.Impreso || '' : '' }, opcion: again ? again.fields.Opcion : opcion };
      }
      return { ...base, opcion, fechaHora: core.chileStamp(now) };
    }
  };
}

const ACTIONS = { resolve: 'resolve', vale: 'vale' };

module.exports = { createTotemHandlers, ACTIONS, GENERIC_ERROR };
