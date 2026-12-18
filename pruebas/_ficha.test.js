const assert = require('assert');
const { hashToken } = require('../api/shared/hash');
const { createHandlers } = require('../api/shared/fichaHandlers');
const core = require('../api/shared/fichaCore');

const TOKEN = 'a'.repeat(64);
const db = {
  links: [
    { id: '1', fields: { TokenHash: hashToken(TOKEN), Rut: '11111111-1', Cargo: 'Ayudante de Cocina Caliente', Estado: 'Activo', FechaExpiracion: '2026-12-25T00:00:00Z', Intentos: 0 } },
    { id: '2', fields: { TokenHash: hashToken('b'.repeat(64)), Rut: '11111111-1', Cargo: 'Camarero/a', Estado: 'Activo', FechaExpiracion: '2026-12-01T00:00:00Z' } }
  ]
};
const repo = {
  findLinkByTokenHash: async (h) => db.links.find((l) => l.fields.TokenHash === h) || null,
  updateLink: async (id, fields) => { Object.assign(db.links.find((l) => l.id === String(id)).fields, fields); }
};
const handlers = createHandlers({ repo, now: () => new Date('2026-12-18T15:00:00Z') });

const good = {
  nombres: 'Juan Andrés', apellidos: 'Pérez Soto', rut: '11.111.111-1', nacionalidad: 'Chilena', fechaNacimiento: '1990-05-04',
  estadoCivil: 'Soltero/a', domicilio: 'Atacama 100', comuna: 'Calama', correo: 'Juan@Correo.cl', telefono: '+56 9 1234 5678',
  afp: 'Modelo', salud: 'Fonasa', banco: 'BancoEstado', tipoCuenta: 'Cuenta RUT o Vista', numeroCuenta: '11111111',
  contactoEmergencia: 'María Soto', parentescoEmergencia: 'Madre', telefonoEmergencia: '+56 9 8765 4321',
  nivelEducacional: 'Media completa', tituloProfesional: '', numeroCargas: '2', estatura: '', peso: '',
  grupoSanguineo: 'O+', enfermedades: 'No presento', alergias: 'Prefiero no informar', licencias: ['B', 'A2'], licenciaVence: '2028-03-01',
  tallaRopa: 'M', tallaChaqueta: 'L', tallaPantalon: '42', tallaCalzado: '41', tallaPrimeraCapa: 'M',
  declaracion: true, flags: { cargasFamiliares: true, otra: true }
};

(async () => {
  // Reglas puras
  assert.strictEqual(core.validateRut('11.111.111-1'), true);
  assert.strictEqual(core.validateRut('11.111.111-2'), false);
  const v = core.validateFicha(good, '2026-12-18');
  assert.strictEqual(v.ok, true, v.message);
  assert.strictEqual(v.value.ficha.nombres, 'JUAN ANDRÉS', 'nombres en mayúsculas');
  assert.strictEqual(v.value.ficha.correo, 'juan@correo.cl');
  assert.deepStrictEqual(v.value.flags, ['cargasFamiliares'], 'solo preguntas conocidas');
  assert.strictEqual(core.validateFicha({ ...good, declaracion: false }, '2026-12-18').ok, false, 'sin declaración no se envía');
  assert.strictEqual(core.validateFicha({ ...good, tallaChaqueta: '' }, '2026-12-18').ok, false, 'pide talla de chaqueta');
  assert.strictEqual(core.validateFicha({ ...good, salud: 'Isapre' }, '2026-12-18').ok, false, 'isapre sin nombre');
  assert.strictEqual(core.validateFicha({ ...good, banco: '' }, '2026-12-18').ok, false, 'cuenta incompleta');
  assert.strictEqual(core.validateFicha({ ...good, banco: '', tipoCuenta: '', numeroCuenta: '' }, '2026-12-18').ok, false, 'la cuenta del sueldo es obligatoria');
  assert.strictEqual(core.validateFicha({ ...good, correo: '' }, '2026-12-18').ok, false, 'el correo es obligatorio');
  assert.strictEqual(core.validateFicha({ ...good, parentescoEmergencia: '' }, '2026-12-18').ok, false, 'pide parentesco');
  assert.strictEqual(core.validateFicha({ ...good, grupoSanguineo: '' }, '2026-12-18').ok, false, 'el grupo sanguíneo se responde');
  assert.strictEqual(core.validateFicha({ ...good, enfermedades: '' }, '2026-12-18').ok, false, 'enfermedades se responde');
  assert.strictEqual(core.validateFicha({ ...good, alergias: 'Sí, tengo' }, '2026-12-18').ok, false, 'si tiene alergia, escribe cuál');
  assert.strictEqual(core.validateFicha({ ...good, licencias: [] }, '2026-12-18').ok, false, 'licencias se responde');
  assert.strictEqual(core.validateFicha({ ...good, licencias: ['No posee', 'B'] }, '2026-12-18').ok, false, 'no posee no se mezcla');
  assert.strictEqual(core.validateFicha({ ...good, licenciaVence: '' }, '2026-12-18').ok, false, 'con licencia pide vencimiento');
  const sinLicencia = core.validateFicha({ ...good, licencias: ['No posee'], licenciaVence: '' }, '2026-12-18');
  assert.ok(sinLicencia.ok && sinLicencia.value.ficha.licencias === 'No posee');
  assert.strictEqual(v.value.ficha.licencias, 'B, A2');
  assert.strictEqual(core.validateFicha({ ...good, flags: { cargasFamiliares: true }, numeroCargas: '' }, '2026-12-18').ok, false, 'cuántas cargas');
  assert.strictEqual(core.validateFicha({ ...good, flags: {} }, '2026-12-18').value.ficha.numeroCargas, '0');
  assert.strictEqual(core.validateFicha({ ...good, rut: '111111111' }, '2026-12-18').ok, true, 'RUT sin puntos ni guión');
  assert.strictEqual(core.validateFicha({ ...good, nacionalidad: 'Boliviana' }, '2026-12-18').ok, false, 'extranjero pide permiso');
  const ext = core.validateFicha({ ...good, nacionalidad: 'Boliviana', permisoTipo: 'Residencia temporal', permisoVence: '2027-06-30' }, '2026-12-18');
  assert.ok(ext.ok && ext.value.flags.indexOf('extranjero') >= 0);
  const minor = core.validateFicha({ ...good, fechaNacimiento: '2010-01-01' }, '2026-12-18');
  assert.ok(minor.ok && minor.value.flags.indexOf('menor') >= 0);
  assert.ok(/</.test(core.validateFicha({ ...good, domicilio: '<b>x</b>' }, '2026-12-18').value.ficha.domicilio) === false, 'sin etiquetas');

  // Endpoint
  assert.strictEqual((await handlers.resolve({ token: 'nada' })).ok, false);
  assert.strictEqual((await handlers.resolve({ token: 'b'.repeat(64) })).ok, false, 'link vencido');
  const r = await handlers.resolve({ token: TOKEN });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.cargo, 'Ayudante de Cocina Caliente');
  assert.deepStrictEqual(Object.keys(r.opciones.preguntas), ['empleoAnterior', 'cargasFamiliares'], 'sin la pregunta de los 10 años');
  assert.ok(r.opciones.clasesLicencia.indexOf('No posee') === 0 && r.opciones.parentescos.length > 0);
  assert.ok(!JSON.stringify(r).includes('11111111'), 'nunca devuelve el RUT');

  const wrong = await handlers.submit({ token: TOKEN, ficha: { ...good, rut: '22.222.222-2' } });
  assert.strictEqual(wrong.ok, false);
  assert.ok(/no coincide/.test(wrong.message));
  assert.strictEqual(db.links[0].fields.Intentos, 1);

  const ok = await handlers.submit({ token: TOKEN, ficha: good });
  assert.strictEqual(ok.ok, true, ok.message);
  assert.strictEqual(db.links[0].fields.Estado, 'Recibida');
  assert.strictEqual(JSON.parse(db.links[0].fields.Datos).ficha.tallaPantalon, '42');
  assert.strictEqual(db.links[0].fields.Title, 'JUAN ANDRÉS PÉREZ SOTO');
  assert.strictEqual((await handlers.submit({ token: TOKEN, ficha: good })).ok, false, 'un solo envío por link');

  // 5 RUT equivocados anulan el link
  db.links[1].fields.FechaExpiracion = '2026-12-30T00:00:00Z';
  for (let i = 0; i < 5; i += 1) await handlers.submit({ token: 'b'.repeat(64), ficha: { ...good, rut: '22.222.222-2' } });
  assert.strictEqual(db.links[1].fields.Estado, 'Anulado');

  console.log('ficha: OK');
})().catch((error) => { console.error(error); process.exit(1); });
