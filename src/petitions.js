'use strict';
/*
 * Recogidas de firmas: modalidad legal, datos obligatorios y conservación.
 *
 *  apoyo       Apoyo vecinal a una petición que presenta la propia asociación en su nombre.
 *              Las firmas muestran respaldo; no son un requisito legal. Datos mínimos.
 *
 *  peticion    Derecho de petición colectivo (art. 29 CE y Ley Orgánica 4/2001), ante el Ayuntamiento,
 *              la Generalitat u otra administración. El escrito debe incluir, de cada firmante, nombre y
 *              apellidos, identificación, nacionalidad y domicilio para notificaciones, y estar FIRMADO por
 *              todos (art. 4 LO 4/2001). Por medios electrónicos solo vale si se acredita la autenticidad.
 *
 *  iniciativa  Iniciativa ciudadana municipal (art. 70 bis.2 Ley 7/1985 de Bases de Régimen Local) o
 *              consulta ciudadana / proceso participativo de iniciativa ciudadana (Ley catalana 10/2014 y
 *              reglamento municipal). Solo cuentan personas empadronadas en Piera con derecho a participar,
 *              y el Ayuntamiento coteja las firmas con el padrón. La firma debe ser manuscrita en los pliegos
 *              (o con firma electrónica cualificada: DNIe, idCAT, certificado). La firma en el portal sirve
 *              de pre-adhesión: la junta registra después que la persona ha firmado el pliego en papel.
 */
const { all, run, now } = require('./db');

const MODALIDADES = {
  apoyo: {
    label: 'Apoyo vecinal',
    short: 'Apoyo vecinal a una petición de la asociación',
    help: 'La asociación presenta la petición en su nombre y las firmas acreditan el respaldo vecinal. No hace falta firma manuscrita.',
  },
  peticion: {
    label: 'Derecho de petición colectivo',
    short: 'Petición colectiva ante una administración (Ley Orgánica 4/2001)',
    help: 'Se presenta ante el Ayuntamiento, la Generalitat u otra administración. Se piden nombre, DNI/NIE, nacionalidad y domicilio de cada firmante. Para que tenga plena validez, imprime los pliegos y que cada persona firme a mano (o preséntalo con firma electrónica).',
  },
  iniciativa: {
    label: 'Iniciativa o consulta ciudadana municipal',
    short: 'Iniciativa ciudadana municipal o consulta (Ley 7/1985 art. 70 bis, Ley 10/2014)',
    help: 'Solo cuentan vecinos empadronados en Piera con la edad mínima. Se piden además la fecha de nacimiento y una declaración responsable. La firma debe hacerse a mano en los pliegos (o con firma electrónica cualificada): la del portal es una pre-adhesión. Pide antes al Ayuntamiento el modelo de pliego y el número de firmas necesario.',
  },
};

const isModalidad = (m) => Object.prototype.hasOwnProperty.call(MODALIDADES, m);

/** Requisitos efectivos de una recogida según su modalidad */
function requirements(cfg) {
  const m = isModalidad(cfg.modalidad) ? cfg.modalidad : 'apoyo';
  return {
    modalidad: m,
    dni: m !== 'apoyo' || !!cfg.require_dni,
    address: m !== 'apoyo' || !!cfg.require_address,
    nationality: m !== 'apoyo',
    birth: m === 'iniciativa',
    declaration: m === 'iniciativa',
    paper: m !== 'apoyo', // conviene (peticion) o es obligatoria (iniciativa) la firma en pliego
    drawn: cfg.drawn === undefined ? m !== 'apoyo' : !!cfg.drawn, // firma dibujada en pantalla
    paperRequired: m === 'iniciativa',
    minAge: m === 'iniciativa' ? Math.min(18, Math.max(16, parseInt(cfg.min_age, 10) || 18)) : null,
    destinatario: String(cfg.destinatario || 'Ayuntamiento de Piera'),
    retainDays: Math.min(1825, Math.max(30, parseInt(cfg.retain_days, 10) || 365)),
    // Confirmar la firma por correo (activado por defecto; funciona en cuanto el correo del portal está configurado)
    confirmEmailWanted: cfg.confirm_email !== false,
    confirmEmail: cfg.confirm_email !== false && require('./mailer').configured(),
  };
}

const NATIONALITIES = ['Española', 'De otro país de la Unión Europea', 'De otro país'];

function ageOn(birthIso, at = new Date()) {
  const b = new Date(birthIso + 'T00:00:00');
  if (Number.isNaN(b.getTime())) return null;
  let a = at.getFullYear() - b.getFullYear();
  const m = at.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < b.getDate())) a--;
  return a;
}

/** Fecha en la que se anonimizan las firmas de una recogida cerrada (o null si sigue abierta) */
function retentionDate(item, cfg) {
  const r = requirements(cfg);
  const closed = item.closes_at && Date.parse(item.closes_at) <= Date.now() ? item.closes_at
    : item.status === 'cerrado' ? (item.updated_at || item.created_at) : null;
  if (!closed) return null;
  return new Date(Date.parse(closed) + r.retainDays * 86400_000).toISOString();
}

/**
 * Anonimiza las firmas de las recogidas cerradas hace más del plazo de conservación (por defecto 1 año).
 * Se conserva el número de firmas, pero se borran nombre, email, DNI, domicilio y demás datos personales.
 */
function sweep() {
  const items = all(`SELECT i.id, i.status, i.closes_at, i.updated_at, i.created_at, i.config FROM items i
    JOIN spaces s ON s.id = i.space_id WHERE s.type = 'peticion'`);
  let n = 0;
  for (const item of items) {
    let cfg = {};
    try { cfg = JSON.parse(item.config || '{}'); } catch { /* vacío */ }
    const until = retentionDate(item, cfg);
    if (!until || Date.parse(until) > Date.now()) continue;
    const r = run(`UPDATE signatures SET name = 'Firmante (datos eliminados)', email = 'anonimizada-' || id || '@invalid', dni = NULL, address = NULL,
        nationality = NULL, birth_date = NULL, comment = NULL, public_name = 0, user_id = NULL, ip_hash = NULL, signature_png = NULL, anonymized_at = ?
      WHERE item_id = ? AND anonymized_at IS NULL`, now(), item.id);
    n += Number(r.changes || 0);
  }
  if (n) console.log(`Conservación de datos: ${n} firma(s) anonimizada(s) por fin del plazo.`);
  const yearAgo = new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10);
  const r = run("DELETE FROM reservations WHERE date < ?", yearAgo);
  if (r.changes) console.log(`Conservación de datos: ${r.changes} reserva(s) antigua(s) borrada(s).`);
  return n;
}

/** Valida la firma dibujada: PNG real, tamaño razonable y con trazos (no en blanco) */
function readSignature(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 600 || buf.length > 120 * 1024) return null;
  if (buf.readUInt32BE(0) !== 0x89504e47) return null;
  return 'data:image/png;base64,' + buf.toString('base64');
}

module.exports = { readSignature, MODALIDADES, isModalidad, requirements, NATIONALITIES, ageOn, retentionDate, sweep };
