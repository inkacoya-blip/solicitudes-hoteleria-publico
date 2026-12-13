const assert = require('assert');
const { createHipoApplier, vigentesDelDia } = require('../api/shared/hipoAplicar');

const FECHA = '2026-12-03';

function world({ normal = 52, extra = [], choicesHipo = 22, choicesNormal = 25, rate = 3500, estado = 'Vigente' } = {}) {
  let nextId = 100;
  const requests = [
    { id: '1', fields: { ClienteId: 3, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: 'Cena', CantidadOficial: normal, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente', PrecioUnitario: 5000, VersionSolicitud: 1, EstablecimientoId: 7 } },
    ...extra
  ];
  const choices = [];
  for (let i = 0; i < choicesHipo; i += 1) choices.push({ id: `h${i}`, fields: { Opcion: 'Hipocalórico', Comida: 'Cena' } });
  for (let i = 0; i < choicesNormal; i += 1) choices.push({ id: `n${i}`, fields: { Opcion: 'Normal', Comida: 'Cena' } });
  const logs = [];
  const deps = {
    log: (m) => logs.push(m),
    getContract: async () => ({ id: '8', fields: { Estado: estado, ContratoServicio: 'Servicio X' } }),
    ratePrice: async (_c, tipo) => (tipo === 'Cena hipocalórica' && rate !== null ? rate : undefined),
    listChoices: async () => choices,
    listRequests: async () => requests,
    createRequest: async (fields) => { nextId += 1; requests.push({ id: String(nextId), fields: { ...fields } }); },
    recheckMs: 0
  };
  return { applier: createHipoApplier(deps), requests, choices, logs };
}
const vigentes = (w, tipo) => vigentesDelDia(w.requests.filter((r) => String(r.fields.FechaServicio).slice(0, 10) === FECHA)).filter((r) => r.fields.TipoServicio === tipo);
const params = { contratoId: 8, fecha: FECHA, comida: 'Cena' };

(async () => {
  // 1) 22 eligieron hipo de 52 cenas: queda 22 hipo y 30 normales, la normal anterior queda reemplazada.
  let w = world();
  let r = await w.applier.apply(params);
  assert.strictEqual(r.aplicado, true);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica').map((x) => x.fields.CantidadOficial).join(), '22');
  assert.strictEqual(vigentes(w, 'Cena').map((x) => x.fields.CantidadOficial).join(), '30');
  const hipoRow = vigentes(w, 'Cena hipocalórica')[0].fields;
  assert.strictEqual(hipoRow.PrecioUnitario, 3500);
  assert.strictEqual(hipoRow.EstadoSolicitud, 'Oficial');
  assert.strictEqual(hipoRow.EstablecimientoId, 7);
  const normalRow = vigentes(w, 'Cena')[0].fields;
  assert.strictEqual(normalRow.PrecioUnitario, 5000);
  assert.strictEqual(normalRow.ReemplazaSolicitudId, 1);
  assert.strictEqual(normalRow.TipoSolicitud, 'Reemplazo');
  assert.strictEqual(normalRow.VersionSolicitud, 2);
  assert.notStrictEqual(hipoRow.ClaveFila, normalRow.ClaveFila);

  // 2) Repetirlo no cambia nada (idempotente).
  const before = w.requests.length;
  r = await w.applier.apply(params);
  assert.strictEqual(r.sinCambios, true);
  assert.strictEqual(w.requests.length, before);

  // 3) Cambian a 20: reemplaza la hipo anterior y devuelve 2 a la normal.
  w.choices.splice(0, 2);
  r = await w.applier.apply(params);
  assert.strictEqual(r.aplicado, true);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica').map((x) => x.fields.CantidadOficial).join(), '20');
  assert.strictEqual(vigentes(w, 'Cena').map((x) => x.fields.CantidadOficial).join(), '32');

  // 4) Todos vuelven a normal: hipo en 0 y las 52 normales.
  w.choices.forEach((c) => { c.fields.Opcion = 'Normal'; });
  await w.applier.apply(params);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica').map((x) => x.fields.CantidadOficial).join(), '0');
  assert.strictEqual(vigentes(w, 'Cena').map((x) => x.fields.CantidadOficial).join(), '52');

  // 4b) Empresa donde nadie eligió (no usa tótem ni QR, ej. Lisoni): se respeta lo que pidió el cliente, aunque ya hubiera hipocalóricas.
  w = world({ choicesHipo: 0, choicesNormal: 0, extra: [{ id: '2', fields: { ClienteId: 3, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: 'Cena hipocalórica', CantidadOficial: 7, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente' } }] });
  r = await w.applier.apply(params);
  assert.strictEqual(r.skip, 'nadie eligió');
  assert.strictEqual(w.requests.length, 2);

  // 5) Sin tarifa hipocalórica: no toca nada.
  w = world({ rate: null });
  r = await w.applier.apply(params);
  assert.strictEqual(r.skip, 'sin tarifa hipocalórica');
  assert.strictEqual(w.requests.length, 1);

  // 6) Más hipo que cenas: no toca nada.
  w = world({ normal: 10, choicesHipo: 22 });
  r = await w.applier.apply(params);
  assert.strictEqual(r.skip, 'más hipocalóricos que comidas');
  assert.strictEqual(w.requests.length, 1);

  // 7) Dos cenas vigentes (ej. fila repetida): ambiguo, no toca nada.
  w = world({ extra: [{ id: '2', fields: { ClienteId: 3, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: 'Cena', CantidadOficial: 52, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente' } }] });
  r = await w.applier.apply(params);
  assert.strictEqual(r.skip, 'ambiguo');
  assert.strictEqual(w.requests.length, 2);

  // 8) Sin solicitud vigente (solo una sugerida): no inventa nada.
  w = world({ normal: 0 });
  w.requests[0].fields.EstadoSolicitud = 'Arrastre automático';
  w.requests[0].fields.OrigenSolicitud = 'Proyección automática';
  r = await w.applier.apply(params);
  assert.strictEqual(r.skip, 'sin solicitud vigente');

  // 9) Contrato que aún figura «Pendiente de firma» igual funciona (el ERP no lo exige): aplica.
  w = world({ estado: 'Pendiente de firma' });
  r = await w.applier.apply(params);
  assert.strictEqual(r.aplicado, true);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica')[0].fields.FechaServicio, `${FECHA}T00:00:00Z`);

  // 10) Mecamin: la cena trae hora; la hipo nace con la misma hora.
  w = world();
  w.requests[0].fields.HoraServicio = '18:17';
  await w.applier.apply(params);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica')[0].fields.HoraServicio, '18:17');

  // 11) Varias elecciones casi juntas: una sola pasada corre y las demás solo avisan; al terminar queda con el total final.
  w = world({ choicesHipo: 5, choicesNormal: 0 });
  let calls = 0;
  const original = w.applier.applyOnce;
  const results = await Promise.all([params, params, params, params].map((p) => w.applier.apply(p)));
  assert.ok(results.filter((x) => x.enCurso).length >= 1);
  assert.strictEqual(vigentes(w, 'Cena hipocalórica').map((x) => x.fields.CantidadOficial).join(), '5');
  assert.strictEqual(vigentes(w, 'Cena').map((x) => x.fields.CantidadOficial).join(), '47');
  void calls; void original;

  // 12) Un error de SharePoint no se propaga: se registra.
  w = world();
  const broken = createHipoApplier({ log: (m) => w.logs.push(m), getContract: async () => { throw new Error('boom'); } });
  r = await broken.apply(params);
  assert.strictEqual(r.error, true);
  assert.ok(w.logs.some((m) => m.includes('boom')));

  // 13) Copias idénticas de la pasada automática (12-12 Orbit: tres cenas de 29 y tres hipo de 19): se toma una y se sigue.
  w = world({ normal: 48, choicesHipo: 22, choicesNormal: 23 });
  w.requests[0].fields.EstadoSolicitud = 'Anulada';
  [['41', 'Cena', 29], ['42', 'Cena', 29], ['43', 'Cena', 29], ['44', 'Cena hipocalórica', 19], ['45', 'Cena hipocalórica', 19]].forEach(([id, tipo, cant]) => w.requests.push({ id, fields: { ClienteId: 3, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: tipo, CantidadOficial: cant, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente', SubmissionId: 'auto-hipo-' + id } }));
  r = await w.applier.apply(params);
  assert.strictEqual(r.aplicado, true);
  assert.strictEqual(r.hipoNueva, 22);
  assert.strictEqual(r.normalNueva, 26);

  // 14) 13-12 Mecamin: una copia vieja (69/4) y la cuenta más nueva (68/5), ambas automáticas: manda la más nueva.
  w = world({ normal: 73, choicesHipo: 8, choicesNormal: 30 });
  w.requests[0].fields.EstadoSolicitud = 'Anulada';
  [['58', 'Cena hipocalórica', 4], ['59', 'Cena', 69], ['62', 'Cena hipocalórica', 5], ['63', 'Cena', 68]].forEach(([id, tipo, cant]) => w.requests.push({ id, fields: { ClienteId: 1, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: tipo, CantidadOficial: cant, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente', SubmissionId: 'auto-hipo-' + id } }));
  r = await w.applier.apply(params);
  assert.strictEqual(r.aplicado, true);
  assert.strictEqual(r.hipoNueva, 8);
  assert.strictEqual(r.normalNueva, 65);

  // 15) SharePoint tarda en listar lo recién creado: la pasada siguiente usa lo que acaba de escribir (no deja copia).
  {
    let id = 500;
    const rows = [{ id: '1', fields: { ClienteId: 1, ContratoId: 2, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: 'Cena', CantidadOficial: 73, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente', PrecioUnitario: 5000, VersionSolicitud: 1 } }];
    const visibles = [...rows];
    const elecciones = [{ id: 'a', fields: { Opcion: 'Hipocalórico', Comida: 'Cena' } }];
    const ap = createHipoApplier({
      getContract: async () => ({ id: '2', fields: { ContratoServicio: 'X' } }),
      ratePrice: async (_c, tipo) => (tipo === 'Cena hipocalórica' ? 3500 : undefined),
      listChoices: async () => elecciones,
      listRequests: async () => visibles.slice(), // nunca muestra lo nuevo (retraso de SharePoint)
      createRequest: async (fields) => { id += 1; const row = { id: String(id), fields: { ...fields } }; rows.push(row); return row; },
      updateRequest: async () => {},
      recheckMs: 0
    });
    await ap.apply(params);
    elecciones.push({ id: 'b', fields: { Opcion: 'Hipocalórico', Comida: 'Cena' } });
    r = await ap.apply(params);
    assert.strictEqual(r.aplicado, true);
    const v = vigentesDelDia(rows);
    assert.deepStrictEqual(v.filter((x) => x.fields.TipoServicio === 'Cena').map((x) => x.fields.CantidadOficial), [71]);
    assert.deepStrictEqual(v.filter((x) => x.fields.TipoServicio === 'Cena hipocalórica').map((x) => x.fields.CantidadOficial), [2]);
  }

  // 16) Copias que dejó otra instancia: la vieja se anula y queda una sola fila vigente por comida.
  {
    w = world({ normal: 73, choicesHipo: 4, choicesNormal: 30 });
    const anuladas = [];
    const deps2 = {
      getContract: async () => ({ id: '8', fields: { ContratoServicio: 'X' } }),
      ratePrice: async (_c, tipo) => (tipo === 'Cena hipocalórica' ? 3500 : undefined),
      listChoices: async () => w.choices,
      listRequests: async () => w.requests,
      createRequest: async (fields) => { w.requests.push({ id: String(900 + w.requests.length), fields: { ...fields } }); },
      updateRequest: async (id, f) => { anuladas.push(String(id)); Object.assign(w.requests.find((x) => x.id === String(id)).fields, f); },
      recheckMs: 0
    };
    const mk = (id, tipo, cant, reemplaza) => w.requests.push({ id, fields: { ClienteId: 3, ContratoId: 8, FechaServicio: `${FECHA}T00:00:00Z`, TipoServicio: tipo, CantidadOficial: cant, EstadoSolicitud: 'Oficial', OrigenSolicitud: 'Cliente', SubmissionId: 'auto-hipo-' + id, ReemplazaSolicitudId: reemplaza } });
    mk('56', 'Cena hipocalórica', 3); mk('57', 'Cena', 70, 1);
    mk('58', 'Cena hipocalórica', 4, 56); mk('59', 'Cena', 69, 57);
    mk('60', 'Cena hipocalórica', 4, 56); mk('61', 'Cena', 69, 57);
    r = await createHipoApplier(deps2).apply(params);
    assert.strictEqual(r.sinCambios, true);
    assert.deepStrictEqual(anuladas.sort(), ['58', '59']);
    assert.deepStrictEqual(vigentes(w, 'Cena').map((x) => x.id), ['61']);
    assert.deepStrictEqual(vigentes(w, 'Cena hipocalórica').map((x) => x.id), ['60']);
  }

  console.log('OK _hipoAplicar');
})().catch((error) => { console.error(error); process.exit(1); });
