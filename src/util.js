'use strict';
const crypto = require('crypto');
const config = require('./config');

const TYPES = {
  peticion: {
    short: 'Firmas',
    label: 'Recogida de firmas',
    item: 'Petición',
    items: 'Peticiones',
    hint: 'Peticiones a las que los vecinos se adhieren con su firma.',
    defaults: { goal: 100, require_login: false, require_dni: false, require_address: true, show_signers: true,
      modalidad: 'apoyo', destinatario: 'Ayuntamiento de Piera', retain_days: 365, min_age: 18 },
  },
  votacion: {
    short: 'Votaciones',
    label: 'Votaciones',
    item: 'Votación',
    items: 'Votaciones',
    hint: 'Consultas con voto secreto. Solo votan vecinos registrados y validados, una vez por consulta.',
    defaults: { max_choices: 1, results: 'al_cerrar' },
  },
  sugerencias: {
    short: 'Sugerencias',
    label: 'Buzón de sugerencias',
    item: 'Buzón',
    items: 'Buzones',
    hint: 'Los vecinos envían propuestas, quejas o ideas y la junta las responde.',
    defaults: { allow_anonymous: true },
  },
  // Espacios sin elementos: son páginas de alta
  registro: {
    short: 'Vecinos',
    label: 'Registro de vecinos',
    item: null,
    items: null,
    hint: 'Página de alta para que los vecinos creen su cuenta (p. ej. vecinos.canbonastre.org).',
    defaults: {},
  },
  socios: {
    short: 'Hazte socio/a',
    label: 'Alta de socios',
    item: null,
    items: null,
    hint: 'Alta de socios con cuota anual y cobro automático (p. ej. socios.canbonastre.org). Los socios al corriente pueden votar.',
    defaults: {},
  },
};
const HAS_ITEMS = (type) => !!(TYPES[type] && TYPES[type].item);

const MEMBER_STATUS = {
  pendiente_pago: 'Pendiente de pago',
  activo: 'Al corriente',
  impagado: 'Cuota vencida',
  baja: 'Baja',
};

const moneyFmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
function fmtMoney(cents) { return moneyFmt.format((Number(cents) || 0) / 100); }

const ITEM_STATE_LABEL = {
  borrador: 'Borrador',
  proximo: 'Próximamente',
  abierto: 'Abierto',
  cerrado: 'Cerrado',
};

const SUGGESTION_STATUS = {
  nueva: 'Nueva',
  en_revision: 'En revisión',
  respondida: 'Respondida',
  archivada: 'Archivada',
};

function str(v, max = 500) {
  if (v === undefined || v === null) return '';
  return String(Array.isArray(v) ? v[0] : v).trim().slice(0, max);
}

function int(v, def = 0) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 200;

function normalizeDni(v) {
  return str(v, 20).toUpperCase().replace(/[\s.-]/g, '');
}

// Valida DNI y NIE españoles (letra de control)
function isValidDni(v) {
  const d = normalizeDni(v);
  const letters = 'TRWAGMYFPDXBNJZSQVHLCKE';
  let m = d.match(/^(\d{8})([A-Z])$/);
  if (m) return letters[parseInt(m[1], 10) % 23] === m[2];
  m = d.match(/^([XYZ])(\d{7})([A-Z])$/);
  if (m) {
    const num = parseInt('XYZ'.indexOf(m[1]) + m[2], 10);
    return letters[num % 23] === m[3];
  }
  return false;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/;
function validateSlug(slug) {
  if (!SLUG_RE.test(slug)) return 'El subdominio solo puede tener minúsculas, números y guiones (sin empezar ni acabar en guion).';
  if (config.reserved.has(slug)) return `"${slug}" es un subdominio reservado.`;
  return null;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Texto plano → párrafos HTML seguros (escapa todo; respeta saltos de línea; enlaza URLs)
function paragraphs(text) {
  if (!text) return '';
  return String(text).split(/\n{2,}/).map((p) => {
    let html = escapeHtml(p.trim()).replace(/\n/g, '<br>');
    html = html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" rel="noopener nofollow" target="_blank">$1</a>');
    return `<p>${html}</p>`;
  }).join('\n');
}

const dateFmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
const dayFmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long' });
function fmtDate(iso) { return iso ? dateFmt.format(new Date(iso)) : ''; }
function fmtDay(iso) { return iso ? dayFmt.format(new Date(iso)) : ''; }

// ISO (UTC) → valor para <input type="datetime-local"> en hora local
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// <input type="datetime-local"> (hora local) → ISO UTC
function fromLocalInput(v) {
  const s = str(v, 30);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseConfig(item, type) {
  let cfg = {};
  try { cfg = JSON.parse(item.config || '{}'); } catch { cfg = {}; }
  return { ...(TYPES[type] ? TYPES[type].defaults : {}), ...cfg };
}

function itemState(item, space) {
  if (space && space.status === 'archivado') return 'cerrado';
  if (item.status === 'borrador') return 'borrador';
  if (item.status === 'cerrado') return 'cerrado';
  const t = Date.now();
  if (item.opens_at && Date.parse(item.opens_at) > t) return 'proximo';
  if (item.closes_at && Date.parse(item.closes_at) <= t) return 'cerrado';
  return 'abierto';
}

function ipHash(req) {
  const { SECRET } = require('./db');
  return crypto.createHash('sha256').update(SECRET + '|' + (req.ip || '')).digest('hex').slice(0, 24);
}

// CSV para Excel en español: separador ";" y BOM UTF-8. Neutraliza fórmulas.
function toCsv(headers, rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.map(cell).join(';')];
  for (const r of rows) lines.push(r.map(cell).join(';'));
  return '﻿' + lines.join('\r\n');
}

function sendCsv(res, filename, headers, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`);
  res.send(toCsv(headers, rows));
}

// Redirecciones seguras: rutas relativas o URLs dentro del dominio base
// Con «req», también vale una URL completa del mismo sitio desde el que se navega (p. ej. vecinos.localhost:3000)
function safeNext(next, fallback = '/', req = null) {
  const n = str(next, 1000);
  if (!n) return fallback;
  if (n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\')) return n;
  try {
    const u = new URL(n);
    const h = u.hostname.toLowerCase();
    if ((u.protocol === 'https:' || u.protocol === 'http:') &&
        (h === config.baseDomain || h.endsWith('.' + config.baseDomain))) return u.toString();
    if (req && (u.protocol === 'https:' || u.protocol === 'http:') && u.host.toLowerCase() === String(req.get('host') || '').toLowerCase()) {
      return (u.pathname.startsWith('//') ? '/' : u.pathname) + u.search + u.hash;
    }
  } catch { /* noop */ }
  return fallback;
}

// Limitador de peticiones en memoria (por IP + acción)
const buckets = new Map();
function rateLimited(key, max, windowMs) {
  const t = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < t) {
    buckets.set(key, { count: 1, reset: t + windowMs });
    return false;
  }
  b.count += 1;
  return b.count > max;
}
setInterval(() => {
  const t = Date.now();
  for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k);
}, 60_000).unref();

function randomPassword(len = 12) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

module.exports = {
  TYPES, HAS_ITEMS, MEMBER_STATUS, fmtMoney, ITEM_STATE_LABEL, SUGGESTION_STATUS,
  str, int, isEmail, normalizeDni, isValidDni, validateSlug,
  escapeHtml, paragraphs, fmtDate, fmtDay, toLocalInput, fromLocalInput,
  parseConfig, itemState, ipHash, toCsv, sendCsv, safeNext, rateLimited, randomPassword,
};
