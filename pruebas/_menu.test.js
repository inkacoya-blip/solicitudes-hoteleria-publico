const assert = require('assert');
const { hashToken } = require('../api/shared/hash');
const core = require('../api/shared/menuCore');
const { createHandlers } = require('../api/shared/menuHandlers');

// ---------- Reglas puras ----------
assert.strictEqual(core.normalizeRut('10.826.888-k'), '10826888K');
assert.strictEqual(core.validateRut('76.123.456-0'), true);
assert.strictEqual(core.validateRut('76.123.456-1'), false);
assert.strictEqual(core.validateRut('abc'), false);

// Corte: 10:00 DEL MISMO DÍA del servicio, hora de Chile (diciembre = UTC-3): la cena del 2-dic se elige hasta las 10:00 del 2-dic.
const at = (iso) => new Date(iso);
assert.strictEqual(core.cutoffPassed('2026-12-02', '10:00', at('2026-12-02T12:59:00Z')), false); // 09:59 Chile
assert.strictEqual(core.cutoffPassed('2026-12-02', '10:00', at('2026-12-02T13:01:00Z')), true);  // 10:01 Chile
assert.strictEqual(core.cutoffPassed('2026-12-02', undefined, at('2026-12-02T13:01:00Z')), true);  // por defecto 10:00
assert.strictEqual(core.cutoffPassed('2026-12-02', undefined, at('2026-12-01T23:30:00Z')), false); // la víspera a las 20:30 todavía se puede
assert.strictEqual(core.cutoffPassed('2026-12-02', '12:00', at('2026-12-02T13:01:00Z')), false);   // configurable

// Días editables: a las 09:00 del 1-dic todavía se puede el mismo 1-dic (hasta las 10:00) y hasta el 15-dic (14 días adelante).
let days = core.editableDays(at('2026-12-01T12:00:00Z'), undefined, undefined);
assert.strictEqual(days[0], '2026-12-01');
assert.strictEqual(days[days.length - 1], '2026-12-15');
// Pasadas las 10:00 del 1-dic, el 1-dic ya no se puede; el 2-dic sí.
days = core.editableDays(at('2026-12-01T13:30:00Z'), undefined, undefined);
assert.strictEqual(days[0], '2026-12-02');
// Solo los días de servicio del contrato (lunes a viernes).
days = core.editableDays(at('2026-12-01T13:30:00Z'), undefined, JSON.stringify(['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes']));
assert.ok(days.every((d) => { const w = new Date(d + 'T12:00:00Z').getUTCDay(); return w >= 1 && w <= 5; }));

// Comidas ofrecidas según tarifas: hipocalórico solo si el contrato lo tiene.
assert.deepStrictEqual(core.mealsOffered(['Almuerzo', 'Cena']).map((m) => m.opciones), [['Normal'], ['Normal']]);
assert.deepStrictEqual(core.mealsOffered(['Almuerzo', 'Cena', 'Cena hipocalórica']).map((m) => `${m.comida}:${m.opciones.length}`), ['Almuerzo:1', 'Cena:2']);
assert.deepStrictEqual(core.mealsOffered(['Desayuno']), []);
// Una tarifa que empieza en el futuro no cuenta.
assert.deepStrictEqual(core.activeTypesOn([{ tipo: 'Cena', desde: '' }, { tipo: 'Almuerzo', desde: '2026-12-10' }], '2026-12-05'), ['Cena']);

// ---------- Handlers con SharePoint simulado ----------
const TOKEN = 'token-de-prueba-mecamin';
const RUT_OK = '761234560';
let nextId = 100;
const db = {
  channels: [
    { id: '1', fields: { Estado: 'Activo', ClienteId: 5, ContratoId: 7, TokenHash: hashToken(TOKEN), HoraCorte: '20:00' } },
    { id: '2', fields: { Estado: 'Inactivo', ClienteId: 5, ContratoId: 7, TokenHash: hashToken('apagado') } }
  ],
  diners: [
    { id: '10', fields: { Rut: RUT_OK, Nombres: 'JUAN CARLOS', ClienteId: 5, ContratoId: 7, Activo: true } },
    { id: '11', fields: { Rut: '150179866', Nombres: 'OTRO', ClienteId: 6, ContratoId: 8, Activo: true } }, // otra empresa
    { id: '12', fields: { Rut: '108268883', Nombres: 'DADO DE BAJA', ContratoId: 7, Activo: false } }
  ],
  rates: [{ tipo: 'Almuerzo', desde: '' }, { tipo: 'Cena', desde: '' }, { tipo: 'Cena hipocalórica', desde: '' }, { tipo: 'Desayuno', desde: '' }],
  menus: [{ id: '900', fields: { Estado: 'Vigente', Fecha: '2026-12-02T00:00:00Z', AlmuerzoProteico: 'Pollo', CenaProteico: 'Pescado', CenaHipocalorica: 'Ensalada de atún' } }],
  choices: [],
  // Solicitudes del contrato: hay Cena vigente el 2-dic; el 3-dic la cena fue reemplazada por otra; el almuerzo del 2-dic es solo una sugerencia.
  requests: [
    { id: '500', fields: { TipoServicio: 'Cena', FechaServicio: '2026-12-02T00:00:00Z', EstadoSolicitud: 'Oficial', CantidadOficial: 30 } },
    { id: '501', fields: { TipoServicio: 'Cena', FechaServicio: '2026-12-03T00:00:00Z', EstadoSolicitud: 'Oficial', CantidadOficial: 30 } },
    { id: '502', fields: { TipoServicio: 'Cena', FechaServicio: '2026-12-03T00:00:00Z', EstadoSolicitud: 'Oficial', CantidadOficial: 25, ReemplazaSolicitudId: 501 } },
    { id: '503', fields: { TipoServicio: 'Almuerzo', FechaServicio: '2026-12-02T00:00:00Z', EstadoSolicitud: 'Arrastre automático', CantidadOficial: 30 } },
    { id: '504', fields: { TipoServicio: 'Almuerzo', FechaServicio: '2026-12-04T00:00:00Z', EstadoSolicitud: 'Oficial', CantidadOficial: 28 } }
  ],
  contract: { id: '7', fields: { DiasServicio: JSON.stringify(['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']) } }
};
const repo = {
  findChannelByTokenHash: async (hash) => db.channels.find((c) => c.fields.TokenHash === hash),
  findDiner: async (rut, contratoId) => db.diners.find((d) => d.fields.Rut === rut && d.fields.ContratoId === Number(contratoId) && d.fields.Activo !== false),
  findDiners: async (rut) => db.diners.filter((d) => d.fields.Rut === rut),
  listRequestsSince: async () => db.requests,
  listActiveRates: async () => db.rates,
  listMenusBetween: async () => db.menus,
  listChoicesOf: async (rut, contratoId) => db.choices.filter((c) => c.fields.Rut === rut && c.fields.ContratoId === Number(contratoId)),
  createChoice: async (fields) => {
    if (db.choices.some((c) => c.fields.Clave === fields.Clave)) throw Object.assign(new Error('dup'), { detail: 'The list item already has the value' });
    db.choices.push({ id: String(nextId++), fields });
  },
  updateChoice: async (id, fields) => { Object.assign(db.choices.find((c) => c.id === String(id)).fields, fields); },
  getContract: async () => db.contract,
  getClientName: async () => 'MECAMIN'
};
let clock = at('2026-12-01T13:30:00Z'); // 10:30 en Chile: el 1-dic ya cerró, el 2-dic sigue abierto
const handlers = createHandlers({ repo, now: () => clock });
const RUT = '76.123.456-0';

(async () => {
  // Enlace malo o apagado: siempre la misma respuesta.
  assert.strictEqual((await handlers.resolve({ token: 'otro' })).ok, false);
  assert.strictEqual((await handlers.resolve({ token: 'apagado' })).message, 'Enlace no válido.');
  const resolved = await handlers.resolve({ token: TOKEN });
  assert.strictEqual(resolved.ok, true);
  assert.strictEqual(resolved.empresa, 'MECAMIN');
  assert.strictEqual(resolved.horaCorte, '10:00');

  // RUT mal escrito, de otra empresa o dado de baja: no entra.
  assert.strictEqual((await handlers.lookup({ token: TOKEN, rut: '76.123.456-1' })).ok, false);
  assert.strictEqual((await handlers.lookup({ token: TOKEN, rut: '15.017.986-6' })).notListed, true);
  assert.strictEqual((await handlers.lookup({ token: TOKEN, rut: '10826888-3' })).notListed, true);

  // RUT de la lista: primer nombre y días.
  const view = await handlers.lookup({ token: TOKEN, rut: RUT });
  assert.strictEqual(view.ok, true);
  assert.strictEqual(view.nombre, 'JUAN');
  assert.strictEqual(view.dias[0].fecha, '2026-12-02');
  assert.deepStrictEqual(view.dias[0].comidas.map((m) => m.comida), ['Almuerzo', 'Cena']); // Desayuno no se ofrece
  assert.strictEqual(view.dias[0].comidas[0].menuNormal, 'Pollo');
  assert.strictEqual(view.dias[0].comidas[1].menuHipo, 'Ensalada de atún');
  assert.strictEqual(view.dias[0].comidas[0].opciones.includes('Hipocalórico'), false); // sin tarifa de almuerzo hipo
  assert.strictEqual(view.dias[0].comidas[1].opciones.includes('Hipocalórico'), true);
  assert.strictEqual(view.dias[0].comidas[1].actual, null);

  // Aviso «tu empresa aún no cargó la solicitud»: solo donde NO hay solicitud vigente de esa comida ese día.
  const flag = (d, comida) => d.comidas.find((m) => m.comida === comida).sinSolicitud;
  assert.strictEqual(flag(view.dias[0], 'Cena'), false);      // 2-dic: Cena vigente
  assert.strictEqual(flag(view.dias[0], 'Almuerzo'), true);   // 2-dic: el almuerzo es solo una sugerencia
  assert.strictEqual(flag(view.dias[1], 'Cena'), false);      // 3-dic: la vigente es la que reemplazó (25)
  assert.strictEqual(flag(view.dias[2], 'Almuerzo'), false);  // 4-dic: Almuerzo vigente
  assert.strictEqual(flag(view.dias[2], 'Cena'), true);       // 4-dic: sin Cena
  // Si no se pueden leer las solicitudes, no se avisa nada (mejor callar que decir algo falso).
  const blind = createHandlers({ repo: Object.assign({}, repo, { listRequestsSince: async () => { throw new Error('graph'); } }), now: () => clock });
  const blindView = await blind.lookup({ token: TOKEN, rut: RUT });
  assert.ok(blindView.dias.every((d) => d.comidas.every((m) => m.sinSolicitud === false)));
  // Un contrato que pide por horario no tiene filas de Almuerzo/Cena: no se avisa.
  const byHorario = createHandlers({ repo: Object.assign({}, repo, { getContract: async () => ({ id: '7', fields: Object.assign({}, db.contract.fields, { FormularioPorHorario: JSON.stringify({ servicios: [{ tipo: 'Colación' }] }) }) }) }), now: () => clock });
  const horarioView = await byHorario.lookup({ token: TOKEN, rut: RUT });
  assert.ok(horarioView.dias.every((d) => d.comidas.every((m) => m.sinSolicitud === false)));

  // Guardar: valida contra lo que realmente se ofrece.
  let saved = await handlers.save({ token: TOKEN, rut: RUT, elecciones: [
    { fecha: '2026-12-02', comida: 'Cena', opcion: 'Hipocalórico' },
    { fecha: '2026-12-02', comida: 'Almuerzo', opcion: 'Hipocalórico' }, // no hay almuerzo hipo → rechazada
    { fecha: '2026-12-04', comida: 'Cena', opcion: 'Hipocalórico' },
    { fecha: '2026-12-02', comida: 'Desayuno', opcion: 'Normal' },       // no ofrecida
    { fecha: '2027-03-01', comida: 'Cena', opcion: 'Normal' },           // fuera de los 14 días
    { fecha: '2026-12-05', comida: 'Cena', opcion: 'No come' }            // «No come» ya no existe
  ] });
  assert.strictEqual(saved.ok, true);
  assert.strictEqual(saved.guardadas, 2);
  assert.strictEqual(saved.rechazadas, 4);
  assert.strictEqual(db.choices.length, 2);
  const cena = db.choices.find((c) => c.fields.Comida === 'Cena');
  assert.strictEqual(cena.fields.Opcion, 'Hipocalórico');
  assert.strictEqual(cena.fields.Dia, 20261202);
  assert.strictEqual(cena.fields.Rut, RUT_OK);
  assert.strictEqual(cena.fields.ContratoId, 7);
  assert.strictEqual(Object.keys(cena.fields).some((k) => /nombre|salud|obs/i.test(k)), false); // nada de nombres ni texto libre

  // Se puede cambiar hasta las 10:00: la nueva elección REEMPLAZA a la anterior (misma fila, no se duplica).
  saved = await handlers.save({ token: TOKEN, rut: RUT, elecciones: [{ fecha: '2026-12-02', comida: 'Cena', opcion: 'Normal' }] });
  assert.strictEqual(saved.guardadas, 1);
  assert.strictEqual(saved.rechazadas, 0);
  assert.strictEqual(db.choices.length, 2);
  assert.strictEqual(db.choices.find((c) => c.fields.Fecha === '2026-12-02' && c.fields.Comida === 'Cena').fields.Opcion, 'Normal');
  saved = await handlers.save({ token: TOKEN, rut: RUT, elecciones: [{ fecha: '2026-12-02', comida: 'Cena', opcion: 'Hipocalórico' }] });
  assert.strictEqual(saved.guardadas, 1);
  assert.strictEqual(db.choices.length, 2);
  assert.strictEqual(db.choices.find((c) => c.fields.Fecha === '2026-12-02' && c.fields.Comida === 'Cena').fields.Opcion, 'Hipocalórico');
  // Reenviar lo mismo no cambia nada.
  saved = await handlers.save({ token: TOKEN, rut: RUT, elecciones: [{ fecha: '2026-12-02', comida: 'Cena', opcion: 'Hipocalórico' }] });
  assert.strictEqual(saved.guardadas, 0);
  assert.strictEqual(db.choices.length, 2);

  // Lo ya elegido vuelve a mostrarse.
  const again = await handlers.lookup({ token: TOKEN, rut: RUT });
  assert.strictEqual(again.dias[0].comidas[1].actual, 'Hipocalórico');
  assert.strictEqual(again.dias[2].comidas[1].actual, 'Hipocalórico'); // 4-dic

  // Pasada la hora de corte (10:00 del mismo día), el 2-dic ya no se puede elegir (pero el 3-dic sí).
  clock = at('2026-12-02T13:30:00Z'); // 10:30 del 2-dic en Chile
  saved = await handlers.save({ token: TOKEN, rut: RUT, elecciones: [
    { fecha: '2026-12-02', comida: 'Cena', opcion: 'Hipocalórico' },
    { fecha: '2026-12-03', comida: 'Cena', opcion: 'Hipocalórico' }
  ] });
  assert.strictEqual(saved.guardadas, 1);
  assert.strictEqual(saved.rechazadas, 1);
  assert.strictEqual(db.choices.find((c) => c.fields.Fecha === '2026-12-02' && c.fields.Comida === 'Cena').fields.Opcion, 'Hipocalórico');

  // Doble toque simultáneo: la segunda creación choca con la clave única; la última elección reemplaza a la anterior.
  let calls = 0;
  const racing = createHandlers({
    repo: Object.assign({}, repo, {
      listChoicesOf: async (rut, c) => { calls += 1; return calls === 1 ? [] : db.choices.filter((x) => x.fields.Rut === rut && x.fields.ContratoId === Number(c)); }
    }),
    now: () => clock
  });
  const before = db.choices.length;
  const race = await racing.save({ token: TOKEN, rut: RUT, elecciones: [{ fecha: '2026-12-03', comida: 'Cena', opcion: 'Normal' }] });
  assert.strictEqual(race.ok, true);
  assert.strictEqual(race.guardadas, 1);
  assert.strictEqual(db.choices.length, before);
  assert.strictEqual(db.choices.find((c) => c.fields.Fecha === '2026-12-03' && c.fields.Comida === 'Cena').fields.Opcion, 'Normal');

  // Intentos fallidos: tras 20, el enlace se frena (aunque luego llegue un RUT bueno).
  const limited = createHandlers({ repo, now: () => at('2026-12-02T13:30:00Z') });
  for (let i = 0; i < 20; i += 1) await limited.lookup({ token: TOKEN, rut: '11.111.111-1' });
  const blocked = await limited.lookup({ token: TOKEN, rut: RUT });
  assert.strictEqual(blocked.ok, false);
  assert.ok(/Demasiados/.test(blocked.message));

  // ---------- Enlace GENERAL: un solo QR para todas las empresas ----------
  db.channels.push({ id: '3', fields: { Estado: 'Activo', TokenHash: hashToken('general'), HoraCorte: '20:00' } });
  clock = at('2026-12-02T13:30:00Z');
  const general = createHandlers({ repo, now: () => clock });
  const g = await general.resolve({ token: 'general' });
  assert.strictEqual(g.ok, true);
  assert.strictEqual(g.general, true);
  assert.strictEqual(g.empresa, '');
  // El RUT decide la empresa.
  let gv = await general.lookup({ token: 'general', rut: RUT });
  assert.strictEqual(gv.contratoId, 7);
  assert.strictEqual(gv.nombre, 'JUAN');
  gv = await general.lookup({ token: 'general', rut: '15.017.986-6' });
  assert.strictEqual(gv.contratoId, 8);
  assert.strictEqual(gv.nombre, 'OTRO');
  // Fuera de la lista, mal escrito o dado de baja: no entra.
  assert.strictEqual((await general.lookup({ token: 'general', rut: '10826888-3' })).notListed, true);
  assert.strictEqual((await general.lookup({ token: 'general', rut: '11.111.111-1' })).notListed, true);
  assert.strictEqual((await general.lookup({ token: 'general', rut: '76.123.456-1' })).ok, false);
  // Persona en dos empresas: elige; el celular no puede inventar un contrato ajeno.
  db.diners.push({ id: '21', fields: { Rut: RUT_OK, Nombres: 'JUAN CARLOS', ClienteId: 6, ContratoId: 8, Activo: true } });
  const two = await general.lookup({ token: 'general', rut: RUT });
  assert.strictEqual(two.ok, true);
  assert.deepStrictEqual(two.escoger.map((o) => o.contratoId).sort(), [7, 8]);
  assert.strictEqual(two.dias, undefined);
  assert.strictEqual((await general.lookup({ token: 'general', rut: RUT, contratoId: 99 })).notListed, true);
  assert.strictEqual((await general.save({ token: 'general', rut: RUT, elecciones: [{ fecha: '2026-12-08', comida: 'Cena', opcion: 'Hipocalórico' }] })).ok, false);
  const chosen = await general.save({ token: 'general', rut: RUT, contratoId: 8, elecciones: [{ fecha: '2026-12-08', comida: 'Cena', opcion: 'Hipocalórico' }] });
  assert.strictEqual(chosen.guardadas, 1);
  const row = db.choices.find((c) => c.fields.Fecha === '2026-12-08');
  assert.strictEqual(row.fields.ContratoId, 8);
  assert.strictEqual(row.fields.ClienteId, 6);
  // Un enlace de UN contrato sigue mostrando solo ese contrato (aunque la persona figure en otro).
  const own = await handlers.lookup({ token: TOKEN, rut: RUT });
  assert.strictEqual(own.contratoId, 7);
  assert.strictEqual(own.escoger, undefined);
  // Freno por dispositivo: un curioso no bloquea a los demás.
  const limitedGeneral = createHandlers({ repo, now: () => clock });
  for (let i = 0; i < 20; i += 1) await limitedGeneral.lookup({ token: 'general', rut: '11.111.111-1' }, { ip: '1.1.1.1' });
  assert.ok(/Demasiados/.test((await limitedGeneral.lookup({ token: 'general', rut: RUT, contratoId: 7 }, { ip: '1.1.1.1' })).message));
  assert.strictEqual((await limitedGeneral.lookup({ token: 'general', rut: RUT, contratoId: 7 }, { ip: '2.2.2.2' })).ok, true);

  // Canal desactivado después: ya no entra nadie.
  db.channels[0].fields.Estado = 'Inactivo';
  assert.strictEqual((await handlers.lookup({ token: TOKEN, rut: RUT })).ok, false);

  console.log('menu: todo OK');
})().catch((error) => { console.error(error); process.exit(1); });
