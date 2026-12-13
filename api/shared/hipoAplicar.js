/**
 * Elecciones hipocalóricas → Solicitudes, solas (mismo resultado que «Aplicar a Solicitudes» del ERP: planTotemHipo + saveTotemHipoMeals).
 *
 * Cada vez que un trabajador elige (tótem o celular) se recalcula, para su contrato, día y comida, cuántos eligieron «Hipocalórico»;
 * esa cantidad queda como solicitud hipocalórica vigente y se descuenta de la comida normal del mismo contrato y día.
 * Es idempotente: si ya está igual no escribe nada. Las filas anteriores no se editan: la nueva las REEMPLAZA (queda el historial).
 *
 * Nunca falla hacia quien eligió: cualquier problema se registra y se sigue (el ERP, al abrir Menú, corrige lo que falte).
 * Casos que NO se tocan solos (se dejan para el supervisor): empresa donde nadie eligió, contrato inexistente, sin tarifa hipocalórica, sin solicitud vigente ese día,
 * más de una fila vigente de la misma comida (ambiguo), o más hipocalóricos que comidas.
 */
const { diaNumber } = require('./menuCore');

const HIPO_TIPO = { Cena: 'Cena hipocalórica', Almuerzo: 'Almuerzo hipocalórico' };
const NOTA = { Cena: 'Cenas hipocalóricas elegidas por los trabajadores (automático)', Almuerzo: 'Almuerzos hipocalóricos elegidos por los trabajadores (automático)' };

const day = (value) => String(value || '').slice(0, 10);

/** Mismo criterio que requestStatus.ts del ERP (computeReplacedIds + isVigente) sobre filas de Graph ({ id, fields }). */
function vigentesDelDia(rows) {
  const isConfirmedProjection = (f) => f.OrigenSolicitud === 'Proyección automática' && f.EstadoSolicitud === 'Oficial';
  const replaced = new Set();
  const withClientRequest = new Set();
  const keyOf = (f) => `${f.ClienteId}|${f.ContratoId == null ? '' : f.ContratoId}|${day(f.FechaServicio)}`;
  rows.forEach((row) => {
    const f = row.fields;
    if (f.ReemplazaSolicitudId && f.EstadoSolicitud !== 'Extraordinaria pendiente' && f.EstadoSolicitud !== 'Anulada') replaced.add(Number(f.ReemplazaSolicitudId));
    if (f.EstadoSolicitud !== 'Arrastre automático' && f.EstadoSolicitud !== 'Anulada' && !isConfirmedProjection(f)) withClientRequest.add(keyOf(f));
  });
  rows.forEach((row) => {
    if (row.fields.EstadoSolicitud === 'Arrastre automático' && withClientRequest.has(keyOf(row.fields))) replaced.add(Number(row.id));
  });
  return rows.filter((row) => {
    if (replaced.has(Number(row.id))) return false;
    const estado = row.fields.EstadoSolicitud;
    return estado === 'Oficial'; // oficial-cliente y proyección confirmada; las sugeridas, pendientes y anuladas no cuentan
  });
}

/**
 * Dos pasadas casi al mismo tiempo (tótem y celular corren en instancias distintas del servidor) pueden dejar dos filas automáticas
 * vigentes de la misma comida (12-12 Orbit: tres copias 29/19; 13-12 Mecamin: 69/4 de las 06:29 y 68/5 de las 08:27, que reemplazó
 * solo a una de las copias). Si TODAS son de la pasada automática y del mismo grupo y hora, manda la más nueva (igual que el
 * «reemplazo real» del ERP): es la última cuenta hecha. Filas del cliente, o de grupos u horarios distintos, siguen siendo ambiguas.
 */
function sinCopias(rows) {
  if (rows.length < 2) return rows;
  const firma = (f) => [f.GrupoServicio || '', f.HoraServicio || ''].join('|');
  const primera = firma(rows[0].fields);
  // Solo copias hechas por esta misma pasada automática; dos filas iguales del cliente siguen siendo ambiguas.
  const automatica = (f) => String(f.SubmissionId || '').startsWith('auto-hipo-');
  if (!rows.every((row) => automatica(row.fields) && firma(row.fields) === primera)) return rows;
  return [rows.reduce((a, b) => (Number(b.id) > Number(a.id) ? b : a))];
}

/**
 * deps: {
 *   listChoices(contratoId, fecha, comida) → [{ id, fields: { Opcion } }]   elecciones de ese contrato/día/comida
 *   getContract(contratoId) → { id, fields } | undefined
 *   listRequests(contratoId) → [{ id, fields }]                            solicitudes del contrato (cualquier día)
 *   ratePrice(contratoId, tipo) → number | undefined                        precio neto de la tarifa ACTIVA (undefined = no tiene)
 *   createRequest(fields)
 *   now?, log?
 * }
 */
function createHipoApplier(deps) {
  const now = deps.now || (() => new Date());
  const log = deps.log || (() => {});
  const recheckMs = deps.recheckMs === undefined ? 4000 : deps.recheckMs;
  const states = new Map();
  // Lo que esta pasada acaba de escribir: SharePoint tarda unos segundos en devolverlo al listar, y la pasada siguiente
  // (otra persona eligió justo después) partía de la fila anterior y dejaba una copia (12-12 Orbit, 13-12 Mecamin).
  const recientes = new Map();
  const MEMO_MS = 120000;

  async function applyOnce({ contratoId, fecha, comida }) {
    const hipoTipo = HIPO_TIPO[comida];
    if (!hipoTipo) return { skip: 'comida' };
    const contract = await deps.getContract(contratoId);
    if (!contract) return { skip: 'contrato' };
    const precioHipo = await deps.ratePrice(contratoId, hipoTipo);
    if (precioHipo === undefined) return { skip: 'sin tarifa hipocalórica' };

    const choices = await deps.listChoices(contratoId, fecha, comida);
    // Si NADIE de esa empresa eligió (no usa el tótem ni el QR, ej. Lisoni), lo que pidió el cliente no se toca.
    if (choices.length === 0) return { skip: 'nadie eligió' };
    const hipoTotal = choices.filter((item) => item.fields.Opcion === 'Hipocalórico').length;

    const key = `${contratoId}|${fecha}|${comida}`;
    const listed = (await deps.listRequests(contratoId)).filter((row) => day(row.fields.FechaServicio) === fecha);
    const memo = (recientes.get(key) || []).filter((row) => now().getTime() - row.at < MEMO_MS);
    recientes.set(key, memo);
    const known = new Set(listed.map((row) => String(row.id)));
    const dayRows = listed.concat(memo.filter((row) => !known.has(String(row.id))).map((row) => ({ id: row.id, fields: row.fields })));
    const vigentes = vigentesDelDia(dayRows);
    const normalesTodas = vigentes.filter((row) => row.fields.TipoServicio === comida);
    const hiposTodas = vigentes.filter((row) => row.fields.TipoServicio === hipoTipo);
    const normales = sinCopias(normalesTodas);
    const hipos = sinCopias(hiposTodas);
    if (normales.length > 1 || hipos.length > 1) return { skip: 'ambiguo' };
    // Si quedaron copias automáticas (dos pasadas en instancias distintas del servidor), las viejas se anulan para que
    // el ERP y la pantalla de Producción vean una sola fila.
    const anuladas = await anularCopias(dayRows, normalesTodas.concat(hiposTodas).filter((row) => row !== normales[0] && row !== hipos[0]));
    const normalActual = normales[0];
    const hipoActual = hipos[0];
    if (!normalActual && !hipoActual) return { skip: 'sin solicitud vigente' };

    const hipoAnterior = hipoActual ? Number(hipoActual.fields.CantidadOficial) || 0 : 0;
    const normalAnterior = normalActual ? Number(normalActual.fields.CantidadOficial) || 0 : 0;
    const delDia = normalAnterior + hipoAnterior;
    if (hipoTotal > delDia) return { skip: 'más hipocalóricos que comidas', hipoTotal, delDia };
    if (hipoTotal === hipoAnterior) return anuladas.length ? { sinCambios: true, hipoTotal, anuladas } : { sinCambios: true, hipoTotal };

    const normalNueva = delDia - hipoTotal;
    const submissionId = `auto-hipo-${now().getTime()}-${Math.random().toString(36).slice(2, 8)}`;
    const stamp = now().toISOString();
    const base = normalActual || hipoActual;
    const row = (tipo, cantidad, anterior, precio, sufijo) => {
      const f = {
        Title: `Elección trabajadores · ${tipo}`,
        ClienteId: base.fields.ClienteId,
        ContratoId: contratoId,
        ContratoServicio: contract.fields.ContratoServicio,
        FechaServicio: (anterior || base).fields.FechaServicio, // misma fecha (con su hora) que la fila de la comida normal del día
        TipoServicio: tipo,
        CantidadOficial: cantidad,
        OrigenSolicitud: 'Cliente',
        EstadoSolicitud: 'Oficial',
        PrecioUnitario: precio,
        SolicitanteNombre: 'Elección de los trabajadores',
        FechaRecepcion: stamp,
        VersionSolicitud: (anterior ? Number(anterior.fields.VersionSolicitud) || 0 : 0) + 1,
        CanalIngreso: 'Corrección interna',
        FueraDePlazo: false,
        SubmissionId: submissionId,
        ClaveFila: `${submissionId}-${sufijo}`,
        Observacion: 'Elección de trabajadores (automático)'
      };
      const hora = (anterior && anterior.fields.HoraServicio) || (normalActual && normalActual.fields.HoraServicio);
      if (hora) f.HoraServicio = hora;
      const establecimiento = (anterior && anterior.fields.EstablecimientoId) || (base.fields.EstablecimientoId);
      if (establecimiento) f.EstablecimientoId = establecimiento;
      if (anterior) { f.TipoSolicitud = 'Reemplazo'; f.MotivoReemplazo = NOTA[comida]; f.ReemplazaSolicitudId = Number(anterior.id); }
      return f;
    };
    const crear = async (fields) => {
      const created = await deps.createRequest(fields);
      const id = created && created.id != null ? String(created.id) : undefined;
      if (id) memo.push({ id, fields: { ...fields }, at: now().getTime() });
    };
    // Primero la hipocalórica y después la comida normal (igual que el ERP).
    await crear(row(hipoTipo, hipoTotal, hipoActual, hipoActual ? Number(hipoActual.fields.PrecioUnitario) || precioHipo : precioHipo, 'hipo'));
    if (normalNueva !== normalAnterior) {
      await crear(row(comida, normalNueva, normalActual, normalActual ? Number(normalActual.fields.PrecioUnitario) || 0 : 0, 'normal'));
    }
    return { aplicado: true, hipoNueva: hipoTotal, normalNueva, anuladas };
  }

  /**
   * Anula copias automáticas viejas. Solo si lo que cada copia reemplazaba sigue reemplazado por otra fila
   * (así anular nunca «revive» una solicitud anterior). Sin updateRequest (pruebas antiguas) no hace nada.
   */
  async function anularCopias(dayRows, copias) {
    if (!deps.updateRequest || copias.length === 0) return [];
    const done = [];
    for (const copia of copias) {
      if (!String(copia.fields.SubmissionId || '').startsWith('auto-hipo-')) continue;
      const target = Number(copia.fields.ReemplazaSolicitudId);
      const cubierto = !target || dayRows.some((row) => row !== copia && Number(row.fields.ReemplazaSolicitudId) === target
        && row.fields.EstadoSolicitud !== 'Anulada' && row.fields.EstadoSolicitud !== 'Extraordinaria pendiente');
      if (!cubierto) continue;
      try {
        await deps.updateRequest(copia.id, { EstadoSolicitud: 'Anulada', Observacion: 'Copia repetida de la elección automática; manda la más nueva' });
        copia.fields.EstadoSolicitud = 'Anulada';
        done.push(String(copia.id));
      } catch (error) {
        log(`No se pudo anular la copia ${copia.id}: ${error && error.message ? error.message : error}`);
      }
    }
    return done;
  }

  /**
   * Aplica y, si llegaron más elecciones mientras tanto, repite (varias personas eligen casi a la vez: una sola pasada corre,
   * las demás solo avisan «hay más» y la que corre vuelve a contar). Nunca lanza error.
   */
  async function apply(params) {
    const key = `${params.contratoId}|${params.fecha}|${params.comida}`;
    const state = states.get(key) || { running: false, again: false };
    states.set(key, state);
    if (state.running) { state.again = true; return { enCurso: true }; }
    state.running = true;
    let last;
    try {
      let revisado = false;
      do {
        state.again = false;
        try {
          last = await applyOnce(params);
        } catch (error) {
          log(`No se pudo pasar lo elegido a Solicitudes (${key}): ${error && error.message ? error.message : error}`);
          last = { error: true };
        }
        // Después de escribir, una revisión unos segundos más tarde: si otra instancia escribió a la vez, se cuenta de nuevo
        // y se anula la copia vieja.
        if (!state.again && !revisado && last && last.aplicado && recheckMs > 0) {
          revisado = true;
          await new Promise((resolve) => setTimeout(resolve, recheckMs));
          state.again = true;
        }
      } while (state.again);
    } finally {
      state.running = false;
    }
    return last;
  }

  return { apply, applyOnce };
}

/** Dependencias reales (Graph). Se cargan al usarse para que las pruebas no necesiten SharePoint. */
function realDeps(log) {
  const graph = require('./graph');
  const repository = require('./repository');
  return {
    log,
    getContract: (id) => repository.getContract(id),
    ratePrice: async (contratoId, tipo) => {
      const prices = await repository.getActiveRatePrices(contratoId);
      return Object.prototype.hasOwnProperty.call(prices, tipo) ? prices[tipo] : undefined;
    },
    listChoices: (contratoId, fecha, comida) => graph.getAllListItems('ICH_MENU_ELECCIONES', `filter=fields/Dia eq ${diaNumber(fecha)} and fields/ContratoId eq ${Number(contratoId)}&top=999`)
      .then((items) => items.filter((item) => item.fields.Comida === comida)),
    listRequests: (contratoId) => graph.getAllListItems('ICH_SOLICITUDES_SERVICIO', `filter=fields/ContratoId eq ${Number(contratoId)}&top=999`),
    createRequest: (fields) => repository.createServiceRequest(fields),
    updateRequest: (id, fields) => graph.updateListItem('ICH_SOLICITUDES_SERVICIO', id, fields)
  };
}

/** Espera como máximo `ms` (la pasada sigue sola si tarda más): para no hacer esperar de más a quien está frente al tótem. */
function withBudget(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, ms))]);
}

let compartido;
/** Un solo aplicador para tótem y celular (mismo candado y misma memoria cuando corren en el mismo servidor). */
function sharedApplier(log) {
  if (!compartido) compartido = createHipoApplier(realDeps(log));
  return compartido;
}

module.exports = { createHipoApplier, realDeps, sharedApplier, vigentesDelDia, sinCopias, withBudget };
