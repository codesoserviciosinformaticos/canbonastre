'use strict';
const express = require('express');
const { get, all, run, audit } = require('../db');
const { requireLogin, hashPassword, verifyPassword, destroySession, isStaff } = require('../auth');
const { str, int, isValidDni, normalizeDni, itemState } = require('../util');
const spaceRouter = require('./space');
const adminRouter = require('./admin');

const router = express.Router();

// ---------- Inicio del portal ----------
router.get('/', (req, res) => {
  const spaces = all(`SELECT s.*,
      (SELECT COUNT(*) FROM items i WHERE i.space_id = s.id AND i.status = 'abierto') AS open_items
    FROM spaces s WHERE s.status = 'activo' ORDER BY s.title`);
  // Destacados: elementos abiertos ahora mismo en cualquier espacio
  const items = all(`SELECT i.*, s.slug, s.type, s.title AS space_title, s.color, s.status AS space_status
    FROM items i JOIN spaces s ON s.id = i.space_id
    WHERE s.status = 'activo' AND i.status = 'abierto'
    ORDER BY COALESCE(i.closes_at, '9999') ASC LIMIT 12`)
    .filter((i) => itemState(i, { status: i.space_status }) === 'abierto');
  res.render('portal/home', { title: null, spaces, items });
});

// ---------- Mi cuenta ----------
router.get('/cuenta', requireLogin, (req, res) => {
  const uid = req.user.id;
  const signatures = all(`SELECT sg.created_at, i.id AS item_id, i.title, s.slug FROM signatures sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC`, uid);
  const ballots = all(`SELECT b.created_at, i.id AS item_id, i.title, s.slug FROM ballots b
    JOIN items i ON i.id = b.item_id JOIN spaces s ON s.id = i.space_id WHERE b.user_id = ? ORDER BY b.created_at DESC`, uid);
  const suggestions = all(`SELECT sg.*, i.id AS item_id, s.slug, s.title AS space_title FROM suggestions sg
    JOIN items i ON i.id = sg.item_id JOIN spaces s ON s.id = i.space_id WHERE sg.user_id = ? ORDER BY sg.created_at DESC`, uid);
  res.render('portal/account', { title: 'Mi cuenta', signatures, ballots, suggestions });
});

router.post('/cuenta', requireLogin, (req, res) => {
  const name = str(req.body.name, 120);
  const phone = str(req.body.phone, 30);
  const address = str(req.body.address, 200);
  const dni = normalizeDni(req.body.dni);
  if (name.length < 3) { res.flash('error', 'El nombre es obligatorio.'); return res.redirect('/cuenta'); }
  if (dni && !isValidDni(dni)) { res.flash('error', 'El DNI/NIE no es válido.'); return res.redirect('/cuenta'); }
  run('UPDATE users SET name = ?, phone = ?, address = ?, dni = ? WHERE id = ?', name, phone || null, address || null, dni || null, req.user.id);
  res.flash('ok', 'Datos actualizados.');
  res.redirect('/cuenta');
});

router.post('/cuenta/password', requireLogin, (req, res) => {
  const u = get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  const pw = str(req.body.password, 200);
  if (!verifyPassword(str(req.body.current, 200), u.password_hash)) res.flash('error', 'La contraseña actual no es correcta.');
  else if (pw.length < 8) res.flash('error', 'La nueva contraseña debe tener al menos 8 caracteres.');
  else if (pw !== str(req.body.password2, 200)) res.flash('error', 'Las contraseñas no coinciden.');
  else {
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(pw), req.user.id);
    res.flash('ok', 'Contraseña cambiada.');
  }
  res.redirect('/cuenta');
});

router.post('/cuenta/eliminar', requireLogin, (req, res) => {
  if (req.user.role === 'admin' && get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n <= 1) {
    res.flash('error', 'Eres el único administrador: nombra a otro antes de borrar tu cuenta.');
    return res.redirect('/cuenta');
  }
  const u = get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(str(req.body.password, 200), u.password_hash)) {
    res.flash('error', 'Contraseña incorrecta: no se ha borrado la cuenta.');
    return res.redirect('/cuenta');
  }
  audit(req.user, 'baja_vecino', req.user.email);
  destroySession(req, res);
  run('DELETE FROM users WHERE id = ?', req.user.id);
  res.flash('ok', 'Tu cuenta se ha eliminado. Tus firmas y sugerencias se conservan sin vínculo a la cuenta.');
  res.redirect('/');
});

// ---------- Modo ruta: portal/s/<slug> (sin DNS comodín, o en pruebas) ----------
router.use('/s/:slug', (req, res, next) => {
  const space = get('SELECT * FROM spaces WHERE slug = ?', str(req.params.slug, 60).toLowerCase());
  if (!space) return res.status(404).render('error', { title: 'Espacio no encontrado', message: 'No existe ningún espacio con esa dirección.' });
  req.space = space;
  res.locals.base = `/s/${space.slug}`;
  next();
}, spaceRouter);

// ---------- Panel de administración ----------
router.use('/admin', adminRouter);

// Atajo: si un miembro de la junta entra en /panel
router.get('/panel', (req, res) => res.redirect(isStaff(req.user) ? '/admin' : '/'));

module.exports = router;
