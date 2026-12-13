/**
 * Checklist antes de salir con un vehículo de la empresa (lógica pura, sin red ni SharePoint).
 *
 * Primero el conductor dice cómo está él (sueño, remedios o alcohol, salud) y después revisa el vehículo.
 * Si algo importante sale mal, la salida queda «No apto»: el conductor no sale y el Jefe/a de Operaciones decide.
 * Preguntas del vehículo tomadas del checklist de «Vehículo liviano» del ERP de Inka Coya Transportes.
 * El mínimo de 6 horas de sueño y el aviso al Jefe/a de Operaciones los decidió la Gerente General (13-12-2026).
 */

const MIN_SLEEP_HOURS = 6;
const MAX_SLEEP_HOURS = 24;
const MAX_KM = 2000000;

/** Preguntas del vehículo. `c` = importante: si falla, no se sale. */
const VEHICLE_QUESTIONS = [
  { n: 1, s: 'Documentos', q: 'Documentos a bordo (padrón, permiso de circulación, revisión técnica y SOAP)', c: true },
  { n: 2, s: 'Luces', q: 'Luces altas, bajas, de freno, intermitentes y de retroceso', c: true },
  { n: 3, s: 'Manejo', q: 'Frenos de servicio y de estacionamiento', c: true },
  { n: 4, s: 'Manejo', q: 'Dirección sin juego ni ruidos', c: true },
  { n: 5, s: 'Manejo', q: 'Cinturón de seguridad', c: true },
  { n: 6, s: 'Manejo', q: 'Tablero sin luces de advertencia', c: true },
  { n: 7, s: 'Manejo', q: 'Bocina y alarma de retroceso', c: true },
  { n: 8, s: 'Neumáticos', q: 'Neumáticos sin cortes ni desgaste, y tuercas completas', c: true },
  { n: 9, s: 'Neumáticos', q: 'Rueda de repuesto, gata y llave de rueda', c: false },
  { n: 10, s: 'Seguridad', q: 'Extintor cargado, con sello y a mano', c: true },
  { n: 11, s: 'Seguridad', q: 'Botiquín, triángulos y chaleco reflectante', c: false },
  { n: 12, s: 'Motor', q: 'Sin fugas visibles (aceite, combustible, refrigerante)', c: true },
  { n: 13, s: 'Motor', q: 'Niveles de aceite, refrigerante y líquido de frenos', c: false },
  { n: 14, s: 'Cabina', q: 'Espejos, parabrisas y limpiaparabrisas', c: false },
  { n: 15, s: 'Cabina', q: 'Cabina limpia y ordenada', c: false },
  { n: 16, s: 'Carga', q: 'Carga de la tolva o del furgón bien amarrada', c: false },
  { n: 17, s: 'Faena', q: 'Baliza y pértiga (si la faena la exige)', c: false },
  { n: 18, s: 'Faena', q: 'Barra antivuelco (si la faena la exige)', c: false }
];

const ANSWERS = { ok: 'OK', falla: 'Con falla', na: 'No aplica' };

function asBoolean(value) {
  return value === true || value === false ? value : undefined;
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Horas dormidas: acepta «5,5» o «5.5»; entre 0 y 24. */
function parseSleepHours(value) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim().replace(',', '.') : '';
  if (!/^\d{1,2}(\.\d)?$/.test(text)) return undefined;
  const hours = Number(text);
  return hours >= 0 && hours <= MAX_SLEEP_HOURS ? hours : undefined;
}

/**
 * Revisa lo que mandó el celular y decide el resultado. Nunca confía en el resultado que traiga el navegador.
 * @returns {{ ok: false, message: string } | { ok: true, value: object }}
 */
function evaluateTrip(input, previousKm) {
  const body = input || {};
  const sueno = parseSleepHours(body.horasSueno);
  if (sueno === undefined) return { ok: false, message: 'Escribe cuántas horas dormiste anoche (por ejemplo 7 o 6,5).' };
  const conSueno = asBoolean(body.conSueno);
  const remedioAlcohol = asBoolean(body.remedioAlcohol);
  const saludOk = asBoolean(body.saludOk);
  if (conSueno === undefined || remedioAlcohol === undefined || saludOk === undefined) return { ok: false, message: 'Responde las 4 preguntas sobre cómo estás.' };

  const respuestas = body.respuestas && typeof body.respuestas === 'object' ? body.respuestas : {};
  const detail = [];
  for (const question of VEHICLE_QUESTIONS) {
    const raw = respuestas[String(question.n)];
    const answer = raw === 'ok' ? ANSWERS.ok : raw === 'falla' ? ANSWERS.falla : raw === 'na' && !question.c ? ANSWERS.na : '';
    if (!answer) return { ok: false, message: `Falta responder: ${question.q}.` };
    detail.push({ n: question.n, pregunta: question.q, importante: question.c, valor: answer });
  }

  let km;
  if (body.kilometraje !== undefined && body.kilometraje !== null && String(body.kilometraje).trim() !== '') {
    const text = String(body.kilometraje).replace(/[.\s]/g, '');
    if (!/^\d{1,7}$/.test(text) || Number(text) > MAX_KM) return { ok: false, message: 'El kilometraje no es válido (solo números).' };
    km = Number(text);
    if (typeof previousKm === 'number' && km < previousKm) return { ok: false, message: `El kilometraje no puede ser menor que el último registrado (${previousKm.toLocaleString('es-CL')} km).` };
  } else {
    return { ok: false, message: 'Anota el kilometraje que marca el tablero.' };
  }

  const fallas = [];
  if (sueno < MIN_SLEEP_HOURS) fallas.push(`Durmió ${String(sueno).replace('.', ',')} horas (mínimo ${MIN_SLEEP_HOURS})`);
  if (conSueno) fallas.push('Dice que tiene sueño o está muy cansado');
  if (remedioAlcohol) fallas.push('Tomó un remedio que da sueño o alcohol en las últimas 12 horas');
  if (!saludOk) fallas.push('No se siente bien de salud para manejar');
  const vehicleFails = detail.filter((item) => item.valor === ANSWERS.falla);
  const critical = vehicleFails.filter((item) => item.importante);
  vehicleFails.forEach((item) => fallas.push(`${item.importante ? 'Importante: ' : ''}${item.pregunta}`));

  const personaNoApta = sueno < MIN_SLEEP_HOURS || conSueno || remedioAlcohol || !saludOk;
  const observacion = cleanText(body.observacion, 1000);
  if (vehicleFails.length > 0 && observacion.length < 3) return { ok: false, message: 'Cuenta en la observación qué falla tiene el vehículo.' };

  return {
    ok: true,
    value: {
      HorasSueno: sueno,
      ConSueno: conSueno,
      RemedioAlcohol: remedioAlcohol,
      SaludOk: saludOk,
      Kilometraje: km,
      RespuestasJson: JSON.stringify(detail),
      Fallas: fallas.join(' · '),
      Observacion: observacion,
      Resultado: personaNoApta || critical.length > 0 ? 'No apto' : 'Apto'
    }
  };
}

/** Patente chilena normalizada (igual que el ERP): sin espacios, puntos ni guiones, en mayúsculas. */
function normalizePlate(text) {
  return String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function isPlate(text) {
  const plate = normalizePlate(text);
  return /^[A-Z]{4}\d{2}$/.test(plate) || /^[A-Z]{2}\d{4}$/.test(plate);
}

module.exports = { MIN_SLEEP_HOURS, VEHICLE_QUESTIONS, evaluateTrip, parseSleepHours, normalizePlate, isPlate };
