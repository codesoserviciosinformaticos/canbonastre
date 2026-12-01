'use strict';
/*
 * Stripe (API REST, sin librerías): cuota anual con renovación automática mediante Stripe Billing.
 *
 *  Credenciales (Panel → Ajustes → Pasarelas de pago):
 *    secret_key      sk_test_… / sk_live_… (o clave restringida rk_…)
 *    webhook_secret  whsec_… del endpoint creado en Stripe → Desarrolladores → Webhooks, con la URL que muestra el panel
 *                    y los eventos: checkout.session.completed, invoice.paid, invoice.payment_failed,
 *                    customer.subscription.deleted, customer.subscription.updated
 *
 *  Flujo: alta → Checkout Session (mode=subscription, intervalo anual, 3-D Secure) → Stripe cobra y renueva solo
 *  cada año → avisa por webhook (firma HMAC-SHA256 verificada) → members.applyPayment / recordFailure.
 *  La tarjeta la introduce el vecino en la página de Stripe: aquí nunca llega el número.
 */
const crypto = require('crypto');
const members = require('../members');
const { get, run, audit } = require('../db');

const API = () => process.env.STRIPE_API_BASE || 'https://api.stripe.com';
const VERSION = '2024-06-20';

// Codificación de formularios al estilo Stripe: a[b][c]=v
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}

function create(gw, creds) {
  const sk = String(creds.secret_key || '');
  const call = async (method, path, body) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const r = await fetch(API() + path, {
        method,
        signal: ctrl.signal,
        headers: { Authorization: 'Bearer ' + sk, 'Stripe-Version': VERSION, 'Content-Type': 'application/x-www-form-urlencoded',
          ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {}) },
        body: body ? form(body).toString() : undefined,
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = (data.error && data.error.message) || `HTTP ${r.status}`;
        const err = new Error('Stripe: ' + msg);
        err.status = r.status;
        throw err;
      }
      return data;
    } finally { clearTimeout(t); }
  };

  const memberFrom = (obj) => {
    const md = (obj && (obj.metadata || (obj.subscription_details && obj.subscription_details.metadata) ||
      (obj.parent && obj.parent.subscription_details && obj.parent.subscription_details.metadata))) || {};
    if (md.member_id) return members.getMemberById(parseInt(md.member_id, 10));
    const sub = obj.subscription || (obj.parent && obj.parent.subscription_details && obj.parent.subscription_details.subscription);
    if (sub) { const m = get('SELECT * FROM members WHERE provider_subscription_id = ?', typeof sub === 'string' ? sub : sub.id); if (m) return m; }
    if (obj.customer) return get('SELECT * FROM members WHERE provider_customer_id = ?', typeof obj.customer === 'string' ? obj.customer : obj.customer.id) || null;
    return null;
  };

  // Datos de la tarjeta (marca, últimas 4, caducidad) para que el socio sepa con cuál se renueva
  const cardOf = async (subscriptionId) => {
    try {
      const s = await call('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=default_payment_method`);
      const c = s.default_payment_method && s.default_payment_method.card;
      return c ? { brand: c.brand, last4: c.last4, exp: `${String(c.exp_month).padStart(2, '0')}/${String(c.exp_year).slice(-2)}` } : null;
    } catch { return null; }
  };

  return {
    id: 'gw:' + gw.id,
    label: gw.name,
    kind: 'stripe',
    recurring: true,
    note: 'Stripe · tarjeta con renovación anual automática',
    formActionHosts: ['https://checkout.stripe.com'],
    available: () => !!gw.enabled && /^(sk|rk)_(test|live)_/.test(sk) && !!creds.webhook_secret && !creds.__error,

    async start(member, ctx) {
      const session = await call('POST', '/v1/checkout/sessions', {
        mode: 'subscription',
        locale: 'es',
        customer_email: ctx.user.email,
        client_reference_id: String(member.id),
        success_url: ctx.successUrl,
        cancel_url: ctx.cancelUrl,
        metadata: { member_id: member.id },
        subscription_data: { metadata: { member_id: member.id } },
        line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: member.fee_cents,
          recurring: { interval: 'year' }, product_data: { name: 'Cuota anual de socio/a' } } } },
      });
      return { redirect: session.url };
    },

    // Donación mensual Can Bonastre Felino (suscripción mensual con su propio concepto)
    async startDonation(donor, ctx) {
      const { CONCEPT } = require('../donations');
      const session = await call('POST', '/v1/checkout/sessions', {
        mode: 'subscription', locale: 'es', customer_email: donor.email, client_reference_id: 'felino-' + donor.id,
        success_url: ctx.successUrl, cancel_url: ctx.cancelUrl,
        metadata: { kind: 'felino', donor_id: donor.id },
        subscription_data: { description: CONCEPT, metadata: { kind: 'felino', donor_id: donor.id } },
        line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: donor.amount_cents, recurring: { interval: 'month' }, product_data: { name: CONCEPT } } } },
      });
      return { redirect: session.url };
    },
    // Donación puntual (pago único, sin guardar la tarjeta)
    async startGift(gift, ctx) {
      const { CONCEPT } = require('../gifts');
      const session = await call('POST', '/v1/checkout/sessions', {
        mode: 'payment', locale: 'es', customer_email: gift.email, client_reference_id: 'donacion-' + gift.id,
        success_url: ctx.successUrl, cancel_url: ctx.cancelUrl,
        metadata: { kind: 'gift', gift_id: gift.id },
        payment_intent_data: { description: CONCEPT, metadata: { kind: 'gift', gift_id: gift.id } },
        line_items: { 0: { quantity: 1, price_data: { currency: 'eur', unit_amount: gift.amount_cents, product_data: { name: CONCEPT } } } },
      });
      return { redirect: session.url };
    },
    async cancelDonation(donor) {
      if (donor.provider_subscription_id) await call('DELETE', `/v1/subscriptions/${encodeURIComponent(donor.provider_subscription_id)}`);
    },

    // Reembolso de un cobro: ref = factura (in_…) de la suscripción, o el pago (pi_…) / cargo (ch_…)
    async refund({ ref, amountCents }) {
      let pi = null; let charge = null;
      if (/^pi_/.test(ref)) pi = ref;
      else if (/^ch_/.test(ref)) charge = ref;
      else if (/^in_/.test(ref)) {
        const inv = await call('GET', `/v1/invoices/${encodeURIComponent(ref)}`);
        pi = typeof inv.payment_intent === 'string' ? inv.payment_intent : inv.payment_intent && inv.payment_intent.id;
        charge = typeof inv.charge === 'string' ? inv.charge : null;
        if (!pi && !charge) {
          const ip = await call('GET', `/v1/invoice_payments?invoice=${encodeURIComponent(ref)}`).catch(() => null);
          const pay = ip && ip.data && ip.data[0] && ip.data[0].payment;
          pi = pay && (pay.payment_intent || null); charge = pay && (pay.charge || null);
        }
      }
      if (!pi && !charge) throw new Error('Stripe: no se encuentra el cobro de este pago.');
      await call('POST', '/v1/refunds', { ...(pi ? { payment_intent: pi } : { charge }), amount: String(amountCents), reason: 'requested_by_customer' });
      return true;
    },

    async cancel(member) {
      if (member.provider_subscription_id) await call('POST', `/v1/subscriptions/${encodeURIComponent(member.provider_subscription_id)}`, { cancel_at_period_end: 'true' });
    },
    async resume(member) {
      if (member.provider_subscription_id) await call('POST', `/v1/subscriptions/${encodeURIComponent(member.provider_subscription_id)}`, { cancel_at_period_end: 'false' });
    },

    async check() {
      if (!/^(sk|rk)_(test|live)_/.test(sk)) return { ok: false, msg: 'La clave secreta debe empezar por sk_test_, sk_live_ o rk_…' };
      const isLive = /_live_/.test(sk);
      if (isLive !== (gw.mode === 'live')) return { ok: false, msg: `La clave es de ${isLive ? 'producción' : 'pruebas'} pero la pasarela está en modo ${gw.mode === 'live' ? 'real' : 'pruebas'}.` };
      if (!/^whsec_/.test(String(creds.webhook_secret || ''))) return { ok: false, msg: 'Falta el secreto de firma del webhook (whsec_…).' };
      const acc = await call('GET', '/v1/account');
      const name = (acc.settings && acc.settings.dashboard && acc.settings.dashboard.display_name) || acc.business_profile?.name || acc.id;
      if (isLive && !acc.charges_enabled) return { ok: false, msg: `Cuenta ${name}: Stripe todavía no permite cobrar (completa la verificación en Stripe).` };
      return { ok: true, msg: `Conectado a la cuenta de Stripe «${name}»${isLive ? '' : ' (modo pruebas)'}.` };
    },

    // POST /pagos/webhook/gw/<id> — req.body es el cuerpo original (Buffer)
    async webhook(req, res) {
      const sig = String(req.get('stripe-signature') || '');
      const parts = Object.fromEntries(sig.split(',').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k, v]));
      const ts = parseInt(parts.t, 10);
      const signatures = sig.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
      const expected = crypto.createHmac('sha256', String(creds.webhook_secret || '')).update(`${ts}.${req.body.toString('utf8')}`).digest('hex');
      const valid = signatures.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
      if (!valid || !ts || Math.abs(Date.now() / 1000 - ts) > 300) return res.status(400).send('firma no válida');

      let event;
      try { event = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).send('json'); }
      const obj = (event.data && event.data.object) || {};
      const provider = 'gw:' + gw.id;
      // ¿Donación puntual?
      if (obj.metadata && obj.metadata.kind === 'gift' && obj.metadata.gift_id && event.type.startsWith('checkout.session.')) {
        const G = require('../gifts');
        const gid = parseInt(obj.metadata.gift_id, 10);
        const g = G.byId(gid);
        if (g && (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && obj.payment_status === 'paid' && obj.amount_total === g.amount_cents) {
          G.markPaid(gid, { provider, ref: String(obj.payment_intent || obj.id) });
        } else if (g && (event.type === 'checkout.session.async_payment_failed' || event.type === 'checkout.session.expired')) {
          G.markFailed(gid, 'Stripe: pago no completado');
        }
        return res.json({ received: true });
      }
      // ¿Es una donación de Can Bonastre Felino?
      const md = obj.metadata && obj.metadata.kind ? obj.metadata : (obj.subscription_details && obj.subscription_details.metadata) ||
        (obj.parent && obj.parent.subscription_details && obj.parent.subscription_details.metadata) || {};
      const subOf = (o) => (typeof o.subscription === 'string' ? o.subscription : o.parent && o.parent.subscription_details ? o.parent.subscription_details.subscription : null);
      const felinoDonor = () => {
        const D = require('../donations');
        if (md.kind === 'felino' && md.donor_id) return D.byId(parseInt(md.donor_id, 10));
        const sid = event.type.startsWith('customer.subscription') ? obj.id : subOf(obj);
        return sid ? get('SELECT * FROM donors WHERE provider_subscription_id = ?', sid) : null;
      };
      const donor = felinoDonor();
      if (donor) {
        const D = require('../donations');
        if (event.type === 'checkout.session.completed' && obj.subscription) {
          run('UPDATE donors SET provider = ?, provider_customer_id = ?, provider_subscription_id = ?, updated_at = ? WHERE id = ?', provider, obj.customer || null, obj.subscription, new Date().toISOString(), donor.id);
        } else if ((event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') && obj.amount_paid > 0) {
          const subId = subOf(obj);
          D.applyPayment(donor.id, { amountCents: obj.amount_paid, provider, ref: obj.id, kind: obj.billing_reason === 'subscription_create' ? 'alta' : 'renovacion',
            customerId: typeof obj.customer === 'string' ? obj.customer : null, subscriptionId: subId, card: subId ? await cardOf(subId) : null });
        } else if (event.type === 'invoice.payment_failed') {
          D.recordFailure(donor.id, { amountCents: obj.amount_due || donor.amount_cents, provider, ref: obj.id + ':fail:' + (obj.attempt_count || 1), note: 'Stripe: cobro rechazado' });
        } else if (event.type === 'customer.subscription.deleted') {
          if (donor.status !== 'baja') D.setStatus(donor.id, 'baja', 'Cancelada en Stripe');
        }
        return res.json({ received: true });
      }

      if (event.type === 'checkout.session.completed') {
        const m = memberFrom(obj) || members.getMemberById(parseInt(obj.client_reference_id, 10));
        if (m && obj.subscription) {
          run('UPDATE members SET provider = ?, provider_customer_id = ?, provider_subscription_id = ?, updated_at = ? WHERE id = ?',
            provider, obj.customer || null, obj.subscription, new Date().toISOString(), m.id);
          const card = await cardOf(obj.subscription);
          if (card) run('UPDATE members SET card_brand = ?, card_last4 = ?, card_exp = ? WHERE id = ?', card.brand, card.last4, card.exp, m.id);
        }
      } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') {
        const m = memberFrom(obj);
        if (m && obj.amount_paid > 0) {
          const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.parent?.subscription_details?.subscription;
          const card = subId ? await cardOf(subId) : null;
          const r = members.applyPayment(m.id, {
            amountCents: obj.amount_paid, provider, ref: obj.id, kind: obj.billing_reason === 'subscription_create' ? 'alta' : 'renovacion',
            customerId: typeof obj.customer === 'string' ? obj.customer : null, subscriptionId: subId || null, card,
          });
          if (r) audit(null, 'socio_pago_stripe', `socio ${r.number}: ${obj.id}`);
        }
      } else if (event.type === 'invoice.payment_failed') {
        const m = memberFrom(obj);
        if (m) members.recordFailure(m.id, { amountCents: obj.amount_due || m.fee_cents, provider, ref: obj.id + ':fail:' + (obj.attempt_count || 1), note: 'Stripe: cobro rechazado' });
      } else if (event.type === 'customer.subscription.updated') {
        const m = memberFrom(obj);
        if (m) members.setAutoRenew(m.id, !obj.cancel_at_period_end && obj.status !== 'canceled');
      } else if (event.type === 'customer.subscription.deleted') {
        const m = memberFrom(obj);
        if (m) { members.setAutoRenew(m.id, false); if (!members.isCurrent(m)) members.setStatus(m.id, 'baja'); }
      }
      res.json({ received: true });
    },
  };
}

module.exports = {
  kind: 'stripe',
  label: 'Stripe',
  fields: [
    { key: 'secret_key', label: 'Clave secreta', secret: true, placeholder: 'sk_test_… o sk_live_…', help: 'Stripe → Desarrolladores → Claves de API.' },
    { key: 'webhook_secret', label: 'Secreto de firma del webhook', secret: true, placeholder: 'whsec_…', help: 'Stripe → Desarrolladores → Webhooks → tu endpoint → «Secreto de firma».' },
  ],
  events: ['checkout.session.completed', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.updated', 'customer.subscription.deleted'],
  create,
  form,
};
