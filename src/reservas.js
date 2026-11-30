'use strict';
// Reservas del local social: solicitud desde la web, revisión por la junta y bloqueo de fechas.
const { get, all, run, now } = require('./db');

// Socios: 25 € de limpieza. No socios: 60 € de alquiler (limpieza incluida).
const RULES = { maxPeople: 20, open: '09:00', close: '22:00', feeEuros: 25, feeNonMember: 60 };
const feeOf = (isMember) => (isMember ? RULES.feeEuros : RULES.feeNonMember);
const STATUS = { pendiente: 'Pendiente', aprobada: 'Aceptada', rechazada: 'Rechazada', cancelada: 'Cancelada' };
const REASONS = ['Cumpleaños', 'Celebración familiar', 'Reunión', 'Taller o actividad', 'Otro'];

const timeOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
const overlaps = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;

/** Reservas aceptadas de un día (para comprobar disponibilidad) */
const busyOn = (date) => all("SELECT start_time, end_time FROM reservations WHERE date = ? AND status = 'aprobada' ORDER BY start_time", date);

/** Valida una solicitud. Devuelve { v, errors } */
function read(body, user) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const v = {
    name: user ? user.name : s(body.name, 120),
    family: s(body.family, 120),
    email: user ? user.email : s(body.email, 200).toLowerCase(),
    phone: s(body.phone || (user && user.phone), 30),
    date: s(body.date, 10),
    start_time: s(body.start_time, 5),
    end_time: s(body.end_time, 5),
    people: parseInt(body.people, 10) || 0,
    reason: REASONS.includes(body.reason) ? body.reason : 'Otro',
    comment: s(body.comment, 1000),
    is_member: body.is_member === '0' ? 0 : 1,
  };
  // Quien tiene la cuota al día es socio/a aunque no lo marque
  if (user && require('./members').isCurrentMember(user.id)) v.is_member = 1;
  const errors = [];
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (v.is_member && v.family.length < 2) errors.push('Indica los apellidos de la familia socia.');
  if (!v.is_member && !v.family) v.family = '(no socio/a)';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) errors.push('El email no es válido.');
  if (v.phone.replace(/\D/g, '').length < 9) errors.push('Indica un teléfono de contacto.');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) errors.push('Elige la fecha.');
  else if (v.date <= today) errors.push('La fecha debe ser a partir de mañana.');
  else if (v.date > new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)) errors.push('Solo se puede reservar con un año de antelación como máximo.');
  if (!timeOk(v.start_time) || !timeOk(v.end_time)) errors.push('Indica la hora de inicio y de fin.');
  else if (v.start_time >= v.end_time) errors.push('La hora de fin debe ser posterior a la de inicio.');
  else if (v.start_time < RULES.open || v.end_time > RULES.close) errors.push(`El local se puede usar de ${RULES.open} a ${RULES.close}.`);
  if (v.people < 1 || v.people > RULES.maxPeople) errors.push(`El aforo máximo es de ${RULES.maxPeople} personas.`);
  if (!errors.length && busyOn(v.date).some((b) => overlaps(v.start_time, v.end_time, b.start_time, b.end_time))) {
    errors.push('El local ya está reservado en ese horario. Elige otra hora u otro día.');
  }
  if (!body.rules) errors.push('Debes aceptar las normas del local social.');
  if (!body.accept) errors.push('Debes aceptar la política de privacidad.');
  return { v, errors };
}

function create(v, user, ipHash) {
  const r = run(`INSERT INTO reservations (user_id, name, family, email, phone, date, start_time, end_time, people, reason, comment, status, ip_hash, created_at, updated_at, is_member)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?)`, user ? user.id : null, v.name, v.family, v.email, v.phone, v.date, v.start_time, v.end_time,
  v.people, v.reason, v.comment || null, ipHash, now(), now(), v.is_member);
  return Number(r.lastInsertRowid);
}

/** Días ocupados (aceptadas) entre dos fechas: para el calendario público, SIN datos personales */
function busyBetween(from, to) {
  return all("SELECT id, date, start_time, end_time FROM reservations WHERE status = 'aprobada' AND date BETWEEN ? AND ? ORDER BY date, start_time", from, to);
}

const pendingCount = () => get("SELECT COUNT(*) AS n FROM reservations WHERE status = 'pendiente'").n;

module.exports = { feeOf, RULES, STATUS, REASONS, read, create, busyOn, busyBetween, pendingCount, overlaps };
