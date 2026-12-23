'use strict';
// Rutas de acceso. Están disponibles en TODOS los hosts (portal y subdominios),
// así un vecino puede entrar desde votos.canbonastre.org sin salir de allí.
const express = require('express');
const { get, run, now, getSetting, audit } = require('../db');
const { hashPassword, verifyPassword, DUMMY_HASH, createSession, destroySession, permsOf } = require('../auth');
const { str, int, isEmail, normalizeDni, isValidDni, safeNext, rateLimited } = require('../util');

const router = express.Router();

// ---------- Datos de vecino (compartido por /registro, vecinos.* y socios.*) ----------
function normalizeCadastral(v) {
  return str(v, 30).toUpperCase().replace(/[\s.-]/g, '');
}
// Referencia catastral: 20 caracteres (14 de la parcela + 4 del inmueble + 2 de control)
const isValidCadastral = (v) => /^[0-9A-Z]{20}$/.test(v);

/**
 * Móvil: español (6XX o 7XX, 9 cifras, con o sin +34) o extranjero con prefijo internacional (+XX…).
 * Devuelve el número normalizado («612345678» o «+44…») o '' si no es un móvil válido.
 */
function normalizeMobile(raw) {
  let s = String(raw || '').replace(/[\s().-]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^\+34[67]\d{8}$/.test(s)) return s.slice(3);
  if (/^[67]\d{8}$/.test(s)) return s;
  if (/^\+(?!34)[1-9]\d{7,14}$/.test(s)) return s;
  return '';
}

// Calle + número + piso/puerta → una sola dirección («Carrer de la Pau, 12, 1º 2ª»). Acepta también el campo antiguo «address».
function joinAddress(body) {
  if (body.address_street === undefined) return str(body.address, 200);
  const street = str(body.address_street, 160).replace(/,\s*$/, '');
  const num = str(body.address_number, 10);
  const door = str(body.address_door, 30);
  return [street, num, door].filter(Boolean).join(', ').slice(0, 200);
}

function readNeighborForm(body) {
  return {
    name: str(body.name, 120),
    email: str(body.email, 200).toLowerCase(),
    phone: normalizeMobile(body.phone),
    address: joinAddress(body),
    address_street: body.address_street !== undefined ? str(body.address_street, 160) : undefined,
    address_number: str(body.address_number, 10), address_door: str(body.address_door, 30),
    dni: normalizeDni(body.dni),
    cadastral_ref: normalizeCadastral(body.cadastral_ref),
    household_size: int(body.household_size, 0),
    nationality: require('../petitions').NATIONALITIES.includes(body.nationality) ? body.nationality : '',
    town: str(body.town, 60), postcode: str(body.postcode, 5),
  };
}

// opts.account: valida email y contraseña (alta de cuenta nueva). opts.excludeUserId: para no chocar consigo mismo.
function validateNeighbor(v, body, opts = {}) {
  const errors = [];
  if (opts.account) {
    if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
    if (!isEmail(v.email)) errors.push('El email no es válido.');
    const pw = str(body.password, 200);
    if (pw.length < 10) errors.push('La contraseña debe tener al menos 10 caracteres.');
    else if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) errors.push('La contraseña debe combinar letras y números.');
    if (pw !== str(body.password2, 200)) errors.push('Las contraseñas no coinciden.');
    if (!body.age) errors.push(`Debes confirmar que tienes al menos ${opts.minAge || 14} años.`);
  }
  if (v.address.length < 5) errors.push('Indica tu dirección en Can Bonastre (calle y número).');
  else if (v.address_street !== undefined && !/^(\d+\s?[a-z]?|s\/n)$/i.test(v.address_number)) errors.push('Indica el número de la calle (o «s/n» si no tiene).');
  if (!isValidDni(v.dni)) errors.push('Indica un DNI o NIE válido.');
  else if (get('SELECT id FROM users WHERE dni = ? AND id != ?', v.dni, opts.excludeUserId || 0)) {
    errors.push('Ya hay una cuenta registrada con ese DNI/NIE. Si es tuya, entra con ella o pide ayuda a la junta.');
  }
  if (v.cadastral_ref && !isValidCadastral(v.cadastral_ref)) errors.push('La referencia catastral debe tener 20 caracteres (letras y números). Si no la sabes, déjala en blanco.');
  if (v.household_size < 1 || v.household_size > 30) errors.push('Indica cuántas personas viven en la vivienda (de 1 a 30).');
  if (!v.nationality) errors.push('Indica tu nacionalidad.');
  // Solo vecinos de Can Bonastre: población y código postal de los Ajustes (si el formulario los trae)
  if (v.town.toLowerCase() !== String(getSetting('local_town') || 'Piera').toLowerCase()) errors.push(`El registro es solo para vecinos de Can Bonastre (${getSetting('local_town') || 'Piera'}).`);
  if (v.postcode !== String(getSetting('local_postcode') || '08784')) errors.push(`El código postal de Can Bonastre es ${getSetting('local_postcode') || '08784'}.`);
  // Captcha en las altas nuevas
  if (opts.account) { const c = require('../captcha').verify(body); if (c) errors.push(require('../captcha').MESSAGES[c]); }
  if (!v.phone) errors.push('Indica un teléfono móvil válido (por ejemplo 612 345 678; si es extranjero, con su prefijo +XX).');
  if (!body.consent) errors.push('Debes aceptar la política de privacidad.');
  if (opts.account && !errors.length && get('SELECT id FROM users WHERE email = ?', v.email)) {
    errors.push('Ya existe una cuenta con ese email. Entra con ella o pide a la junta que te restablezca la contraseña.');
  }
  return errors;
}

function createNeighbor(v, password) {
  const status = getSetting('auto_approve') === '1' ? 'activo' : 'pendiente';
  const r = run(`INSERT INTO users (email, name, password_hash, phone, address, dni, cadastral_ref, household_size, role, status,
                   age_confirmed_at, privacy_accepted_at, created_at, nationality)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'vecino', ?, ?, ?, ?, ?)`,
  v.email, v.name, hashPassword(password), v.phone || null, v.address, v.dni, v.cadastral_ref || null, v.household_size,
  status, now(), now(), now(), v.nationality || null);
  const id = Number(r.lastInsertRowid);
  audit({ id, name: v.name }, 'registro', v.email);
  require('../geo').enqueue(id);
  return { id, status };
}

// Actualiza los datos de vecino de una cuenta existente
function updateNeighbor(userId, v) {
  const before = get('SELECT address, cadastral_ref FROM users WHERE id = ?', userId);
  run(`UPDATE users SET address = ?, dni = ?, cadastral_ref = ?, household_size = ?, phone = COALESCE(NULLIF(?, ''), phone),
         privacy_accepted_at = ?, nationality = COALESCE(NULLIF(?, ''), nationality) WHERE id = ?`,
  v.address, v.dni, v.cadastral_ref || null, v.household_size, v.phone, now(), v.nationality || '', userId);
  if (!before || before.address !== v.address || (before.cadastral_ref || '') !== (v.cadastral_ref || '')) require('../geo').onAddressChange(userId);
}

// ---------- Entrar ----------
router.get('/entrar', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next, '/', req));
  res.render('auth/login', { title: 'Entrar', next: str(req.query.next, 1000), email: '' });
});

router.post('/entrar', (req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const next = str(req.body.next, 1000);
  const fail = (msg) => res.status(400).render('auth/login', { title: 'Entrar', next, email, error: msg });

  // Límite por conexión y por cuenta (frena ataques de fuerza bruta distribuidos)
  if (rateLimited('login:' + req.ip, 10, 10 * 60_000) || rateLimited('login-user:' + email, 8, 15 * 60_000)) {
    return fail('Demasiados intentos. Espera unos minutos.');
  }
  const user = get('SELECT u.*, r.perms AS role_perms FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.email = ?', email);
  const ok = verifyPassword(str(req.body.password, 200), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return fail('Email o contraseña incorrectos.');
  if (user.status === 'bloqueado') return fail('Tu cuenta está bloqueada. Contacta con la junta.');

  createSession(res, user.id, req);
  audit(user, 'login', null);
  res.flash('ok', `Hola, ${user.name.split(' ')[0]}.`);
  // La junta entra directamente a su panel
  const staffHome = permsOf(user).length && req.hostKind === 'portal' ? '/admin' : '/';
  res.redirect(safeNext(next, staffHome, req));
});

router.post('/salir', (req, res) => {
  destroySession(req, res);
  res.redirect(safeNext(req.body.next, '/', req));
});

// ---------- Recuperar la contraseña (enlace por correo) ----------
const mailReady = () => require('../mailer').configured();
router.get('/recuperar', (req, res) => {
  if (req.user) return res.redirect('/cuenta');
  res.render('auth/recuperar', { title: 'Recuperar la contraseña', email: str(req.query.email, 200), sent: false, mailOk: mailReady() });
});
router.post('/recuperar', async (req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const view = (extra) => res.render('auth/recuperar', { title: 'Recuperar la contraseña', email, sent: false, mailOk: mailReady(), ...extra });
  if (!mailReady()) return view({});
  if (!isEmail(email)) return view({ error: 'Escribe el email con el que entras al portal.' });
  if (rateLimited('reset:' + req.ip, 5, 15 * 60_000) || rateLimited('reset-user:' + email, 3, 60 * 60_000)) {
    return view({ error: 'Has pedido varios enlaces seguidos. Espera un rato y mira también en la carpeta de correo no deseado.' });
  }
  const R = require('../recuperar');
  const user = get('SELECT id, name, email, status FROM users WHERE email = ?', email);
  // Misma respuesta exista o no la cuenta (no se revela quién está registrado)
  if (user && user.status !== 'bloqueado') {
    try { await R.enviar(user, R.crear(user.id)); audit(user, 'recuperar_password_pedido', null); } catch (e) {
      console.error('[recuperar] No se ha podido enviar el correo:', e.message);
      return view({ error: 'Ahora mismo no se ha podido enviar el correo. Inténtalo más tarde o pide a la junta que te restablezca la contraseña.' });
    }
  }
  res.render('auth/recuperar', { title: 'Recuperar la contraseña', email, sent: true, mailOk: true });
});
router.get('/recuperar/:token', (req, res) => {
  const u = require('../recuperar').comprobar(req.params.token);
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.render('auth/recuperar-nueva', { title: 'Contraseña nueva', ok: !!u, token: u ? req.params.token : '', name: u ? u.name.split(' ')[0] : '' });
});
router.post('/recuperar/:token', (req, res) => {
  const R = require('../recuperar');
  const u = R.comprobar(req.params.token);
  res.setHeader('Referrer-Policy', 'no-referrer');
  const again = (msg) => res.status(400).render('auth/recuperar-nueva', { title: 'Contraseña nueva', ok: true, token: req.params.token, name: u.name.split(' ')[0], error: msg });
  if (!u) return res.status(400).render('auth/recuperar-nueva', { title: 'Contraseña nueva', ok: false, token: '', name: '' });
  if (rateLimited('reset-set:' + req.ip, 10, 15 * 60_000)) return again('Demasiados intentos. Espera unos minutos.');
  const pw = str(req.body.password, 200);
  if (pw.length < 8) return again('La contraseña debe tener al menos 8 caracteres.');
  if (pw !== str(req.body.password2, 200)) return again('Las dos contraseñas no coinciden.');
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(pw), u.id);
  R.gastar(u.reset_id, u.id);
  run('DELETE FROM sessions WHERE user_id = ?', u.id); // cierra la sesión en todos los dispositivos
  audit(u, 'recuperar_password_hecho', null);
  createSession(res, u.id, req);
  res.flash('ok', 'Contraseña cambiada. Ya has entrado con la nueva.');
  res.redirect(permsOf(get('SELECT u.*, r.perms AS role_perms FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?', u.id)).length && req.hostKind === 'portal' ? '/admin' : '/');
});

// ---------- Registro (portal) ----------
router.get('/registro', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('auth/register', { title: 'Registro de vecinos', next: str(req.query.next, 1000), v: {}, action: '/registro' });
});

router.post('/registro', (req, res) => {
  const v = readNeighborForm(req.body);
  const next = str(req.body.next, 1000);
  const errors = rateLimited('register:' + req.ip, 5, 60 * 60_000)
    ? ['Demasiados registros desde esta conexión. Inténtalo más tarde.']
    : validateNeighbor(v, req.body, { account: true });
  if (errors.length) return res.status(400).render('auth/register', { title: 'Registro de vecinos', next, v, errors, action: '/registro' });

  const { id, status } = createNeighbor(v, str(req.body.password, 200));
  createSession(res, id, req);
  res.flash('ok', status === 'activo'
    ? 'Cuenta creada. ¡Bienvenido/a!'
    : 'Cuenta creada. La junta validará que eres vecino/a de Can Bonastre.');
  res.redirect(safeNext(next, '/', req));
});

module.exports = router;
module.exports.readNeighborForm = readNeighborForm;
module.exports.validateNeighbor = validateNeighbor;
module.exports.createNeighbor = createNeighbor;
module.exports.updateNeighbor = updateNeighbor;
module.exports.normalizeMobile = normalizeMobile;

/** Comprueba (por el mapa oficial) que la dirección está en Can Bonastre. Devuelve un error o null. */
async function checkArea(v) {
  if (!v.address || v.address.length < 5) return null;
  const r = await require('../geo').inCanBonastre(v.address);
  if (r.ok === false) return `La dirección «${v.address}» no parece de la urbanización Can Bonastre${r.label ? ` (la hemos encontrado en ${r.label})` : ''}. Revisa la calle y el número.`;
  return null; // dentro, o no se ha podido comprobar (no se bloquea el alta)
}
module.exports.checkArea = checkArea;

/** Correos de un alta: confirmación al vecino y aviso a la junta (si el correo está configurado) */
function mailNewNeighbor(user, { member = false } = {}) {
  const mailer = require('../mailer');
  if (!mailer.configured()) return;
  const site = name => require('../db').getSetting(name) || '';
  const base = mailer.publicBase();
  const first = String(user.name || '').split(' ')[0];
  const votes = site('vote_electorate_default') === 'vecinos';
  const toUser = `<p>Hola, ${escapeHtml(first)}:</p><p>Te has registrado correctamente en el portal vecinal de Can Bonastre${member ? ' y has solicitado el alta como socio/a' : ''}. ¡Bienvenido/a!</p>
    <p>Con tu cuenta puedes ${votes ? 'votar en las consultas, ' : ''}firmar las peticiones del barrio y enviar sugerencias a la junta.${votes ? '' : ' Para votar en las consultas de la asociación hay que ser socio/a.'}</p>
    <p><a href="${base}/cuenta">Entrar en mi cuenta</a></p><p>Si no has sido tú, escríbenos respondiendo a este correo.</p>`;
  mailer.send({ to: user.email, toName: user.name, subject: 'Registro completado en el portal de Can Bonastre', html: mailer.layout(toUser, { siteUrl: base }) })
    .catch((e) => console.error('Correo de bienvenida', e.message));
  const admin = site('notify_email') || site('contact_email');
  if (admin) {
    const html = `<p>Nueva alta en el portal vecinal${member ? ' (solicitud de socio/a)' : ''}:</p><ul><li><strong>${escapeHtml(user.name)}</strong></li><li>${escapeHtml(user.email)} · ${escapeHtml(user.phone || '')}</li><li>${escapeHtml(user.address || '')}</li></ul><p><a href="${base}/admin/vecinos/${user.id}">Ver la ficha en el panel</a></p>`;
    mailer.send({ to: admin, subject: `Nueva alta: ${user.name}`, html: mailer.layout(html, { siteUrl: base }) }).catch((e) => console.error('Aviso de alta', e.message));
  }
}
const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
module.exports.mailNewNeighbor = mailNewNeighbor;
