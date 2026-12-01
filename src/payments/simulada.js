'use strict';
// Pasarela SIMULADA para probar todo el circuito (alta, cobro, renovación anual) sin dinero real.
// Solo funciona en local o con PAYMENTS_ALLOW_TEST=1. No pide ni guarda datos de tarjeta.
const crypto = require('crypto');
const config = require('../config');
const members = require('../members');
const { audit } = require('../db');

module.exports = {
  id: 'simulada',
  label: 'Pasarela simulada (solo pruebas)',
  note: 'Para probar el circuito completo sin cobrar. Solo disponible en local o con PAYMENTS_ALLOW_TEST=1.',
  recurring: true,
  formActionHosts: [],
  available: () => config.allowTestPayments,
  start(member, ctx) {
    const token = members.newCheckoutToken(member.id);
    return { redirect: `${ctx.origin}/pagos/simulada/${token}` };
  },
  cancel() {},
  resume() {},
  refund() { return true; }, // simulada: no hay dinero real
  startDonation(donor, ctx) {
    const token = require('../donations').newCheckoutToken(donor.id);
    return { redirect: `${ctx.origin}/pagos/simulada-donacion/${token}` };
  },
  cancelDonation() {},
  startGift(gift, ctx) { return { redirect: `${ctx.origin}/pagos/simulada-regalo/${gift.token}` }; },
  renewDonation(donor) {
    require('../donations').applyPayment(donor.id, { amountCents: donor.amount_cents, provider: 'simulada', kind: 'renovacion', ref: 'simd_' + crypto.randomBytes(8).toString('hex') });
  },
  // Simula el cobro automático anual en la "tarjeta guardada"
  renew(member) {
    members.applyPayment(member.id, {
      amountCents: member.fee_cents, provider: 'simulada', kind: 'renovacion',
      ref: 'sim_' + crypto.randomBytes(8).toString('hex'),
    });
    audit(null, 'socio_renovado', `socio ${member.member_number} (simulada)`);
  },
};
