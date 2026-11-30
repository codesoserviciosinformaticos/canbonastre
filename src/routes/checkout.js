'use strict';
// Pasarela SIMULADA (solo pruebas). Disponible en todos los hosts para conservar la sesión en local.
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const members = require('../members');
const { get, run, audit } = require('../db');
const { requireLogin } = require('../auth');
const { str, fmtDay } = require('../util');

const router = express.Router();

// ---------- Pasarela SIMULADA (solo pruebas) ----------
// Imita la página de pago de una pasarela real. No pide datos de tarjeta.
function simulatedCheckout(req, res) {
  if (!config.allowTestPayments) { res.status(404).render('error', { title: 'No disponible', message: 'La pasarela de pruebas está desactivada.' }); return null; }
  const m = members.memberByCheckoutToken(str(req.params.token, 100));
  if (!m || !req.user || m.user_id !== req.user.id) {
    res.status(404).render('error', { title: 'Pago caducado', message: 'Este enlace de pago no es válido o ha caducado. Vuelve a la página de socios.' });
    return null;
  }
  return m;
}
// Vuelta a la página de socios en el mismo host (en local cada subdominio tiene su propia sesión)
function sociosBack(req) {
  if (req.hostKind === 'space' && req.space.type === 'socios') return '/';
  const s = get("SELECT slug FROM spaces WHERE type = 'socios' ORDER BY status = 'activo' DESC, id LIMIT 1");
  return s ? `/s/${s.slug}` : '/cuenta';
}

router.get('/pagos/simulada/:token', requireLogin, (req, res) => {
  const m = simulatedCheckout(req, res);
  if (!m) return;
  res.render('portal/pago-simulado', { title: 'Pasarela de pago (simulada)', m, token: req.params.token });
});

router.post('/pagos/simulada/:token', requireLogin, (req, res) => {
  const m = simulatedCheckout(req, res);
  if (!m) return;
  if (req.body.accion !== 'pagar') {
    run('UPDATE members SET checkout_token = NULL WHERE id = ?', m.id);
    return res.redirect(303, sociosBack(req) + '?pago=cancelado');
  }
  const r = members.applyPayment(m.id, {
    amountCents: m.fee_cents, provider: 'simulada', ref: 'sim_' + crypto.randomBytes(8).toString('hex'),
    card: { brand: 'visa', last4: '4242', exp: '12/30' }, customerId: 'sim_cus_' + m.id, subscriptionId: 'sim_sub_' + m.id,
  });
  audit(req.user, 'socio_pago', `simulada, socio ${r ? r.number : ''}`);
  res.flash('ok', `¡Pago completado! Ya eres socio/a nº ${r.number} hasta el ${fmtDay(r.end)}.`);
  res.redirect(303, sociosBack(req));
});

// ---------- Redsys: formulario firmado que se envía automáticamente al TPV del banco ----------
router.get('/pagos/redsys/:token', (req, res) => {
  const token = str(req.params.token, 100);
  const m = req.user ? members.memberByCheckoutToken(token) : null;
  const donor = !m ? require('../donations').byCheckoutToken(token) : null;
  if ((!m || m.user_id !== req.user.id) && !donor) {
    return res.status(404).render('error', { title: 'Pago caducado', message: 'Este enlace de pago no es válido o ha caducado. Vuelve a empezar.' });
  }
  const o = m ? get("SELECT * FROM gateway_orders WHERE member_id = ? AND status = 'pendiente' AND response LIKE ? ORDER BY id DESC LIMIT 1", m.id, '%' + token + '%')
    : get("SELECT * FROM donation_orders WHERE donor_id = ? AND status = 'pendiente' AND response LIKE ? ORDER BY id DESC LIMIT 1", donor.id, '%' + token + '%');
  let f = null;
  try { f = o ? JSON.parse(o.response).form : null; } catch { f = null; }
  if (!f || !/^https:\/\/sis(-t)?\.redsys\.es(:25443)?\/sis\/realizarPago$/.test(f.action) && !process.env.REDSYS_API_BASE) {
    return res.status(404).render('error', { title: 'Pago caducado', message: 'No se ha encontrado el pago. Vuelve a la página de socios.' });
  }
  res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; form-action ${new URL(f.action).origin}; frame-ancestors 'none'`);
  res.render('portal/pago-redsys', { title: 'Pago con tarjeta', f, amount: m ? m.fee_cents : donor.amount_cents });
});

// Pasarela SIMULADA para donaciones de Can Bonastre Felino (solo pruebas)
router.get('/pagos/simulada-donacion/:token', (req, res) => {
  if (!config.allowTestPayments) return res.status(404).render('error', { title: 'No disponible', message: 'La pasarela de pruebas está desactivada.' });
  const d = require('../donations').byCheckoutToken(str(req.params.token, 100));
  if (!d) return res.status(404).render('error', { title: 'Pago caducado', message: 'Este enlace de pago no es válido o ha caducado.' });
  res.render('portal/pago-simulado-donacion', { title: 'Pasarela de pruebas', d, token: req.params.token });
});
router.post('/pagos/simulada-donacion/:token', (req, res) => {
  if (!config.allowTestPayments) return res.sendStatus(404);
  const D = require('../donations');
  const d = D.byCheckoutToken(str(req.params.token, 100));
  if (!d) return res.redirect('/felino');
  if (req.body.accion !== 'pagar') return res.redirect(303, '/felino?pago=cancelado#donar');
  D.applyPayment(d.id, { amountCents: d.amount_cents, provider: 'simulada', ref: 'simd_' + crypto.randomBytes(8).toString('hex'), card: { brand: 'visa', last4: '4242', exp: '12/30' } });
  audit(null, 'felino_alta', `donante #${d.id} (simulada)`);
  res.redirect(303, '/felino/gracias/' + d.cancel_token);
});

// Donación puntual: página que envía al TPV de Redsys
router.get('/pagos/redsys-donacion/:token', (req, res) => {
  const g = require('../gifts').byToken(str(req.params.token, 100));
  const o = g && g.status === 'pendiente' ? get("SELECT * FROM gift_orders WHERE gift_id = ? AND status = 'pendiente' ORDER BY id DESC LIMIT 1", g.id) : null;
  let f = null;
  try { f = o ? JSON.parse(o.response).form : null; } catch { f = null; }
  if (!f || !/^https:\/\/sis(-t)?\.redsys\.es(:25443)?\/sis\/realizarPago$/.test(f.action) && !process.env.REDSYS_API_BASE) {
    return res.status(404).render('error', { title: 'Pago caducado', message: 'No se ha encontrado el pago. Vuelve a la página de donaciones.' });
  }
  res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; form-action ${new URL(f.action).origin}; frame-ancestors 'none'`);
  res.render('portal/pago-redsys', { title: 'Pago con tarjeta', f, amount: g.amount_cents });
});
// Donación puntual con la pasarela SIMULADA (solo pruebas)
router.get('/pagos/simulada-regalo/:token', (req, res) => {
  if (!config.allowTestPayments) return res.status(404).render('error', { title: 'No disponible', message: 'La pasarela de pruebas está desactivada.' });
  const g = require('../gifts').byToken(str(req.params.token, 100));
  if (!g || g.status !== 'pendiente') return res.status(404).render('error', { title: 'Pago caducado', message: 'Este enlace de pago no es válido o ya se ha usado.' });
  res.render('portal/pago-simulado-regalo', { title: 'Pasarela de pruebas', g });
});
router.post('/pagos/simulada-regalo/:token', (req, res) => {
  if (!config.allowTestPayments) return res.sendStatus(404);
  const G = require('../gifts');
  const g = G.byToken(str(req.params.token, 100));
  if (!g) return res.redirect('/donar');
  if (req.body.accion !== 'pagar') { G.markFailed(g.id, 'Cancelada por el donante'); return res.redirect(303, '/donar?pago=cancelado#donar'); }
  G.markPaid(g.id, { provider: 'simulada', ref: 'simg_' + crypto.randomBytes(8).toString('hex'), last4: '4242' });
  audit(null, 'donacion_pagada', `donación #${g.id} (simulada)`);
  res.redirect(303, '/donar/recibo/' + g.token);
});

module.exports = router;
