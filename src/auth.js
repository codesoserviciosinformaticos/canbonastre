'use strict';
const crypto = require('crypto');
const config = require('./config');
const { get, run, now, PERMS } = require('./db');

const SESSION_COOKIE = 'cb_sid';
const CSRF_COOKIE = 'cb_csrf';
const FLASH_COOKIE = 'cb_flash';
const SESSION_DAYS = 30;

// ---------- Contraseñas (scrypt, sin dependencias nativas) ----------
const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const h = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64, SCRYPT);
  const expected = Buffer.from(hashHex, 'hex');
  return h.length === expected.length && crypto.timingSafeEqual(h, expected);
}

// ---------- Cookies ----------
function parseCookies(req, _res, next) {
  const out = {};
  const header = req.headers.cookie;
  if (header) {
    for (const part of header.split(';')) {
      const i = part.indexOf('=');
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      if (!k || k in out) continue;
      try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore */ }
    }
  }
  req.cookies = out;
  next();
}

function cookieOpts(extra = {}) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookies,
    domain: config.cookieDomain,
    path: '/',
    ...extra,
  };
}

// ---------- Sesiones ----------
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// Hash ficticio: se verifica contra él cuando el email no existe, para que el tiempo de respuesta
// no revele qué emails están registrados.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function createSession(res, userId, req) {
  // Evita la fijación de sesión: la sesión anterior de este navegador se invalida
  if (req && req.cookies && req.cookies[SESSION_COOKIE]) run('DELETE FROM sessions WHERE id = ?', sha(req.cookies[SESSION_COOKIE]));
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  run('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    sha(token), userId, now(), expires.toISOString());
  run('UPDATE users SET last_login_at = ? WHERE id = ?', now(), userId);
  res.cookie(SESSION_COOKIE, token, cookieOpts({ maxAge: SESSION_DAYS * 86400_000 }));
}

function destroySession(req, res) {
  const token = req.cookies[SESSION_COOKIE];
  if (token) run('DELETE FROM sessions WHERE id = ?', sha(token));
  res.clearCookie(SESSION_COOKIE, cookieOpts());
}

function loadSession(req, _res, next) {
  req.user = null;
  const token = req.cookies[SESSION_COOKIE];
  if (token) {
    const row = get(`SELECT u.*, s.expires_at AS s_expires, r.name AS role_name, r.perms AS role_perms
                     FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN roles r ON r.id = u.role_id
                     WHERE s.id = ?`, sha(token));
    if (row && Date.parse(row.s_expires) > Date.now() && row.status !== 'bloqueado') {
      delete row.password_hash;
      row.perms = permsOf(row);
      req.user = row;
    } else if (row) {
      run('DELETE FROM sessions WHERE id = ?', sha(token));
    }
  }
  next();
}

// Limpieza periódica de sesiones caducadas
setInterval(() => {
  try { run('DELETE FROM sessions WHERE expires_at < ?', now()); } catch { /* noop */ }
}, 3600_000).unref();

// ---------- CSRF (double-submit cookie) ----------
function csrf(req, res, next) {
  let token = req.cookies[CSRF_COOKIE];
  if (!token || token.length < 20) {
    token = crypto.randomBytes(24).toString('base64url');
    res.cookie(CSRF_COOKIE, token, cookieOpts({ maxAge: 7 * 86400_000 }));
  }
  res.locals.csrf = token;
  if (req.method === 'POST') {
    // Formularios: campo _csrf. Subidas de archivos por JavaScript: cabecera X-CSRF-Token.
    const sent = (req.body && !Buffer.isBuffer(req.body) && req.body._csrf) || req.get('x-csrf-token');
    const ok = typeof sent === 'string' && sent.length === token.length &&
      crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(token));
    if (!ok || !req.cookies[CSRF_COOKIE]) {
      return res.status(403).render('error', {
        title: 'Formulario caducado',
        message: 'El formulario ha caducado o se ha enviado desde otra página. Vuelve atrás, recarga la página y reinténtalo.',
      });
    }
  }
  next();
}

// ---------- Mensajes flash (cookie de un solo uso, válida entre subdominios) ----------
function flash(req, res, next) {
  res.locals.flash = [];
  const raw = req.cookies[FLASH_COOKIE];
  if (raw) {
    try { res.locals.flash = JSON.parse(raw); } catch { /* noop */ }
    res.clearCookie(FLASH_COOKIE, cookieOpts());
  }
  const pending = [];
  res.flash = (type, msg, extra) => {
    pending.push({ type, msg, ...(extra || {}) });
    res.cookie(FLASH_COOKIE, JSON.stringify(pending), cookieOpts({ maxAge: 60_000 }));
  };
  next();
}

// ---------- Guardas ----------
function loginUrl(req) {
  const here = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
  return `/entrar?next=${encodeURIComponent(here)}`;
}

function requireLogin(req, res, next) {
  if (!req.user) return res.redirect(loginUrl(req));
  next();
}

// Permisos por apartado. Admin: todos. Gestor: los de su rol. Vecino: ninguno.
function permsOf(u) {
  if (!u) return [];
  if (u.role === 'admin') return Object.keys(PERMS);
  if (u.role !== 'gestor' || u.status !== 'activo') return [];
  try { return JSON.parse(u.role_perms || '[]').filter((p) => p in PERMS); } catch { return []; }
}
const can = (u, perm) => !!u && (u.perms || permsOf(u)).includes(perm);
const isStaff = (u) => !!u && (u.perms || permsOf(u)).length > 0;

// Middleware: exige un permiso concreto
function requirePerm(perm) {
  return (req, res, next) => {
    if (!req.user) return res.redirect(loginUrl(req));
    if (!can(req.user, perm)) return res.status(403).render('error', { title: 'Acceso restringido', message: 'Tu rol no tiene acceso a este apartado.' });
    next();
  };
}

// Cierra todas las sesiones de un usuario salvo (opcionalmente) la actual
function destroyOtherSessions(userId, req) {
  const cur = req && req.cookies[SESSION_COOKIE] ? sha(req.cookies[SESSION_COOKIE]) : '';
  run('DELETE FROM sessions WHERE user_id = ? AND id != ?', userId, cur);
}

function requireStaff(req, res, next) {
  if (!req.user) return res.redirect(loginUrl(req));
  if (!isStaff(req.user)) return res.status(403).render('error', { title: 'Acceso restringido', message: 'Esta zona es solo para la junta de la asociación.' });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.redirect(loginUrl(req));
  if (req.user.role !== 'admin') return res.status(403).render('error', { title: 'Acceso restringido', message: 'Solo los administradores pueden hacer esto.' });
  next();
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, permsOf, can, requirePerm, destroyOtherSessions, parseCookies, loadSession, createSession, destroySession,
  csrf, flash, requireLogin, requireStaff, requireAdmin, isStaff, loginUrl,
};
