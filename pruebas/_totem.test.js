const assert = require('assert');
const { hashToken } = require('../api/shared/hash');
const core = require('../api/shared/menuCore');
const { createTotemHandlers } = require('../api/shared/totemHandlers');
const { createHandlers } = require('../api/shared/menuHandlers');

// ---------- Lectura del código de la pistola ----------
const QR_NUEVO = 'https://portal.sidiv.registrocivil.cl/docstatus?RUN=11111111-1&type=CEDULA&serial=B00000000&mrz=B00000000099021412902142&name=PERSONA%20DE%20PRUEBA';
const QR_CENA = 'https://portal.sidiv.registrocivil.cl/docstatus?RUN=22222222-2&type=CEDULA&serial=B00000001&mrz=B00000001099021412902143&name=PERSONA%20DE%20PRUEBA';
const QR_2024 = 'https://portal.sidiv.registrocivil.cl/docstatus?RUN=10000013-K&type=CEDULA&serial=100000000&mrz=100000000295060662906069';
assert.strictEqual(core.parseScannedRut(QR_NUEVO), '111111111');
assert.strictEqual(core.parseScannedRut(QR_2024), '10000013K');
assert.strictEqual(core.parseScannedRut("https:--portal.sidiv.registrocivil.cl-docstatus?RUN'10000013'k&type'CEDULA"), '10000013K'); // teclado cambiado
assert.strictEqual(core.parseScannedRut('run=10000013-k'), '10000013K');
assert.strictEqual(core.parseScannedRut('10.000.013-K'), '10000013K');
assert.strictEqual(core.parseScannedRut('10000013K'), '10000013K');
assert.strictEqual(core.parseScannedRut('RUN=10000013-9'), '');   // dígito verificador malo
assert.strictEqual(core.parseScannedRut('12345678-9'), '');
assert.strictEqual(core.parseScannedRut('hola'), '');
assert.strictEqual(core.parseScannedRut(undefined), '');
assert.strictEqual(core.formatRut('10000013K'), '10.000.013-K');
assert.strictEqual(core.formatRut('150515369'), '15.051.536-9');

// Comida del momento (hora de Chile).
const general = core.totemWindows([], 0);
// Horario de fábrica (pedido de César 01-12-2026): se ve 05:00–09:00 / 13:00–14:00 / 18:00–22:00, pero se puede
// sacar ticket hasta las 10:30 / 15:00 / 23:00 (regla interna, no se muestra). Almuerzo SOLO desde las 13:00 y cena SOLO desde las 18:00.
assert.strictEqual(core.totemMealIn('04:59', general), '');
assert.strictEqual(core.totemMealIn('05:00', general), 'Desayuno');
assert.strictEqual(core.totemMealIn('10:29', general), 'Desayuno');   // ya no se muestra, pero aún imprime
assert.strictEqual(core.totemMealIn('10:30', general), '');
assert.strictEqual(core.totemMealIn('12:59', general), '');           // el almuerzo no parte antes de las 13:00
assert.strictEqual(core.totemMealIn('13:00', general), 'Almuerzo');
assert.strictEqual(core.totemMealIn('14:59', general), 'Almuerzo');
assert.strictEqual(core.totemMealIn('15:00', general), '');
assert.strictEqual(core.totemMealIn('17:59', general), '');           // la cena no parte antes de las 18:00
assert.strictEqual(core.totemMealIn('18:00', general), 'Cena');
assert.strictEqual(core.totemMealIn('22:59', general), 'Cena');
assert.strictEqual(core.totemMealIn('23:00', general), '');
assert.strictEqual(core.totemMealIn('03:00', general), '');   // madrugada: fuera de horario
assert.deepStrictEqual(core.totemWindowsPublic(general), { Desayuno: { desde: '05:00', hasta: '09:00' }, Almuerzo: { desde: '13:00', hasta: '14:00' }, Cena: { desde: '18:00', hasta: '22:00' } }); // a la tablet solo lo visible
// Horario general editado y horario propio de una empresa (cada comida por separado; filas mal escritas se ignoran).
const rows = [
  { fields: { ContratoId: 0, Comida: 'Cena', Desde: '18:00', Hasta: '24:00' } },
  { fields: { ContratoId: 7, Comida: 'Almuerzo', Desde: '12:00', Hasta: '15:00' } },
  { fields: { ContratoId: 7, Comida: 'Desayuno', Desde: '9:00', Hasta: '10:00' } },  // formato malo → se ignora
  { fields: { ContratoId: 8, Comida: 'Cena', Desde: '20:00', Hasta: '19:00' } }      // al revés → se ignora
];
assert.strictEqual(core.totemWindows(rows, 0).Cena.desde, '18:00');
assert.strictEqual(core.totemWindows(rows, 7).Almuerzo.desde, '12:00');
assert.strictEqual(core.totemWindows(rows, 7).Desayuno.desde, '05:00');
assert.strictEqual(core.totemWindows(rows, 7).Cena.desde, '18:00');             // hereda el general
assert.strictEqual(core.totemWindows(rows, 8).Cena.desde, '18:00');
assert.strictEqual(core.totemMealIn('11:45', core.totemWindows(rows, 7)), '');          // hueco entre el desayuno (hasta 10:30) y el almuerzo propio (desde 12:00)
assert.strictEqual(core.totemMealIn('12:00', core.totemWindows(rows, 7)), 'Almuerzo');
assert.strictEqual(core.totemWindowsText(core.totemWindows([], 0)), 'Desayuno 05:00–09:00 · Almuerzo 13:00–14:00 · Cena 18:00–22:00'); // el mensaje nunca muestra el término real
assert.strictEqual(core.totemWindows([{ fields: { ContratoId: 0, Comida: 'Cena', Desde: '18:00', Hasta: '23:00', Muestra: '22:00' } }], 0).Cena.muestra, '22:00');
assert.strictEqual(core.totemWindows([{ fields: { ContratoId: 0, Comida: 'Cena', Desde: '18:00', Hasta: '23:00', Muestra: '23:30' } }], 0).Cena.muestra, '23:00'); // no puede mostrar más que el real
// Fuera de horario: a qué hora vuelve el servicio (lo que dice el aviso del tótem).
assert.strictEqual(core.totemNextOpening('10:45', general), '13:00');
assert.strictEqual(core.totemNextOpening('15:30', general), '18:00');
assert.strictEqual(core.totemNextOpening('23:30', general), '05:00');
assert.strictEqual(core.totemNextOpening('03:00', general), '05:00');
assert.strictEqual(core.totemNextOpening('13:30', general), '');
assert.strictEqual(core.chileStamp(new Date('2026-12-01T13:05:09Z')), '2026-12-01 10:05:09');

// ---------- Handlers con SharePoint simulado ----------
const KEY = 'llave-del-totem';
const QR_TOKEN = 'qr-de-los-trabajadores';
let nextId = 100;
const db = {
  channels: [
    { id: '1', fields: { Title: 'Tótem', Estado: 'Activo', ContratoId: 0, TokenHash: hashToken(KEY) } },
    { id: '2', fields: { Title: 'QR general', Estado: 'Activo', ContratoId: 0, TokenHash: hashToken(QR_TOKEN) } },
    { id: '3', fields: { Title: 'Tótem', Estado: 'Inactivo', ContratoId: 0, TokenHash: hashToken('apagada') } }
  ],
  diners: [
    { id: '10', fields: { Rut: '100000130'.replace(/0$/, 'K'), Nombres: 'JUAN CARLOS', Apellidos: 'PEREZ SOTO', Empresa: 'ORBIT GARANT', ClienteId: 5, ContratoId: 7, Activo: true } },
    { id: '11', fields: { Rut: '111111111', Nombres: 'ANA', Apellidos: 'DIAZ', Empresa: 'MECAMIN', ClienteId: 6, ContratoId: 8, Activo: true } },
    { id: '12', fields: { Rut: '111111111', Nombres: 'ANA', Apellidos: 'DIAZ', Empresa: 'TRIOVIAL', ClienteId: 9, ContratoId: 9, Activo: true } },
    { id: '13', fields: { Rut: '761234560', Nombres: 'BAJA', Apellidos: 'X', ContratoId: 7, Activo: false } },
    { id: '14', fields: { Rut: '222222222', Nombres: 'ANA', Apellidos: 'DIAZ', Empresa: 'MECAMIN CENA', ClienteId: 6, ContratoId: 10, Activo: true } }
  ],
  rates: { 7: [{ tipo: 'Desayuno', desde: '' }, { tipo: 'Almuerzo', desde: '' }, { tipo: 'Almuerzo hipocalórica', desde: '' }, { tipo: 'Cena', desde: '' }], 8: [{ tipo: 'Almuerzo', desde: '' }], 9: [{ tipo: 'Almuerzo', desde: '' }, { tipo: 'Desayuno reforzado', desde: '' }], 10: [{ tipo: 'Desayuno', desde: '' }, { tipo: 'Cena', desde: '' }, { tipo: 'Cena hipocalórica', desde: '' }] },
  choices: [],
  vouchers: [],
  schedules: []
};
const repo = {
  findChannelByTokenHash: async (hash) => db.channels.find((c) => c.fields.TokenHash === hash),
  findDiners: async (rut) => db.diners.filter((d) => d.fields.Rut === rut),
  listActiveRates: async (contratoId) => db.rates[contratoId] || [],
  listChoicesOf: async (rut, contratoId) => db.choices.filter((c) => c.fields.Rut === rut && c.fields.ContratoId === Number(contratoId)),
  listTotemSchedules: async () => db.schedules,
  listMenusBetween: async () => [{ id: '900', fields: { Estado: 'Vigente', Fecha: '2026-12-01T00:00:00Z', AlmuerzoProteico: 'Pollo', CenaProteico: 'Pescado', CenaHipocalorica: 'Ensalada de atún' } }],
  createChoice: async (fields) => {
    if (db.choices.some((c) => c.fields.Clave === fields.Clave)) throw Object.assign(new Error('dup'), { detail: 'The list item already has the value' });
    db.choices.push({ id: String(nextId++), fields });
  },
  updateChoice: async (id, fields) => { Object.assign(db.choices.find((c) => c.id === String(id)).fields, fields); },
  findVoucher: async (clave) => db.vouchers.find((v) => v.fields.Clave === clave),
  createVoucher: async (fields) => {
    if (db.vouchers.some((v) => v.fields.Clave === fields.Clave)) throw Object.assign(new Error('dup'), { detail: 'The list item already has the value' });
    db.vouchers.push({ id: String(nextId++), fields });
  },
  getContract: async () => ({ id: '7', fields: { ApodoServicio: '' } }),
  getClientName: async (id) => ({ 5: 'Orbit Garant S.A.', 6: 'Mecamin', 9: 'Triovial' }[id] || '')
};
let clock = new Date('2026-12-01T16:00:00Z'); // 13:00 en Chile → almuerzo
const totem = createTotemHandlers({ repo, now: () => clock });
const RUT_JUAN = '10.000.013-K';

(async () => {
  // La llave: mala, apagada o del QR de los trabajadores → siempre lo mismo.
  assert.strictEqual((await totem.resolve({ token: 'otra' })).ok, false);
  assert.strictEqual((await totem.resolve({ token: 'apagada' })).ok, false);
  assert.strictEqual((await totem.resolve({ token: QR_TOKEN })).ok, false);
  assert.strictEqual((await totem.vale({ token: QR_TOKEN, codigo: QR_2024 })).ok, false);
  const open = await totem.resolve({ token: KEY });
  assert.strictEqual(open.ok, true);
  assert.strictEqual(open.comida, 'Almuerzo');
  assert.strictEqual(open.menus.Almuerzo.normal, 'Pollo');
  assert.strictEqual(open.menus.Cena.hipo, 'Ensalada de atún');
  // Y la llave del tótem tampoco sirve como QR de los trabajadores.
  const menu = createHandlers({ repo: Object.assign({}, repo, { listRequestsSince: async () => [], listMenusBetween: async () => [] }), now: () => clock });
  assert.strictEqual((await menu.resolve({ token: KEY })).ok, false);

  // Código ilegible y RUT que no está en la lista.
  assert.strictEqual((await totem.vale({ token: KEY, codigo: 'basura' })).sinRut, true);
  const nolist = await totem.vale({ token: KEY, codigo: 'RUN=15017986-6' });
  assert.strictEqual(nolist.noListado, true);
  assert.strictEqual((await totem.vale({ token: KEY, codigo: '76.123.456-0' })).noListado, true); // dado de baja

  // Pasa el carnet (QR del carnet de 2024): sin elección = Normal.
  let v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.nombre, 'JUAN CARLOS PEREZ SOTO');
  assert.strictEqual(v.empresa, 'ORBIT GARANT');
  assert.strictEqual(v.rut, RUT_JUAN);
  assert.strictEqual(v.comida, 'Almuerzo');
  assert.strictEqual(v.opcion, 'Normal');
  assert.strictEqual(v.puedeHipo, true);
  assert.strictEqual(v.fechaHora, '2026-12-01 13:00:00');
  assert.strictEqual(v.duplicado, undefined);
  assert.strictEqual(db.vouchers.length, 1);
  assert.strictEqual(db.vouchers[0].fields.Clave, '10000013K|2026-12-01|Almuerzo');

  // Vuelve a pasar: avisa, no imprime otro.
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.ok(v.duplicado);
  assert.strictEqual(v.fechaHora, undefined);
  assert.strictEqual(db.vouchers.length, 1);

  // No hay forma de pedir otro: ni insistiendo, ni mandando «forzar» ni otra opción (se ignoran).
  v = await totem.vale({ token: KEY, codigo: QR_2024, opcion: 'Hipocalórico', forzar: true });
  assert.ok(v.duplicado);
  assert.strictEqual(v.fechaHora, undefined);
  assert.strictEqual(db.vouchers.length, 1);
  assert.strictEqual(db.vouchers[0].fields.Opcion, 'Normal');

  // Lo que eligió en el celular se respeta: cena hipocalórica elegida pero la empresa NO tiene hipo de cena → Normal.
  db.choices.push({ id: '900', fields: { Clave: '10000013K|7|2026-12-01|Cena', Rut: '10000013K', ContratoId: 7, Opcion: 'Hipocalórico' } });
  const antesCena = clock;
  clock = new Date('2026-12-01T23:00:00Z'); // 20:00 Chile (cena)
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.comida, 'Cena');
  assert.strictEqual(v.opcion, 'Normal');
  assert.strictEqual(v.puedeHipo, false);
  db.vouchers.length = 0;
  clock = antesCena;

  // Con hipo contratado y elegido en el celular: sale hipocalórico sin que nadie lo toque.
  db.choices.push({ id: '901', fields: { Clave: '10000013K|7|2026-12-01|Almuerzo', Rut: '10000013K', ContratoId: 7, Opcion: 'Hipocalórico' } });
  db.vouchers.length = 0;
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.opcion, 'Hipocalórico');
  assert.strictEqual(v.elegida, 'Hipocalórico');

  // Desayuno: siempre Normal, aunque haya hipo en el almuerzo.
  clock = new Date('2026-12-01T12:16:35Z'); // 09:16 Chile (desayuno)
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.comida, 'Desayuno');
  assert.strictEqual(v.opcion, 'Normal');
  assert.strictEqual(v.puedeHipo, false);

  // Horario propio de la empresa (contrato 7): almuerzo de 12:00 a 15:00. A las 11:45 no hay comida → no imprime.
  db.schedules.push({ id: '1', fields: { ContratoId: 7, Comida: 'Almuerzo', Desde: '12:00', Hasta: '15:00' } });
  clock = new Date('2026-12-01T14:45:00Z'); // 11:45 Chile
  db.vouchers.length = 0;
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.fueraHorario, true);
  assert.strictEqual(v.proximaApertura, '12:00'); // horario propio de la empresa: vuelve a las 12:00
  assert.strictEqual(v.message, 'Servicio no disponible hasta las 12:00. Disculpe las molestias. Equipo Inka Coya');
  assert.strictEqual(db.vouchers.length, 0);
  // Nadie puede forzar la comida desde la tablet: aunque el navegador mande «Almuerzo», fuera de horario no imprime.
  v = await totem.vale({ token: KEY, codigo: QR_2024, comida: 'Almuerzo' });
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.fueraHorario, true);
  assert.strictEqual(db.vouchers.length, 0);
  // Caso Eliana: a las 13:07 mandan «Cena» a la fuerza y igual sale ALMUERZO (la hora manda).
  clock = new Date('2026-12-01T16:07:13Z'); // 13:07 Chile
  v = await totem.vale({ token: KEY, codigo: QR_2024, comida: 'Cena' });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.comida, 'Almuerzo');
  assert.strictEqual(db.vouchers[0].fields.Comida, 'Almuerzo');
  // Madrugada: fuera de todos los horarios.
  clock = new Date('2026-12-01T06:00:00Z'); // 03:00 Chile
  assert.strictEqual((await totem.vale({ token: KEY, codigo: QR_2024 })).fueraHorario, true);
  db.schedules.length = 0;
  db.vouchers.length = 0;

  // Desayuno reforzado: el contrato 9 solo tiene tarifa de desayuno reforzado → sale «Reforzado».
  clock = new Date('2026-12-01T12:16:35Z'); // 09:16 Chile
  v = await totem.vale({ token: KEY, codigo: QR_NUEVO, contratoId: 9 });
  assert.strictEqual(v.comida, 'Desayuno');
  assert.strictEqual(v.opcion, 'Reforzado');
  assert.strictEqual(db.vouchers[0].fields.Opcion, 'Reforzado');
  db.vouchers.length = 0;

  // Quien figura en dos empresas elige cuál.
  clock = new Date('2026-12-01T16:00:00Z');
  v = await totem.vale({ token: KEY, codigo: QR_NUEVO });
  assert.strictEqual(v.ok, true);
  assert.deepStrictEqual(v.escoger.map((o) => o.contratoId), [8, 9]);
  assert.strictEqual(v.escoger[0].etiqueta, 'Mecamin');
  v = await totem.vale({ token: KEY, codigo: QR_NUEVO, contratoId: 9 });
  assert.strictEqual(v.empresa, 'TRIOVIAL');
  assert.strictEqual((await totem.vale({ token: KEY, codigo: QR_NUEVO, contratoId: 7 })).noListado, true); // contrato que no es suyo

  // ---------- La CENA también se elige en el tótem (solo la cena, hasta las 10:00 de hoy; la nueva reemplaza a la anterior) ----------
  db.choices.length = 0;
  db.vouchers.length = 0;
  clock = new Date('2026-12-01T12:16:35Z'); // 09:16 Chile (desayuno, antes de las 10:00)
  // Pantalla vieja (la tablet no se recargó, no manda «cliente»): el desayuno se registra al tiro, como antes.
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10 });
  assert.strictEqual(v.pideCena, undefined);
  assert.strictEqual(db.vouchers.length, 1);
  assert.ok(v.eleccion);
  db.vouchers.length = 0;
  assert.strictEqual((await totem.resolve({ token: KEY })).version, 2);
  // Pantalla nueva: primero pide la cena.
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10, cliente: 2 });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.comida, 'Desayuno');
  assert.deepStrictEqual(v.eleccion.opciones, ['Normal', 'Hipocalórico']);
  assert.strictEqual(v.eleccion.comida, 'Cena');
  // Primero pide la cena: todavía no registra el desayuno ni la cena (si se va sin elegir, no queda nada).
  assert.strictEqual(v.pideCena, true);
  assert.strictEqual(db.vouchers.length, 0);
  assert.strictEqual(db.choices.length, 0);
  // Elige «Cena hipocalórica»: recién ahí se guarda la cena y se registra el desayuno, con la cena escrita.
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10, cliente: 2, cena: 'Hipocalórico' });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.pideCena, undefined);
  assert.deepStrictEqual(v.cena, { opcion: 'Hipocalórico' });
  assert.strictEqual(db.vouchers.length, 1);
  assert.strictEqual(db.choices.length, 1);
  assert.strictEqual(db.choices[0].fields.Opcion, 'Hipocalórico');
  db.choices.length = 0;
  db.vouchers.length = 0;
  // Una empresa sin cena hipocalórica no ofrece la elección: el desayuno sale directo.
  v = await totem.vale({ token: KEY, codigo: QR_2024 });
  assert.strictEqual(v.eleccion, undefined);
  assert.strictEqual(v.pideCena, undefined);
  assert.strictEqual(db.vouchers.length, 1);
  db.vouchers.length = 0;
  // Elige: queda guardada con canal «Tótem».
  let e = await totem.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'Hipocalórico' });
  assert.strictEqual(e.ok, true);
  assert.strictEqual(db.choices.length, 1);
  assert.strictEqual(db.choices[0].fields.Comida, 'Cena');
  assert.strictEqual(db.choices[0].fields.Opcion, 'Hipocalórico');
  assert.strictEqual(db.choices[0].fields.Canal, 'Tótem');
  assert.strictEqual(db.choices[0].fields.Fecha, '2026-12-01');
  // Se puede cambiar hasta las 10:00: reemplaza a la anterior (misma fila).
  e = await totem.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'Normal' });
  assert.strictEqual(e.ok, true);
  assert.strictEqual(db.choices.length, 1);
  assert.strictEqual(db.choices[0].fields.Opcion, 'Normal');
  // Si pasa otra vez (ya retiró el desayuno), se le ofrece cambiar y se muestra lo que tiene.
  await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10, cliente: 2, cena: 'Normal' });
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10 });
  assert.ok(v.duplicado);
  assert.strictEqual(v.eleccion.actual, 'Normal');
  assert.deepStrictEqual(v.eleccion.opciones, ['Normal', 'Hipocalórico']);
  // Opción inventada o llave mala: no.
  assert.strictEqual((await totem.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'No come' })).ok, false);
  assert.strictEqual((await totem.eleccion({ token: 'otra', codigo: QR_CENA, contratoId: 10, opcion: 'Normal' })).invalido, true);
  // La elección hecha en el celular también se puede cambiar en el tótem hasta las 10:00.
  db.choices.length = 0;
  db.choices.push({ id: '950', fields: { Clave: '222222222|10|2026-12-01|Cena', Rut: '222222222', ContratoId: 10, Opcion: 'Normal' } });
  e = await totem.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'Hipocalórico' });
  assert.strictEqual(e.ok, true);
  assert.strictEqual(db.choices.length, 1);
  assert.strictEqual(db.choices[0].fields.Opcion, 'Hipocalórico');
  // Pasadas las 10:00 del mismo día ya no se puede elegir (aunque el desayuno siga abierto hasta las 10:30).
  db.choices.length = 0;
  db.vouchers.length = 0;
  clock = new Date('2026-12-01T13:15:00Z'); // 10:15 Chile
  db.choices.push({ id: '970', fields: { Clave: '222222222|10|2026-12-01|Cena', Rut: '222222222', ContratoId: 10, Opcion: 'Hipocalórico' } });
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10 });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.comida, 'Desayuno');
  assert.strictEqual(v.eleccion, undefined);
  // El voucher del desayuno lleva escrita la cena que eligió (trazabilidad), aunque ya no pueda cambiarla.
  assert.deepStrictEqual(v.cena, { opcion: 'Hipocalórico' });
  db.choices.length = 0;
  // Sin elegir nada, la cena que lleva escrita es Normal; quien no tiene cena hipocalórica no lleva línea de cena.
  db.vouchers.length = 0;
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10 });
  assert.deepStrictEqual(v.cena, { opcion: 'Normal' });
  assert.strictEqual((await totem.vale({ token: KEY, codigo: QR_2024 })).cena, undefined);
  db.vouchers.length = 0;
  // En el almuerzo ya no se ofrece elegir ni se escribe cena en el voucher.
  clock = new Date('2026-12-01T16:00:00Z'); // 13:00 Chile
  v = await totem.vale({ token: KEY, codigo: QR_CENA, contratoId: 10 });
  assert.strictEqual(v.comida, 'Almuerzo');
  assert.strictEqual(v.eleccion, undefined);
  assert.strictEqual(v.cena, undefined);
  db.vouchers.length = 0;
  clock = new Date('2026-12-01T13:30:00Z');
  e = await totem.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'Hipocalórico' });
  assert.strictEqual(e.ok, false);
  assert.strictEqual(e.cerrada, true);
  assert.strictEqual(db.choices.length, 0);
  // Dos toques casi juntos: queda una sola fila y vale la última.
  clock = new Date('2026-12-01T12:16:35Z');
  const raceChoice = createTotemHandlers({ repo: Object.assign({}, repo, { listChoicesOf: (() => { let first = true; return async (rut, c) => { if (first) { first = false; return []; } return db.choices.filter((x) => x.fields.Rut === rut && x.fields.ContratoId === Number(c)); }; })() }), now: () => clock });
  db.choices.push({ id: '960', fields: { Clave: '222222222|10|2026-12-01|Cena', Rut: '222222222', ContratoId: 10, Opcion: 'Hipocalórico' } });
  e = await raceChoice.eleccion({ token: KEY, codigo: QR_CENA, contratoId: 10, opcion: 'Normal' });
  assert.strictEqual(e.ok, true);
  assert.strictEqual(db.choices.length, 1);
  assert.strictEqual(db.choices[0].fields.Opcion, 'Normal');
  clock = new Date('2026-12-01T16:00:00Z');

  // Velocidad: con memoria activa, el segundo carnet no vuelve a pedir horarios, tarifas ni empresa a SharePoint.
  {
    const calls = { schedules: 0, rates: 0, diners: 0 };
    const counting = Object.assign({}, repo, {
      listTotemSchedules: async () => { calls.schedules += 1; return repo.listTotemSchedules(); },
      listActiveRates: async (id) => { calls.rates += 1; return repo.listActiveRates(id); },
      findDiners: async (rut) => { calls.diners += 1; return repo.findDiners(rut); }
    });
    const fast = createTotemHandlers({ repo: counting, now: () => clock, cacheMs: 60000 });
    clock = new Date('2026-12-01T16:00:00Z');
    db.vouchers.length = 0;
    await fast.vale({ token: KEY, codigo: QR_2024 });
    db.vouchers.length = 0;
    await fast.vale({ token: KEY, codigo: QR_2024 });
    assert.deepStrictEqual(calls, { schedules: 1, rates: 1, diners: 1 });
    db.vouchers.length = 0;
  }

  // Doble lectura casi simultánea: el segundo no crea otro vale, avisa duplicado.
  const racing = createTotemHandlers({ repo: Object.assign({}, repo, { findVoucher: (() => { let first = true; return async (clave) => { if (first) { first = false; return undefined; } return db.vouchers.find((x) => x.fields.Clave === clave); }; })() }), now: () => clock });
  db.vouchers.length = 0;
  db.vouchers.push({ id: '777', fields: { Clave: '10000013K|2026-12-01|Almuerzo', Opcion: 'Normal', Impreso: '2026-12-01T16:00:00Z' } });
  v = await racing.vale({ token: KEY, codigo: QR_2024 });
  assert.ok(v.duplicado);
  assert.strictEqual(db.vouchers.length, 1);

  console.log('tótem: todo bien');
})().catch((error) => { console.error(error); process.exit(1); });
