/**
 * Ficha de ingreso por link (ficha.html): reglas puras, sin SharePoint.
 * El trabajador nuevo llena su ficha desde el celular; Irma (RR.HH.) la revisa en el ERP
 * (Personas › Contratar) antes de que exista como persona. El servidor decide todo:
 * la página solo envía texto y el servidor lo vuelve a validar aquí.
 * Las claves de `ficha` son las mismas de IHrPerson en el ERP (hrDocModel.ts).
 */

const ESTADOS_CIVILES = ['Soltero/a', 'Casado/a', 'Conviviente civil', 'Divorciado/a', 'Viudo/a'];
const AFPS = ['Capital', 'Cuprum', 'Habitat', 'Modelo', 'PlanVital', 'Provida', 'Uno', 'No cotizo en AFP'];
const TIPOS_CUENTA = ['Cuenta RUT o Vista', 'Cuenta Corriente', 'Cuenta de Ahorro'];
const TALLAS = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const TALLAS_PANTALON = ['36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56'];
const TALLAS_CALZADO = ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48'];

/** Mismas listas que el ERP (hrDocModel.ts): el dato se escribe igual en todas las fichas. */
const PARENTESCOS = ['Madre', 'Padre', 'Cónyuge o conviviente', 'Hijo/a', 'Hermano/a', 'Otro familiar', 'Otra persona'];
const NIVELES_EDUCACIONALES = ['Básica incompleta', 'Básica completa', 'Media incompleta', 'Media completa', 'Técnico de nivel superior', 'Universitaria incompleta', 'Universitaria completa', 'Postgrado'];
const GRUPOS_SANGUINEOS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'No sé', 'Prefiero no informar'];
/** Enfermedades y alergias: siempre se responden; «Sí, tengo» pide escribir cuál (dato sensible, Ley 19.628 reformada por la Ley 21.719). */
const SALUD_RESPUESTAS = ['No presento', 'Prefiero no informar', 'Sí, tengo'];
const CLASES_LICENCIA = ['No posee', 'B', 'A1', 'A2', 'A3', 'A4', 'A5', 'C', 'D', 'E', 'F'];

/** Preguntas que solo el trabajador sabe responder (las del trabajo las marca RR.HH. al contratar). Se responden Sí o No. */
const WORKER_FLAGS = {
  empleoAnterior: '¿Trabajaste con contrato en otra empresa?',
  cargasFamiliares: '¿Quieres tramitar cargas familiares (hijos, cónyuge u otros)?'
};

/** La misma declaración que imprime el ERP en la ficha (hrAcuseDocs.ts, FICHA_DECLARACION). */
const DECLARACION = 'Declaro que los datos de esta ficha son verdaderos y completos, y que son de mi exclusiva responsabilidad. Me comprometo a avisar por escrito a RR.HH. cualquier cambio (domicilio, teléfono, correo electrónico, contacto de emergencia, previsión, cuenta bancaria, estado civil, licencia de conducir y permiso de trabajo, si lo tengo). Sé que entregar información falsa puede tener las consecuencias que establece la ley, incluido el término del contrato cuando corresponda, y que mis pagos o trámites pueden retrasarse si mis datos no están al día. Los datos de salud los entrego en forma voluntaria y solo para que me atiendan en una emergencia (Ley N° 19.628, reformada por la Ley N° 21.719). El primer día firmaré esta misma ficha impresa, con mi huella.';

function normalizeRut(value) {
  return String(value || '').replace(/[^0-9kK]/g, '').toUpperCase();
}

function validateRut(value) {
  const rut = normalizeRut(value);
  if (rut.length < 2 || rut.length > 9) return false;
  const body = rut.slice(0, -1);
  if (!/^\d+$/.test(body)) return false;
  let sum = 0;
  let multiplier = 2;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    sum += Number(body[i]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const rest = 11 - (sum % 11);
  const expected = rest === 11 ? '0' : rest === 10 ? 'K' : String(rest);
  return rut.slice(-1) === expected;
}

function clean(value, max) {
  return String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function ageOn(birthIso, todayIso) {
  const [by, bm, bd] = birthIso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  return ty - by - ((tm < bm || (tm === bm && td < bd)) ? 1 : 0);
}

/**
 * Valida lo que manda el celular. Devuelve { ok:true, value:{ ficha, flags } } o { ok:false, message }.
 * todayIso = fecha de Chile (AAAA-MM-DD).
 */
function validateFicha(input, todayIso) {
  const src = input && typeof input === 'object' ? input : {};
  const f = {
    nombres: clean(src.nombres, 80).toUpperCase(),
    apellidos: clean(src.apellidos, 80).toUpperCase(),
    rut: normalizeRut(src.rut),
    nacionalidad: clean(src.nacionalidad, 40),
    fechaNacimiento: clean(src.fechaNacimiento, 10),
    estadoCivil: clean(src.estadoCivil, 40),
    domicilio: clean(src.domicilio, 160),
    comuna: clean(src.comuna, 60),
    correo: clean(src.correo, 120).toLowerCase(),
    telefono: clean(src.telefono, 20),
    afp: clean(src.afp, 40),
    salud: clean(src.salud, 120),
    banco: clean(src.banco, 60),
    tipoCuenta: clean(src.tipoCuenta, 40),
    numeroCuenta: clean(src.numeroCuenta, 30),
    contactoEmergencia: clean(src.contactoEmergencia, 120),
    parentescoEmergencia: clean(src.parentescoEmergencia, 40),
    telefonoEmergencia: clean(src.telefonoEmergencia, 20),
    nivelEducacional: clean(src.nivelEducacional, 40),
    tituloProfesional: clean(src.tituloProfesional, 120),
    numeroCargas: clean(src.numeroCargas, 2),
    estatura: clean(src.estatura, 3),
    peso: clean(src.peso, 3),
    grupoSanguineo: clean(src.grupoSanguineo, 30),
    enfermedades: clean(src.enfermedades, 200),
    alergias: clean(src.alergias, 200),
    licencias: Array.isArray(src.licencias) ? src.licencias.map((v) => clean(v, 10)).filter((v) => CLASES_LICENCIA.indexOf(v) >= 0) : [],
    licenciaVence: clean(src.licenciaVence, 10),
    tallaRopa: clean(src.tallaRopa, 6).toUpperCase(),
    tallaChaqueta: clean(src.tallaChaqueta, 6).toUpperCase(),
    tallaPantalon: clean(src.tallaPantalon, 6).toUpperCase(),
    tallaCalzado: clean(src.tallaCalzado, 6),
    tallaPrimeraCapa: clean(src.tallaPrimeraCapa, 6).toUpperCase(),
    permisoTipo: clean(src.permisoTipo, 80),
    permisoVence: clean(src.permisoVence, 10)
  };
  const fail = (message) => ({ ok: false, message });
  if (!f.nombres || !f.apellidos) return fail('Escribe tus nombres y tus apellidos.');
  if (!validateRut(f.rut)) return fail('Tu RUT no es válido. Revisa los números y el dígito verificador.');
  if (!f.nacionalidad) return fail('Escribe tu nacionalidad.');
  if (!isIsoDate(f.fechaNacimiento)) return fail('Indica tu fecha de nacimiento.');
  const age = ageOn(f.fechaNacimiento, todayIso);
  if (age < 15 || age > 90) return fail('Revisa tu fecha de nacimiento.');
  if (ESTADOS_CIVILES.indexOf(f.estadoCivil) < 0) return fail('Elige tu estado civil.');
  if (!f.domicilio || !f.comuna) return fail('Escribe tu domicilio y tu comuna.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.correo)) return fail('Escribe tu correo electrónico: es obligatorio.');
  if (!/^[+\d][\d\s]{7,18}$/.test(f.telefono)) return fail('Revisa tu teléfono (ej. +56 9 1234 5678).');
  if (AFPS.indexOf(f.afp) < 0) return fail('Elige tu AFP.');
  if (!/^(Fonasa|Isapre .{2,})$/.test(f.salud)) return fail('Indica si estás en Fonasa o en qué Isapre y plan.');
  if (!f.banco || !f.numeroCuenta || TIPOS_CUENTA.indexOf(f.tipoCuenta) < 0) return fail('Completa la cuenta para el pago del sueldo: banco, tipo y número.');
  if (!/^[\d-]{4,30}$/.test(f.numeroCuenta)) return fail('El número de cuenta solo lleva números.');
  if (!f.contactoEmergencia || !/^[+\d][\d\s]{7,18}$/.test(f.telefonoEmergencia)) return fail('Escribe el nombre y el teléfono de tu contacto de emergencia.');
  if (PARENTESCOS.indexOf(f.parentescoEmergencia) < 0) return fail('Elige el parentesco de tu contacto de emergencia.');
  if (NIVELES_EDUCACIONALES.indexOf(f.nivelEducacional) < 0) return fail('Elige tu nivel educacional.');
  if (f.licencias.length === 0) return fail('Marca qué licencias de conducir tienes, o «No posee».');
  if (f.licencias.indexOf('No posee') >= 0 && f.licencias.length > 1) return fail('Si marcas «No posee», no marques otra licencia.');
  if (f.licencias.indexOf('No posee') < 0 && !isIsoDate(f.licenciaVence)) return fail('Indica cuándo vence tu licencia de conducir.');
  if (f.licencias.indexOf('No posee') >= 0) f.licenciaVence = '';
  if (GRUPOS_SANGUINEOS.indexOf(f.grupoSanguineo) < 0) return fail('Elige tu grupo sanguíneo (o «No sé» / «Prefiero no informar»).');
  if (!f.enfermedades || f.enfermedades === 'Sí, tengo') return fail('Responde si tienes enfermedades: «No presento», «Prefiero no informar» o escribe cuál.');
  if (!f.alergias || f.alergias === 'Sí, tengo') return fail('Responde si tienes alergias: «No presento», «Prefiero no informar» o escribe a qué.');
  if (f.estatura && !/^\d{2,3}$/.test(f.estatura)) return fail('La estatura va en centímetros (ej. 165).');
  if (f.peso && !/^\d{2,3}$/.test(f.peso)) return fail('El peso va en kilos (ej. 70).');
  if (TALLAS.indexOf(f.tallaRopa) < 0) return fail('Elige tu talla de polera.');
  if (TALLAS.indexOf(f.tallaChaqueta) < 0) return fail('Elige tu talla de chaqueta.');
  if (TALLAS_PANTALON.indexOf(f.tallaPantalon) < 0) return fail('Elige tu talla de pantalón.');
  if (TALLAS_CALZADO.indexOf(f.tallaCalzado) < 0) return fail('Elige tu talla de zapato.');
  if (TALLAS.indexOf(f.tallaPrimeraCapa) < 0) return fail('Elige tu talla de primera capa.');
  const extranjero = !/^chilen[oa]$/i.test(f.nacionalidad);
  if (extranjero) {
    if (!f.permisoTipo) return fail('Como no eres chileno/a, indica tu permiso de residencia o de trabajo.');
    if (f.permisoVence && !isIsoDate(f.permisoVence)) return fail('Revisa la fecha de vencimiento de tu permiso.');
  } else {
    f.permisoTipo = '';
    f.permisoVence = '';
  }
  if (src.declaracion !== true) return fail('Para enviar debes aceptar la declaración del final.');
  const answers = src.flags && typeof src.flags === 'object' ? src.flags : {};
  const flags = Object.keys(WORKER_FLAGS).filter((key) => answers[key] === true);
  if (flags.indexOf('cargasFamiliares') >= 0) {
    if (!/^[1-9]$/.test(f.numeroCargas)) return fail('Indica cuántas cargas familiares quieres tramitar.');
  } else {
    f.numeroCargas = '0';
  }
  // El ERP guarda las licencias como texto: «B, A2» o «No posee».
  f.licencias = f.licencias.join(', ');
  if (extranjero) flags.push('extranjero');
  if (age < 18) flags.push('menor');
  return { ok: true, value: { ficha: f, flags } };
}

module.exports = {
  ESTADOS_CIVILES, AFPS, TIPOS_CUENTA, TALLAS, TALLAS_PANTALON, TALLAS_CALZADO, WORKER_FLAGS, DECLARACION,
  PARENTESCOS, NIVELES_EDUCACIONALES, GRUPOS_SANGUINEOS, SALUD_RESPUESTAS, CLASES_LICENCIA,
  normalizeRut, validateRut, validateFicha
};
