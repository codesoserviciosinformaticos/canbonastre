'use strict';
// Sin pasarela: el socio paga en efectivo o por transferencia y la junta registra el pago en el panel.
const { getSetting } = require('../db');

module.exports = {
  id: 'manual',
  label: 'Pago manual (efectivo / transferencia)',
  note: 'Sin cobro automático. La junta registra cada pago desde el panel de Socios.',
  recurring: false,
  formActionHosts: [],
  available: () => true,
  start() {
    return { instructions: getSetting('payment_manual_instructions') };
  },
  cancel() {},
  resume() {},
  startDonation() {
    return { instructions: 'Tu alta como donante queda registrada. Haz cada mes una transferencia a la cuenta de la asociación indicando «Donación Can Bonastre Felino» y tu nombre, o entrega la aportación a la junta. La junta irá registrando tus aportaciones.' };
  },
  cancelDonation() {},
  startGift() {
    return { instructions: 'Tu donación queda registrada como pendiente. Haz una transferencia a la cuenta de la asociación indicando «Donación» y tu nombre, o entrégala a la junta: la registraremos y te enviaremos el recibo.' };
  },
};
