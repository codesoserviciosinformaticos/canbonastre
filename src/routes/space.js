'use strict';
// Router de un espacio (subdominio). req.space y res.locals.base ya están puestos.
const express = require('express');
const { get, all, run, tx, now } = require('../db');
const { isStaff, loginUrl } = require('../auth');
const {
  TYPES, str, int, isEmail, normalizeDni, isValidDni, parseConfig, itemState, ipHash, rateLimited,
} = require('../util');

const router = express.Router();

// ---------- Control de acceso al espacio ----------
router.use((req, res, next) => {
  const space = req.space;
  res.locals.space = space;
  res.locals.typeInfo = TYPES[space.type];
  if (res.locals.base === undefined) res.locals.base = '';
  const staff = isStaff(req.user);
  res.locals.staffPreview = staff && space.status === 'borrador';

  if (space.status === 'borrador' && !staff) {
    return res.status(404).render('error', { title: 'Espacio no disponible', message: 'Este espacio todavía no está publicado.' });
  }
  if (space.access === 'vecinos' && !req.user) return res.redirect(loginUrl(req));
  if (space.access === 'vecinos' && req.user.status !== 'activo' && !staff) {
    return res.status(403).render('error', {
      title: 'Pendiente de validación',
      message: 'Este espacio es solo para vecinos validados. La junta revisará tu registro en breve.',
    });
  }
  next();
});

function loadItem(req, res) {
  const item = get('SELECT * FROM items WHERE id = ? AND space_id = ?', int(req.params.id), req.space.id);
  if (!item || (item.status === 'borrador' && !isStaff(req.user))) {
    res.status(404).render('error', { title: 'No encontrado', message: 'Este contenido no existe o ya no está disponible.' });
    return null;
  }
  item.cfg = parseConfig(item, req.space.type);
  item.state = itemState(item, req.space);
  return item;
}

const itemPath = (res, item) => `${res.locals.base}/i/${item.id}`;

// ---------- Portada del espacio ----------
router.get('/', (req, res) => {
  const staff = isStaff(req.user);
  const items = all(`SELECT i.*,
      (SELECT COUNT(*) FROM signatures WHERE item_id = i.id) AS n_signatures,
      (SELECT COUNT(*) FROM ballots WHERE item_id = i.id) AS n_ballots
    FROM items i WHERE i.space_id = ? ${staff ? '' : "AND i.status != 'borrador'"}
    ORDER BY i.sort, i.created_at DESC`, req.space.id)
    .map((i) => ({ ...i, cfg: parseConfig(i, req.space.type), state: itemState(i, req.space) }));
  const order = { abierto: 0, proximo: 1, borrador: 2, cerrado: 3 };
  items.sort((a, b) => order[a.state] - order[b.state]);

  // Un buzón de sugerencias con un único elemento va directo al formulario
  if (req.space.type === 'sugerencias' && items.length === 1) return res.redirect(itemPath(res, items[0]));
  res.render('space/index', { title: req.space.title, items });
});

// ---------- Ficha de un elemento ----------
router.get('/i/:id', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  const type = req.space.type;
  const user = req.user;

  if (type === 'peticion') {
    const count = get('SELECT COUNT(*) AS n FROM signatures WHERE item_id = ?', item.id).n;
    const signers = item.cfg.show_signers
      ? all('SELECT name, created_at FROM signatures WHERE item_id = ? AND public_name = 1 ORDER BY created_at DESC LIMIT 50', item.id)
      : [];
    const mine = user ? get('SELECT created_at FROM signatures WHERE item_id = ? AND (user_id = ? OR email = ?)', item.id, user.id, user.email) : null;
    return res.render('space/peticion', { title: item.title, item, count, signers, mine, v: {} });
  }

  if (type === 'votacion') {
    const options = all('SELECT * FROM options WHERE item_id = ? ORDER BY sort, id', item.id);
    const total = get('SELECT COUNT(*) AS n FROM ballots WHERE item_id = ?', item.id).n;
    const voted = user ? get('SELECT created_at FROM ballots WHERE item_id = ? AND user_id = ?', item.id, user.id) : null;
    const showResults = isStaff(user) || item.cfg.results === 'siempre' ||
      (item.cfg.results === 'al_cerrar' && item.state === 'cerrado');
    return res.render('space/votacion', { title: item.title, item, options, total, voted, showResults });
  }

  // sugerencias
  const mine = user ? all('SELECT * FROM suggestions WHERE item_id = ? AND user_id = ? ORDER BY created_at DESC', item.id, user.id) : [];
  return res.render('space/sugerencias', { title: item.title, item, mine, v: {} });
});

// ---------- Firmar una petición ----------
router.post('/i/:id/firmar', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'peticion') return res.redirect(itemPath(res, item));
  const cfg = item.cfg;
  const user = req.user;
  const back = itemPath(res, item);

  if (item.state !== 'abierto') { res.flash('error', 'Esta recogida de firmas no está abierta.'); return res.redirect(back); }
  if (cfg.require_login && !user) return res.redirect(`/entrar?next=${encodeURIComponent(back)}`);
  if (cfg.require_login && user.status !== 'activo') { res.flash('error', 'Tu cuenta aún no está validada por la junta.'); return res.redirect(back); }

  const v = {
    name: user ? user.name : str(req.body.name, 120),
    email: user ? user.email : str(req.body.email, 200).toLowerCase(),
    dni: normalizeDni(req.body.dni || (user && user.dni) || ''),
    address: str(req.body.address || (user && user.address) || '', 200),
    comment: str(req.body.comment, 1000),
    public_name: req.body.public_name ? 1 : 0,
  };
  const errors = [];
  if (rateLimited('sign:' + req.ip, 20, 10 * 60_000)) errors.push('Demasiadas firmas desde esta conexión. Inténtalo más tarde.');
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (!isEmail(v.email)) errors.push('El email no es válido.');
  if (cfg.require_dni && !isValidDni(v.dni)) errors.push('Indica un DNI/NIE válido.');
  if (!cfg.require_dni && v.dni && !isValidDni(v.dni)) errors.push('El DNI/NIE no es válido.');
  if (cfg.require_address && v.address.length < 4) errors.push('Indica tu dirección.');
  if (!req.body.consent) errors.push('Debes aceptar la política de privacidad.');
  if (!errors.length && get('SELECT id FROM signatures WHERE item_id = ? AND email = ?', item.id, v.email)) {
    errors.push('Ya hay una firma registrada con este email. ¡Gracias!');
  }
  if (errors.length) {
    const count = get('SELECT COUNT(*) AS n FROM signatures WHERE item_id = ?', item.id).n;
    const signers = cfg.show_signers ? all('SELECT name, created_at FROM signatures WHERE item_id = ? AND public_name = 1 ORDER BY created_at DESC LIMIT 50', item.id) : [];
    return res.status(400).render('space/peticion', { title: item.title, item, count, signers, mine: null, v, errors });
  }

  run(`INSERT INTO signatures (item_id, user_id, name, email, dni, address, comment, public_name, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  item.id, user ? user.id : null, v.name, v.email, v.dni || null, v.address || null, v.comment || null, v.public_name, ipHash(req), now());
  res.flash('ok', '¡Gracias! Tu firma se ha registrado.');
  res.redirect(back);
});

// ---------- Votar ----------
router.post('/i/:id/votar', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'votacion') return res.redirect(itemPath(res, item));
  const user = req.user;
  const back = itemPath(res, item);

  if (!user) return res.redirect(`/entrar?next=${encodeURIComponent(back)}`);
  if (user.status !== 'activo') { res.flash('error', 'Tu cuenta aún no está validada por la junta, todavía no puedes votar.'); return res.redirect(back); }
  if (item.state !== 'abierto') { res.flash('error', 'Esta votación no está abierta.'); return res.redirect(back); }

  const valid = new Set(all('SELECT id FROM options WHERE item_id = ?', item.id).map((o) => o.id));
  const raw = [].concat(req.body.option || []);
  const chosen = [...new Set(raw.map((x) => int(x, -1)))].filter((x) => valid.has(x));
  const max = Math.max(1, int(item.cfg.max_choices, 1));
  if (!chosen.length) { res.flash('error', 'Elige una opción.'); return res.redirect(back); }
  if (chosen.length > max || chosen.length !== raw.length) { res.flash('error', `Puedes elegir como máximo ${max} opción(es).`); return res.redirect(back); }

  try {
    tx(() => {
      // Primero se registra QUE el vecino ha votado (falla si ya votó)...
      run('INSERT INTO ballots (item_id, user_id, user_name, user_email, created_at) VALUES (?, ?, ?, ?, ?)',
        item.id, user.id, user.name, user.email, now());
      // ...y después se suman los votos a los contadores, sin vínculo con el vecino (voto secreto).
      for (const id of chosen) run('UPDATE options SET votes = votes + 1 WHERE id = ? AND item_id = ?', id, item.id);
    });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) { res.flash('error', 'Ya habías votado en esta consulta.'); return res.redirect(back); }
    throw e;
  }
  res.flash('ok', 'Tu voto se ha registrado. ¡Gracias por participar!');
  res.redirect(back);
});

// ---------- Enviar sugerencia ----------
router.post('/i/:id/enviar', (req, res) => {
  const item = loadItem(req, res);
  if (!item) return;
  if (req.space.type !== 'sugerencias') return res.redirect(itemPath(res, item));
  const user = req.user;
  const back = itemPath(res, item);

  if (item.state !== 'abierto') { res.flash('error', 'Este buzón está cerrado.'); return res.redirect(back); }
  if (!item.cfg.allow_anonymous && !user) return res.redirect(`/entrar?next=${encodeURIComponent(back)}`);

  const v = {
    subject: str(req.body.subject, 150),
    message: str(req.body.message, 5000),
    name: user ? user.name : str(req.body.name, 120),
    email: user ? user.email : str(req.body.email, 200).toLowerCase(),
  };
  const errors = [];
  if (rateLimited('suggest:' + req.ip, 10, 60 * 60_000)) errors.push('Has enviado muchas sugerencias seguidas. Inténtalo más tarde.');
  if (v.message.length < 10) errors.push('Cuéntanos un poco más (mínimo 10 caracteres).');
  if (v.email && !isEmail(v.email)) errors.push('El email no es válido.');
  if (!req.body.consent) errors.push('Debes aceptar la política de privacidad.');
  if (errors.length) {
    const mine = user ? all('SELECT * FROM suggestions WHERE item_id = ? AND user_id = ? ORDER BY created_at DESC', item.id, user.id) : [];
    return res.status(400).render('space/sugerencias', { title: item.title, item, mine, v, errors });
  }
  run(`INSERT INTO suggestions (item_id, user_id, name, email, subject, message, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  item.id, user ? user.id : null, v.name || null, v.email || null, v.subject || null, v.message, ipHash(req), now());
  res.flash('ok', user
    ? 'Sugerencia enviada. Verás la respuesta de la junta aquí y en «Mi cuenta».'
    : 'Sugerencia enviada. ¡Gracias!');
  res.redirect(back);
});

module.exports = router;
