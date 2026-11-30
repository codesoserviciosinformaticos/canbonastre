'use strict';
// Agenda: calendario mensual, listas de eventos y exportación a calendarios (iCalendar y Google Calendar)
const { all: allRaw } = require('./db');
const i18n = require('./i18n');
// Los eventos se devuelven ya en el idioma de la petición (catalán si tienen traducción)
const all = (...a) => { const rows = allRaw(...a); return /FROM events/.test(a[0]) ? rows.map((e) => i18n.event(e)) : rows; };

const TZ = 'Europe/Madrid';
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_CA = ['gener', 'febrer', 'març', 'abril', 'maig', 'juny', 'juliol', 'agost', 'setembre', 'octubre', 'novembre', 'desembre'];

// Fecha local (Madrid) de un instante, como 'YYYY-MM-DD'
const localDay = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ });
// Último día que ocupa un evento (si acaba justo a medianoche, no cuenta el día siguiente)
const lastDay = (e) => (e.ends_at && e.ends_at > e.starts_at ? localDay(new Date(Date.parse(e.ends_at) - 60_000).toISOString()) : localDay(e.starts_at));

/** Datos para pintar el mes `ym` ('YYYY-MM'); si no se indica, el mes actual */
function month(ym) {
  const today = localDay(new Date().toISOString());
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '')) || /^(\d{4})-(\d{2})/.exec(today);
  const y = +m[1]; const mo = +m[2];
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // semanas que empiezan en lunes
  const start = new Date(Date.UTC(y, mo - 1, 1 - lead));
  const cells = Math.ceil((lead + daysInMonth) / 7) * 7;
  const from = new Date(start.getTime() - 86400_000).toISOString();
  const to = new Date(start.getTime() + (cells + 1) * 86400_000).toISOString();
  const evs = all(`SELECT * FROM events WHERE published = 1 AND starts_at < ? AND COALESCE(ends_at, starts_at) >= ? ORDER BY starts_at`, to, from);
  const booked = all("SELECT date, start_time, end_time FROM reservations WHERE status = 'aprobada' AND date BETWEEN ? AND ?", localDay(from), localDay(to));
  const days = [];
  for (let i = 0; i < cells; i++) {
    const d = new Date(start.getTime() + i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    const list = evs.filter((e) => localDay(e.starts_at) <= key && lastDay(e) >= key);
    days.push({ key, n: d.getUTCDate(), inMonth: d.getUTCMonth() === mo - 1, today: key === today, events: list,
      booked: booked.filter((b) => b.date === key) });
  }
  const pad = (n) => String(n).padStart(2, '0');
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`;
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`;
  const monthEvents = evs.filter((e) => lastDay(e) >= `${y}-${pad(mo)}-01` && localDay(e.starts_at) <= `${y}-${pad(mo)}-${pad(daysInMonth)}`);
  return { ym: `${y}-${pad(mo)}`, label: i18n.current() === 'ca' ? `${MONTHS_CA[mo - 1]} de ${y}` : `${MONTHS[mo - 1]} de ${y}`, prev, next, isCurrent: today.startsWith(`${y}-${pad(mo)}`), weeks: chunk(days, 7), events: monthEvents };
}
const chunk = (a, n) => a.reduce((o, x, i) => (i % n ? o[o.length - 1].push(x) : o.push([x]), o), []);

function upcoming(limit = 6) {
  return all('SELECT * FROM events WHERE published = 1 AND COALESCE(ends_at, starts_at) >= ? ORDER BY starts_at LIMIT ?', new Date().toISOString(), limit);
}
function past(limit = 6) {
  return all('SELECT * FROM events WHERE published = 1 AND COALESCE(ends_at, starts_at) < ? ORDER BY starts_at DESC LIMIT ?', new Date().toISOString(), limit);
}
// Mes en el que conviene abrir el calendario: el actual o, si no hay nada, el del próximo evento
function defaultMonth() {
  const n = upcoming(1)[0];
  return n ? localDay(n.starts_at).slice(0, 7) : null;
}

// ---------- Exportación ----------
const icsTime = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const icsDay = (iso) => localDay(iso).replace(/-/g, '');
const icsText = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().replace(/([,;\\])/g, '\\$1').slice(0, 900);
const fold = (line) => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };

function vevent(e, baseUrl) {
  const end = e.ends_at || new Date(Date.parse(e.starts_at) + 3600_000).toISOString();
  return [
    'BEGIN:VEVENT', `UID:evento-${e.id}@canbonastre.org`, `DTSTAMP:${icsTime(new Date().toISOString())}`,
    e.all_day ? `DTSTART;VALUE=DATE:${icsDay(e.starts_at)}` : `DTSTART:${icsTime(e.starts_at)}`,
    e.all_day ? `DTEND;VALUE=DATE:${icsDay(new Date(Date.parse(end) + 86400_000).toISOString())}` : `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(e.title)}`, `DESCRIPTION:${icsText(e.description)}`, `LOCATION:${icsText([e.location, e.map_url].filter(Boolean).join(' · '))}`,
    ...(baseUrl ? [`URL:${baseUrl}/agenda/${e.id}`] : []), 'END:VEVENT',
  ].map(fold).join('\r\n');
}
function ics(events, baseUrl, name = 'Agenda AAVV Can Bonastre') {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AAVV Can Bonastre//Agenda//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${name}`, `X-WR-TIMEZONE:${TZ}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    ...events.map((e) => vevent(e, baseUrl)), 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
// Enlace «Añadir a Google Calendar»
function googleUrl(e, baseUrl) {
  const end = e.ends_at || new Date(Date.parse(e.starts_at) + 3600_000).toISOString();
  const dates = e.all_day ? `${icsDay(e.starts_at)}/${icsDay(new Date(Date.parse(end) + 86400_000).toISOString())}` : `${icsTime(e.starts_at)}/${icsTime(end)}`;
  const details = String(e.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600) + (baseUrl ? `\n\n${baseUrl}/agenda/${e.id}` : '');
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates, details, location: e.location || '', ctz: TZ }).toString();
}

module.exports = { month, upcoming, past, defaultMonth, ics, googleUrl, localDay, TZ };
