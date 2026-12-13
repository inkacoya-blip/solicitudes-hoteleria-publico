const assert = require('assert');
process.env.PORTAL_SESSION_SECRET = 'clave-de-prueba-no-real';
const { hashPin } = require('../api/shared/hash');
const { createHandlers } = require('../api/shared/hkHandlers');
const salida = require('../api/shared/salidaCore');

const SALT = 'c0d1e2f3a4b5c0d1e2f3a4b5c0d1e2f3';
const duplicate = () => Object.assign(new Error('dup'), { detail: 'The list item already has the value' });
const db = {
  staff: [{ id: '5', fields: { Title: 'Pedro Soto', Codigo: 'CON-001', Rol: 'Conductor', Activo: true, PinSalt: SALT, PinHash: hashPin('931746', SALT), PinIntentosFallidos: 0 } }],
  vehicles: [
    { id: '1', fields: { Title: 'PDGG29', Tipo: 'Camioneta', Marca: 'Toyota', Modelo: 'Hilux', Kilometraje: 80000, Activo: true } },
    { id: '2', fields: { Title: 'TZVB53', Tipo: 'Camioneta', Marca: 'Maxus', Modelo: 'T60', Activo: true } },
    { id: '3', fields: { Title: 'AB1234', Tipo: 'Camión', Activo: false } }
  ],
  trips: []
};
const repo = {
  findStaffByCode: async (code) => db.staff.find((p) => p.fields.Codigo === code),
  getStaffById: async (id) => db.staff.find((p) => p.id === String(id)),
  updateStaff: async (id, fields) => { Object.assign(db.staff.find((p) => p.id === String(id)).fields, fields); },
  listVehicles: async () => db.vehicles,
  updateVehicle: async (id, fields) => { Object.assign(db.vehicles.find((v) => v.id === String(id)).fields, fields); },
  createTrip: async (fields) => {
    if (db.trips.some((t) => t.SubmissionId === fields.SubmissionId)) throw duplicate();
    db.trips.push({ ...fields });
  }
};
const handlers = createHandlers({ repo, uploadFile: async () => '', now: () => new Date('2026-12-14T10:15:00Z') });

const allOk = () => Object.fromEntries(salida.VEHICLE_QUESTIONS.map((q) => [String(q.n), 'ok']));
const good = { horasSueno: '7', conSueno: false, remedioAlcohol: false, saludOk: true, respuestas: allOk(), kilometraje: '80.250' };

(async () => {
  // --- Reglas puras
  assert.strictEqual(salida.parseSleepHours('6,5'), 6.5);
  assert.strictEqual(salida.parseSleepHours('25'), undefined);
  assert.strictEqual(salida.evaluateTrip(good, 80000).value.Resultado, 'Apto');
  assert.strictEqual(salida.evaluateTrip(good, 80000).value.Kilometraje, 80250, 'acepta el kilometraje con punto de miles');
  const tired = salida.evaluateTrip({ ...good, horasSueno: '5' }, 80000).value;
  assert.strictEqual(tired.Resultado, 'No apto', 'menos de 6 horas de sueño');
  assert.ok(/Durmió 5 horas/.test(tired.Fallas));
  assert.strictEqual(salida.evaluateTrip({ ...good, horasSueno: '6' }, 80000).value.Resultado, 'Apto', 'justo 6 horas sí sale');
  assert.strictEqual(salida.evaluateTrip({ ...good, conSueno: true }).value.Resultado, 'No apto');
  assert.strictEqual(salida.evaluateTrip({ ...good, remedioAlcohol: true }).value.Resultado, 'No apto');
  assert.strictEqual(salida.evaluateTrip({ ...good, saludOk: false }).value.Resultado, 'No apto');
  assert.strictEqual(salida.evaluateTrip({ ...good, conSueno: undefined }).ok, false, 'faltan preguntas de la persona');
  const brake = salida.evaluateTrip({ ...good, respuestas: { ...allOk(), 3: 'falla' }, observacion: 'Freno de mano suelto' }).value;
  assert.strictEqual(brake.Resultado, 'No apto', 'una falla importante no deja salir');
  const spare = salida.evaluateTrip({ ...good, respuestas: { ...allOk(), 9: 'falla' }, observacion: 'Falta la gata' }).value;
  assert.strictEqual(spare.Resultado, 'Apto', 'una falla menor queda anotada pero deja salir');
  assert.ok(/Rueda de repuesto/.test(spare.Fallas));
  assert.strictEqual(salida.evaluateTrip({ ...good, respuestas: { ...allOk(), 9: 'falla' } }).ok, false, 'una falla pide observación');
  assert.strictEqual(salida.evaluateTrip({ ...good, respuestas: { ...allOk(), 3: 'na' } }).ok, false, 'una importante no puede ser «No aplica»');
  assert.strictEqual(salida.evaluateTrip({ ...good, respuestas: { ...allOk(), 17: 'na' } }).ok, true);
  assert.strictEqual(salida.evaluateTrip({ ...good, kilometraje: '70000' }, 80000).ok, false, 'el kilometraje no baja');
  assert.strictEqual(salida.evaluateTrip({ ...good, kilometraje: '' }, 80000).ok, false, 'pide kilometraje');
  assert.strictEqual(salida.isPlate('pd-gg29'), true);
  assert.strictEqual(salida.isPlate("x' or 1"), false);

  // --- Acciones
  const login = await handlers.login({ codigo: 'CON-001', pin: '931746' });
  assert.strictEqual(login.ok, true);
  const token = login.sessionToken;
  const list = await handlers.vehiculoList({ sessionToken: token });
  assert.deepStrictEqual(list.vehiculos.map((v) => v.patente), ['PDGG29', 'TZVB53'], 'solo los vehículos en uso');
  const scan = await handlers.vehiculoScan({ sessionToken: token, patente: 'pdgg29' });
  assert.strictEqual(scan.ok, true);
  assert.strictEqual(scan.minimoSueno, 6);
  assert.strictEqual(scan.preguntas.length, salida.VEHICLE_QUESTIONS.length);
  assert.strictEqual((await handlers.vehiculoScan({ sessionToken: token, patente: 'AB1234' })).ok, false, 'fuera de uso');
  assert.strictEqual((await handlers.vehiculoScan({ sessionToken: 'basura', patente: 'PDGG29' })).sessionExpired, true);

  const ok = await handlers.salidaRecord({ sessionToken: token, patente: 'PDGG29', submissionId: 's-1', ...good });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.resultado, 'Apto');
  assert.strictEqual(db.trips[0].Fecha, '2026-12-14');
  assert.strictEqual(db.trips[0].Hora, '07:15', 'hora de Chile');
  assert.strictEqual(db.trips[0].ConductorCodigo, 'CON-001');
  assert.strictEqual(db.trips[0].VehiculoId, 1);
  assert.strictEqual(db.vehicles[0].fields.Kilometraje, 80250, 'deja al día el kilometraje del ERP');
  const again = await handlers.salidaRecord({ sessionToken: token, patente: 'PDGG29', submissionId: 's-1', ...good });
  assert.strictEqual(again.duplicado, true, 'doble toque no duplica');
  assert.strictEqual(db.trips.length, 1);

  const no = await handlers.salidaRecord({ sessionToken: token, patente: 'PDGG29', submissionId: 's-2', ...good, horasSueno: '4', kilometraje: '80300', resultado: 'Apto' });
  assert.strictEqual(no.resultado, 'No apto', 'el celular no decide el resultado');
  assert.ok(/NO SALGAS/.test(no.message));
  assert.strictEqual(db.trips[1].Resultado, 'No apto');

  console.log('Todas las pruebas del checklist antes de salir pasaron.');
})().catch((error) => { console.error(error); process.exit(1); });
