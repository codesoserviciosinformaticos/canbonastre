'use strict';
/*
 * Redsys: TPV virtual de los bancos españoles (BBVA, CaixaBank, Santander, Sabadell, Bankinter, Kutxabank…).
 *
 *  Credenciales que da el banco (Panel → Ajustes → Pasarelas de pago):
 *    merchant_code  Código de comercio (FUC), 9 cifras
 *    terminal       Número de terminal (normalmente 1)
 *    secret_key     Clave secreta de firma SHA-256 (la del entorno de pruebas o la de producción)
 *
 *  Flujo:
 *   1. Alta: el vecino va a la página de pago de Redsys (formulario firmado HMAC-SHA256) y paga con 3-D Secure.
 *      Se pide guardar la tarjeta para cobros recurrentes (DS_MERCHANT_IDENTIFIER=REQUIRED, COF inicial).
 *   2. Redsys avisa al servidor (notificación online, firma verificada) → applyPayment y se guardan la
 *      referencia de la tarjeta (token) y el identificador COF. Nunca llega el número de tarjeta.
 *   3. Renovación: al vencer el año, members.sweep() llama a renew(), que cobra por la API REST de Redsys
 *      como pago iniciado por el comercio (MIT) con la tarjeta guardada.
 *  Requisito del banco: tener activado en el TPV el «pago por referencia / COF». Pídelo a tu oficina.
 */
const crypto = require('crypto');
const members = require('../members');
const { get, run, now, audit } = require('../db');

const HOSTS = { test: 'https://sis-t.redsys.es:25443', live: 'https://sis.redsys.es' };
const host = (mode) => process.env.REDSYS_API_BASE || HOSTS[mode === 'live' ? 'live' : 'test'];

// Firma HMAC_SHA256_V1: clave por pedido = 3DES(clave del comercio, nº de pedido); firma = HMAC-SHA256(parámetros en base64)
function signature(paramsB64, order, secretKey) {
  const key = Buffer.from(String(secretKey || ''), 'base64');
  if (key.length !== 24) throw new Error('La clave secreta de Redsys no es válida (debe ser la clave SHA-256 que da el banco, en base64).');
  const c = crypto.createCipheriv('des-ede3-cbc', key, Buffer.alloc(8, 0));
  c.setAutoPadding(false);
  const o = Buffer.from(String(order));
  const derived = Buffer.concat([c.update(Buffer.concat([o, Buffer.alloc((8 - (o.length % 8)) % 8, 0)])), c.final()]);
  return crypto.createHmac('sha256', derived).update(paramsB64).digest('base64');
}
const b64urlNorm = (s) => String(s || '').replace(/-/g, '+').replace(/_/g, '/');
const sameSig = (a, b) => { const x = Buffer.from(b64urlNorm(a)); const y = Buffer.from(b64urlNorm(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const encodeParams = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');
const decodeParams = (b64) => JSON.parse(Buffer.from(b64urlNorm(b64), 'base64').toString('utf8'));
const okResponse = (code) => { const n = parseInt(code, 10); return Number.isFinite(n) && n >= 0 && n <= 99; };

// Nº de pedido: 12 caracteres, los 4 primeros numéricos (requisito de Redsys)
const newOrder = () => (String(Date.now()).slice(-8) + crypto.randomInt(0, 9999).toString().padStart(4, '0'));

function create(gw, creds) {
  const merchant = String(creds.merchant_code || '').trim();
  const terminal = String(parseInt(creds.terminal, 10) || 1);
  const secret = String(creds.secret_key || '').trim();
  const base = host(gw.mode);

  const saveOrder = (order, member, kind) => run(`INSERT INTO gateway_orders (gateway_id, order_ref, member_id, amount_cents, kind, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, gw.id, order, member.id, member.fee_cents, kind, now(), now());

  const rest = async (endpoint, params) => {
    const b64 = encodeParams(params);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const r = await fetch(`${base}/sis/rest/${endpoint}`, {
        method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: b64, Ds_Signature: signature(b64, params.DS_MERCHANT_ORDER, secret) }),
      });
      const data = await r.json().catch(() => ({}));
      if (data.errorCode) return { error: data.errorCode };
      if (!data.Ds_MerchantParameters) return { error: 'respuesta vacía' };
      const p = decodeParams(data.Ds_MerchantParameters);
      if (!sameSig(data.Ds_Signature, signature(data.Ds_MerchantParameters, p.Ds_Order, secret))) return { error: 'firma de la respuesta no válida' };
      return { params: p };
    } finally { clearTimeout(t); }
  };

  return {
    id: 'gw:' + gw.id,
    label: gw.name,
    kind: 'redsys',
    recurring: true,
    note: 'Redsys (TPV del banco) · tarjeta guardada y cobro anual automático',
    formActionHosts: [HOSTS.test, HOSTS.live],
    available: () => !!gw.enabled && /^\d{6,10}$/.test(merchant) && secret.length >= 32 && !creds.__error,

    // Alta: página propia que envía el formulario firmado a Redsys (ver routes/checkout.js → /pagos/redsys/:token)
    start(member, ctx) {
      const order = newOrder();
      saveOrder(order, member, 'alta');
      const params = {
        DS_MERCHANT_AMOUNT: String(member.fee_cents),
        DS_MERCHANT_ORDER: order,
        DS_MERCHANT_MERCHANTCODE: merchant,
        DS_MERCHANT_CURRENCY: '978',
        DS_MERCHANT_TRANSACTIONTYPE: '0',
        DS_MERCHANT_TERMINAL: terminal,
        DS_MERCHANT_MERCHANTURL: `${ctx.origin}/pagos/webhook/gw/${gw.id}`,
        DS_MERCHANT_URLOK: ctx.successUrl,
        DS_MERCHANT_URLKO: ctx.cancelUrl,
        DS_MERCHANT_CONSUMERLANGUAGE: '001',
        DS_MERCHANT_PRODUCTDESCRIPTION: 'Cuota anual de socio/a',
        DS_MERCHANT_TITULAR: String(ctx.user.name || '').slice(0, 60),
        DS_MERCHANT_IDENTIFIER: 'REQUIRED',   // guardar la tarjeta (token) para las renovaciones
        DS_MERCHANT_COF_INI: 'S',             // primer cobro de una serie recurrente
        DS_MERCHANT_COF_TYPE: 'R',
      };
      const b64 = encodeParams(params);
      const token = members.newCheckoutToken(member.id);
      run('UPDATE gateway_orders SET response = ? WHERE gateway_id = ? AND order_ref = ?',
        JSON.stringify({ form: { action: `${base}/sis/realizarPago`, Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: b64, Ds_Signature: signature(b64, order, secret) }, token }), gw.id, order);
      return { redirect: `${ctx.origin}/pagos/redsys/${token}` };
    },

    // Donación mensual Can Bonastre Felino: mismo TPV, otro concepto, cobro cada mes con la tarjeta guardada
    startDonation(donor, ctx) {
      const { CONCEPT, newCheckoutToken } = require('../donations');
      const order = newOrder();
      const params = {
        DS_MERCHANT_AMOUNT: String(donor.amount_cents), DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: merchant, DS_MERCHANT_CURRENCY: '978',
        DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: terminal, DS_MERCHANT_MERCHANTURL: `${ctx.origin}/pagos/webhook/gw/${gw.id}`,
        DS_MERCHANT_URLOK: ctx.successUrl, DS_MERCHANT_URLKO: ctx.cancelUrl, DS_MERCHANT_CONSUMERLANGUAGE: '001',
        DS_MERCHANT_PRODUCTDESCRIPTION: CONCEPT, DS_MERCHANT_TITULAR: String(donor.name || '').slice(0, 60),
        DS_MERCHANT_IDENTIFIER: 'REQUIRED', DS_MERCHANT_COF_INI: 'S', DS_MERCHANT_COF_TYPE: 'R',
      };
      const b64 = encodeParams(params);
      const token = newCheckoutToken(donor.id);
      run(`INSERT INTO donation_orders (gateway_id, order_ref, donor_id, amount_cents, kind, response, created_at, updated_at) VALUES (?, ?, ?, ?, 'alta', ?, ?, ?)`,
        gw.id, order, donor.id, donor.amount_cents,
        JSON.stringify({ form: { action: `${base}/sis/realizarPago`, Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: b64, Ds_Signature: signature(b64, order, secret) }, token }), now(), now());
      return { redirect: `${ctx.origin}/pagos/redsys/${token}` };
    },
    cancelDonation(donor) { run('UPDATE donors SET provider_customer_id = NULL WHERE id = ?', donor.id); },

    // Donación puntual: pago normal, sin guardar la tarjeta
    startGift(gift, ctx) {
      const { CONCEPT } = require('../gifts');
      const order = newOrder();
      const params = {
        DS_MERCHANT_AMOUNT: String(gift.amount_cents), DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: merchant, DS_MERCHANT_CURRENCY: '978',
        DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: terminal, DS_MERCHANT_MERCHANTURL: `${ctx.origin}/pagos/webhook/gw/${gw.id}`,
        DS_MERCHANT_URLOK: ctx.successUrl, DS_MERCHANT_URLKO: ctx.cancelUrl, DS_MERCHANT_CONSUMERLANGUAGE: '001',
        DS_MERCHANT_PRODUCTDESCRIPTION: CONCEPT.slice(0, 125), DS_MERCHANT_TITULAR: String(gift.name || '').slice(0, 60),
      };
      const b64 = encodeParams(params);
      const token = gift.token;
      run(`INSERT INTO gift_orders (gateway_id, order_ref, gift_id, amount_cents, response, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        gw.id, order, gift.id, gift.amount_cents,
        JSON.stringify({ form: { action: `${base}/sis/realizarPago`, Ds_SignatureVersion: 'HMAC_SHA256_V1', Ds_MerchantParameters: b64, Ds_Signature: signature(b64, order, secret) }, token }), now(), now());
      return { redirect: `${ctx.origin}/pagos/redsys-donacion/${token}` };
    },
    async renewDonation(donor) {
      const D = require('../donations');
      if (!donor.provider_customer_id) { D.recordFailure(donor.id, { amountCents: donor.amount_cents, provider: 'gw:' + gw.id, ref: 'sin-tarjeta:' + donor.current_period_end, note: 'Redsys: no hay tarjeta guardada' }); return false; }
      const order = newOrder();
      run(`INSERT INTO donation_orders (gateway_id, order_ref, donor_id, amount_cents, kind, created_at, updated_at) VALUES (?, ?, ?, ?, 'renovacion', ?, ?)`, gw.id, order, donor.id, donor.amount_cents, now(), now());
      const res = await rest('trataPeticionREST', {
        DS_MERCHANT_AMOUNT: String(donor.amount_cents), DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: merchant, DS_MERCHANT_CURRENCY: '978',
        DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: terminal, DS_MERCHANT_IDENTIFIER: donor.provider_customer_id,
        DS_MERCHANT_COF_INI: 'N', DS_MERCHANT_COF_TYPE: 'R', DS_MERCHANT_COF_TXNID: donor.provider_subscription_id || undefined,
        DS_MERCHANT_EXCEP_SCA: 'MIT', DS_MERCHANT_DIRECTPAYMENT: 'true', DS_MERCHANT_PRODUCTDESCRIPTION: D.CONCEPT,
      });
      const p = res.params || {};
      const ok = !res.error && okResponse(p.Ds_Response) && String(p.Ds_Amount) === String(donor.amount_cents);
      run('UPDATE donation_orders SET status = ?, updated_at = ? WHERE gateway_id = ? AND order_ref = ?', ok ? 'pagado' : 'fallido', now(), gw.id, order);
      if (ok) D.applyPayment(donor.id, { amountCents: donor.amount_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order, kind: 'renovacion' });
      else D.recordFailure(donor.id, { amountCents: donor.amount_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order, note: 'Redsys: ' + (res.error ? 'error ' + res.error : 'denegada (' + p.Ds_Response + ')') });
      return ok;
    },

    // Devolución (tipo de operación 3) sobre el pedido original
    async refund({ ref, amountCents }) {
      const order = String(ref || '').replace(/^redsys:/, '');
      if (!/^\d{4}[0-9A-Za-z]{0,8}$/.test(order)) throw new Error('Redsys: no se encuentra el número de pedido de este pago.');
      const res = await rest('trataPeticionREST', {
        DS_MERCHANT_AMOUNT: String(amountCents), DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: merchant,
        DS_MERCHANT_CURRENCY: '978', DS_MERCHANT_TRANSACTIONTYPE: '3', DS_MERCHANT_TERMINAL: terminal,
      });
      const code = parseInt((res.params || {}).Ds_Response, 10);
      if (res.error || !(code === 900 || (code >= 0 && code <= 99))) throw new Error('Redsys no ha hecho la devolución: ' + (res.error ? 'error ' + res.error : 'respuesta ' + (res.params || {}).Ds_Response));
      return true;
    },

    // Redsys no guarda suscripciones: cancelar = dejar de cobrar (members.setAutoRenew lo hace) y olvidar la tarjeta
    cancel(member) { run('UPDATE members SET provider_customer_id = NULL WHERE id = ? AND auto_renew = 0', member.id); },
    resume() {},

    // Renovación anual sin el titular presente (MIT) con la tarjeta guardada
    async renew(member) {
      if (!member.provider_customer_id) {
        members.recordFailure(member.id, { amountCents: member.fee_cents, provider: 'gw:' + gw.id, ref: 'sin-tarjeta:' + member.current_period_end, note: 'Redsys: no hay tarjeta guardada para renovar' });
        return false;
      }
      const order = newOrder();
      saveOrder(order, member, 'renovacion');
      const res = await rest('trataPeticionREST', {
        DS_MERCHANT_AMOUNT: String(member.fee_cents), DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: merchant, DS_MERCHANT_CURRENCY: '978',
        DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: terminal, DS_MERCHANT_IDENTIFIER: member.provider_customer_id,
        DS_MERCHANT_COF_INI: 'N', DS_MERCHANT_COF_TYPE: 'R', DS_MERCHANT_COF_TXNID: member.provider_subscription_id || undefined,
        DS_MERCHANT_EXCEP_SCA: 'MIT', DS_MERCHANT_DIRECTPAYMENT: 'true', DS_MERCHANT_PRODUCTDESCRIPTION: 'Renovación cuota anual de socio/a',
      });
      const p = res.params || {};
      run('UPDATE gateway_orders SET status = ?, response = ?, updated_at = ? WHERE gateway_id = ? AND order_ref = ?',
        okResponse(p.Ds_Response) ? 'pagado' : 'fallido', JSON.stringify(res.error ? { error: res.error } : { Ds_Response: p.Ds_Response }), now(), gw.id, order);
      if (!res.error && okResponse(p.Ds_Response) && String(p.Ds_Amount) === String(member.fee_cents)) {
        members.applyPayment(member.id, { amountCents: member.fee_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order, kind: 'renovacion' });
        audit(null, 'socio_renovado', `socio ${member.member_number} (Redsys ${order})`);
        return true;
      }
      members.recordFailure(member.id, { amountCents: member.fee_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order,
        note: 'Redsys: ' + (res.error ? 'error ' + res.error : 'denegada (' + p.Ds_Response + ')') });
      return false;
    },

    async check() {
      if (!/^\d{6,10}$/.test(merchant)) return { ok: false, msg: 'El código de comercio (FUC) debe ser numérico, de 9 cifras.' };
      try { signature('x', '0000', secret); } catch (e) { return { ok: false, msg: e.message }; }
      // Petición sin tarjeta: si la firma y el comercio son correctos, Redsys responde con otro error (falta la tarjeta)
      const res = await rest('iniciaPeticionREST', { DS_MERCHANT_AMOUNT: '100', DS_MERCHANT_ORDER: newOrder(), DS_MERCHANT_MERCHANTCODE: merchant,
        DS_MERCHANT_CURRENCY: '978', DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: terminal });
      if (res.error === 'SIS0042') return { ok: false, msg: 'Redsys rechaza la firma: la clave secreta o el número de terminal no son correctos para este entorno.' };
      if (res.error === 'SIS0026') return { ok: false, msg: 'Redsys no reconoce ese código de comercio y terminal en este entorno (¿pruebas o real?).' };
      return { ok: true, msg: `Conectado al TPV ${merchant}-${terminal} (${gw.mode === 'live' ? 'producción' : 'entorno de pruebas'}). Recuerda pedir al banco que active el pago por referencia (COF) para las renovaciones.` };
    },

    // Notificación online de Redsys (POST form-urlencoded). Se verifica la firma antes de hacer nada.
    webhook(req, res) {
      const body = new URLSearchParams(req.body.toString('utf8'));
      const b64 = body.get('Ds_MerchantParameters');
      const sig = body.get('Ds_Signature');
      if (!b64 || !sig) return res.status(400).send('KO');
      let p;
      try { p = decodeParams(b64); } catch { return res.status(400).send('KO'); }
      let expected;
      try { expected = signature(b64, p.Ds_Order, secret); } catch { return res.status(500).send('KO'); }
      if (!sameSig(sig, expected)) return res.status(400).send('KO');

      const order = String(p.Ds_Order || '');
      const o = get('SELECT * FROM gateway_orders WHERE gateway_id = ? AND order_ref = ?', gw.id, order);
      if (!o) {
        // ¿Donación puntual?
        const go = get('SELECT * FROM gift_orders WHERE gateway_id = ? AND order_ref = ?', gw.id, order);
        if (go) {
          const G = require('../gifts');
          const paidG = okResponse(p.Ds_Response) && String(p.Ds_Amount) === String(go.amount_cents) && String(p.Ds_MerchantCode) === merchant;
          run('UPDATE gift_orders SET status = ?, updated_at = ? WHERE id = ?', paidG ? 'pagado' : 'fallido', now(), go.id);
          if (paidG) G.markPaid(go.gift_id, { provider: 'gw:' + gw.id, ref: 'redsys:' + order, last4: p.Ds_Card_Number ? String(p.Ds_Card_Number).slice(-4) : null });
          else G.markFailed(go.gift_id, 'Redsys: pago no autorizado (' + p.Ds_Response + ')');
          return res.send('OK');
        }
        // ¿Donación de Can Bonastre Felino?
        const dn = get('SELECT * FROM donation_orders WHERE gateway_id = ? AND order_ref = ?', gw.id, order);
        if (!dn) return res.send('OK'); // pedido desconocido: se ignora
        const D = require('../donations');
        const paidD = okResponse(p.Ds_Response) && String(p.Ds_Amount) === String(dn.amount_cents) && String(p.Ds_MerchantCode) === merchant;
        run('UPDATE donation_orders SET status = ?, updated_at = ? WHERE id = ?', paidD ? 'pagado' : 'fallido', now(), dn.id);
        if (paidD) {
          const exp = String(p.Ds_ExpiryDate || '');
          D.applyPayment(dn.donor_id, { amountCents: dn.amount_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order, kind: dn.kind,
            customerId: p.Ds_Merchant_Identifier || null, subscriptionId: p.Ds_Merchant_Cof_Txnid || null,
            card: { brand: null, last4: p.Ds_Card_Number ? String(p.Ds_Card_Number).slice(-4) : null, exp: /^\d{4}$/.test(exp) ? `${exp.slice(2)}/${exp.slice(0, 2)}` : null } });
          run('UPDATE donors SET provider = ? WHERE id = ?', 'gw:' + gw.id, dn.donor_id);
        } else {
          D.recordFailure(dn.donor_id, { amountCents: dn.amount_cents, provider: 'gw:' + gw.id, ref: 'redsys:' + order, note: 'Redsys: pago no autorizado (' + p.Ds_Response + ')' });
        }
        return res.send('OK');
      }
      const paid = okResponse(p.Ds_Response) && String(p.Ds_Amount) === String(o.amount_cents) && String(p.Ds_MerchantCode) === merchant;
      run('UPDATE gateway_orders SET status = ?, updated_at = ? WHERE id = ?', paid ? 'pagado' : 'fallido', now(), o.id);
      const provider = 'gw:' + gw.id;
      if (paid) {
        const exp = String(p.Ds_ExpiryDate || '');
        members.applyPayment(o.member_id, {
          amountCents: o.amount_cents, provider, ref: 'redsys:' + order, kind: o.kind,
          customerId: p.Ds_Merchant_Identifier || null,               // referencia de la tarjeta (token)
          subscriptionId: p.Ds_Merchant_Cof_Txnid || null,            // identificador de la serie COF
          card: { brand: p.Ds_Card_Brand ? String(p.Ds_Card_Brand) : null, last4: p.Ds_Card_Number ? String(p.Ds_Card_Number).slice(-4) : null,
            exp: /^\d{4}$/.test(exp) ? `${exp.slice(2)}/${exp.slice(0, 2)}` : null },
        });
        run('UPDATE members SET provider = ? WHERE id = ?', provider, o.member_id);
      } else {
        members.recordFailure(o.member_id, { amountCents: o.amount_cents, provider, ref: 'redsys:' + order, note: 'Redsys: pago no autorizado (' + p.Ds_Response + ')' });
      }
      res.send('OK');
    },
  };
}

module.exports = {
  kind: 'redsys',
  label: 'Redsys / TPV del banco (BBVA, CaixaBank, Santander, Sabadell…)',
  fields: [
    { key: 'merchant_code', label: 'Código de comercio (FUC)', placeholder: '9 cifras, p. ej. 999008881', help: 'Te lo da el banco al contratar el TPV virtual.' },
    { key: 'terminal', label: 'Terminal', placeholder: '1', help: 'Normalmente 1.' },
    { key: 'secret_key', label: 'Clave secreta SHA-256', secret: true, placeholder: 'Clave de firma del TPV', help: 'En el portal del TPV (canales.redsys.es) → Comercio → Ver clave. Es distinta en pruebas y en producción.' },
  ],
  create,
  signature,
  HOSTS,
};
