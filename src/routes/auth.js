'use strict';
// Rutas de acceso. Están disponibles en TODOS los hosts (portal y subdominios),
// así un vecino puede entrar desde votos.canbonastre.org sin salir de allí.
const express = require('express');
const { get, run, now, getSetting, audit } = require('../db');
const { hashPassword, verifyPassword, createSession, destroySession } = require('../auth');
const { str, isEmail, normalizeDni, isValidDni, safeNext, rateLimited } = require('../util');

const router = express.Router();

router.get('/entrar', (req, res) => {
  if (req.user) return res.redirect(safeNext(req.query.next, '/'));
  res.render('auth/login', { title: 'Entrar', next: str(req.query.next, 1000), email: '' });
});

router.post('/entrar', (req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  const next = str(req.body.next, 1000);
  const fail = (msg) => res.status(400).render('auth/login', { title: 'Entrar', next, email, error: msg });

  if (rateLimited('login:' + req.ip, 10, 10 * 60_000)) return fail('Demasiados intentos. Espera unos minutos.');
  const user = get('SELECT * FROM users WHERE email = ?', email);
  if (!user || !verifyPassword(str(req.body.password, 200), user.password_hash)) return fail('Email o contraseña incorrectos.');
  if (user.status === 'bloqueado') return fail('Tu cuenta está bloqueada. Contacta con la junta.');

  createSession(res, user.id);
  res.flash('ok', `Hola, ${user.name.split(' ')[0]}.`);
  res.redirect(safeNext(next, '/'));
});

router.post('/salir', (req, res) => {
  destroySession(req, res);
  res.redirect(safeNext(req.body.next, '/'));
});

router.get('/registro', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('auth/register', { title: 'Registro de vecinos', next: str(req.query.next, 1000), v: {} });
});

router.post('/registro', (req, res) => {
  const v = {
    name: str(req.body.name, 120),
    email: str(req.body.email, 200).toLowerCase(),
    phone: str(req.body.phone, 30),
    address: str(req.body.address, 200),
    dni: normalizeDni(req.body.dni),
  };
  const password = str(req.body.password, 200);
  const next = str(req.body.next, 1000);
  const errors = [];

  if (rateLimited('register:' + req.ip, 5, 60 * 60_000)) errors.push('Demasiados registros desde esta conexión. Inténtalo más tarde.');
  if (v.name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (!isEmail(v.email)) errors.push('El email no es válido.');
  if (password.length < 8) errors.push('La contraseña debe tener al menos 8 caracteres.');
  if (password !== str(req.body.password2, 200)) errors.push('Las contraseñas no coinciden.');
  if (v.address.length < 4) errors.push('Indica tu dirección en Can Bonastre (calle y número).');
  if (v.dni && !isValidDni(v.dni)) errors.push('El DNI/NIE no es válido.');
  if (!req.body.consent) errors.push('Debes aceptar la política de privacidad.');
  if (!errors.length && get('SELECT id FROM users WHERE email = ?', v.email)) errors.push('Ya existe una cuenta con ese email. ¿Has olvidado la contraseña? Pide a la junta que te la restablezca.');

  if (errors.length) return res.status(400).render('auth/register', { title: 'Registro de vecinos', next, v, errors });

  const status = getSetting('auto_approve') === '1' ? 'activo' : 'pendiente';
  const r = run(`INSERT INTO users (email, name, password_hash, phone, address, dni, role, status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'vecino', ?, ?)`,
  v.email, v.name, hashPassword(password), v.phone || null, v.address, v.dni || null, status, now());
  audit({ id: Number(r.lastInsertRowid), name: v.name }, 'registro', v.email);
  createSession(res, Number(r.lastInsertRowid));
  res.flash('ok', status === 'activo'
    ? 'Cuenta creada. ¡Bienvenido/a!'
    : 'Cuenta creada. La junta validará que eres vecino/a de Can Bonastre; hasta entonces no podrás votar.');
  res.redirect(safeNext(next, '/'));
});

module.exports = router;
