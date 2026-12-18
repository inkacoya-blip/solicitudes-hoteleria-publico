const { hashToken } = require('./hash');
const { chileWallClock } = require('./time');
const core = require('./fichaCore');

/**
 * Ficha de ingreso por link. Acciones:
 *  - resolve: token → { ok, cargo } (nada más: ni nombre ni RUT de nadie).
 *  - submit:  token + datos → guarda la ficha en la fila del link (Estado «Recibida»). Un solo envío por link.
 * La fila del link (ICH_FICHA_LINKS) la crea Irma desde el ERP con el RUT y el cargo; el RUT escrito en el
 * celular debe coincidir con ese RUT. Al 5° RUT equivocado el link se anula.
 */
const GENERIC_INVALID = { ok: false, message: 'Este link no es válido o ya se usó. Pide uno nuevo a RR.HH.' };
const MAX_INTENTOS = 5;
const ACTIONS = { resolve: 'resolve', submit: 'submit' };

function createHandlers(deps) {
  const { repo } = deps;
  const now = deps.now || (() => new Date());
  const log = deps.log || (() => {});

  async function activeLink(body) {
    const token = body && typeof body.token === 'string' ? body.token.trim() : '';
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    const link = await repo.findLinkByTokenHash(hashToken(token));
    if (!link) return null;
    const f = link.fields;
    const expired = !f.FechaExpiracion || new Date(f.FechaExpiracion).getTime() < now().getTime();
    if (f.Estado !== 'Activo' || expired) return null;
    return link;
  }

  async function resolve(body) {
    try {
      const link = await activeLink(body);
      if (!link) return GENERIC_INVALID;
      return {
        ok: true,
        cargo: link.fields.Cargo || '',
        opciones: {
          estadosCiviles: core.ESTADOS_CIVILES, afps: core.AFPS, tiposCuenta: core.TIPOS_CUENTA,
          tallas: core.TALLAS, tallasPantalon: core.TALLAS_PANTALON, tallasCalzado: core.TALLAS_CALZADO,
          preguntas: core.WORKER_FLAGS, declaracion: core.DECLARACION,
          parentescos: core.PARENTESCOS, nivelesEducacionales: core.NIVELES_EDUCACIONALES, gruposSanguineos: core.GRUPOS_SANGUINEOS,
          saludRespuestas: core.SALUD_RESPUESTAS, clasesLicencia: core.CLASES_LICENCIA
        }
      };
    } catch (error) {
      log(error);
      return GENERIC_INVALID;
    }
  }

  async function submit(body) {
    try {
      const link = await activeLink(body);
      if (!link) return GENERIC_INVALID;
      const today = chileWallClock(now()).slice(0, 10);
      const result = core.validateFicha(body.ficha, today);
      if (!result.ok) return { ok: false, message: result.message };
      const expected = core.normalizeRut(link.fields.Rut);
      if (result.value.ficha.rut !== expected) {
        const intentos = Number(link.fields.Intentos || 0) + 1;
        await repo.updateLink(link.id, intentos >= MAX_INTENTOS ? { Intentos: intentos, Estado: 'Anulado' } : { Intentos: intentos });
        return { ok: false, message: intentos >= MAX_INTENTOS ? GENERIC_INVALID.message : 'El RUT no coincide con el que registró RR.HH. Revísalo.' };
      }
      const datos = { ficha: result.value.ficha, flags: result.value.flags, declaracion: core.DECLARACION };
      await repo.updateLink(link.id, {
        Estado: 'Recibida',
        Title: `${result.value.ficha.nombres} ${result.value.ficha.apellidos}`.slice(0, 255),
        Datos: JSON.stringify(datos),
        RecibidaEn: chileWallClock(now())
      });
      return { ok: true, message: 'Listo, tu ficha llegó a RR.HH. Ellos te dirán qué documentos traer y qué exámenes hacerte.' };
    } catch (error) {
      log(error);
      return { ok: false, message: 'No se pudo enviar. Intenta de nuevo en unos minutos.' };
    }
  }

  return { resolve, submit };
}

module.exports = { createHandlers, ACTIONS, GENERIC_INVALID };
