'use strict';
/*
 * Captcha propio, sin servicios externos (no envía datos a terceros ni pone cookies):
 *  - una suma sencilla con su respuesta firmada (HMAC) y caducidad de 30 minutos;
 *  - un campo trampa invisible («website») que solo rellenan los robots;
 *  - un tiempo mínimo: un formulario enviado en menos de 3 segundos es de un robot.
 */
const crypto = require('crypto');
const { SECRET } = require('./db');

const WORDS_ES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];
const WORDS_CA = ['zero', 'un', 'dos', 'tres', 'quatre', 'cinc', 'sis', 'set', 'vuit', 'nou', 'deu'];
const sign = (s) => crypto.createHmac('sha256', SECRET).update('captcha:' + s).digest('hex').slice(0, 24);

/** Nueva pregunta: { question, token } */
function issue(lang = 'es') {
  const a = 1 + crypto.randomInt(9); const b = 1 + crypto.randomInt(9);
  const W = lang === 'ca' ? WORDS_CA : WORDS_ES;
  const issued = Date.now();
  const payload = `${a + b}.${issued}`;
  const token = Buffer.from(`${issued}.${sign(payload)}`).toString('base64url');
  const question = lang === 'ca' ? `Quant fan ${W[a]} més ${W[b]}?` : `¿Cuánto es ${W[a]} más ${W[b]}?`;
  return { question, token };
}

/** Comprueba la respuesta. Devuelve null si es correcta o el motivo del error. */
function verify(body) {
  if (body.website) return 'robot';
  let issued; let mac;
  try { [issued, mac] = Buffer.from(String(body.captcha_token || ''), 'base64url').toString().split('.'); } catch { return 'invalid'; }
  issued = parseInt(issued, 10);
  if (!issued || !mac) return 'invalid';
  const age = Date.now() - issued;
  if (age < 3000) return 'fast';
  if (age > 30 * 60_000) return 'expired';
  const answer = parseInt(String(body.captcha || '').trim(), 10);
  if (!Number.isFinite(answer)) return 'wrong';
  const expected = sign(`${answer}.${issued}`);
  if (expected.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return 'wrong';
  return null;
}
const MESSAGES = {
  robot: 'No hemos podido verificar que no eres un robot.',
  invalid: 'Falta la comprobación de seguridad. Vuelve a cargar la página.',
  fast: 'Has enviado el formulario demasiado rápido. Revísalo y vuelve a enviarlo.',
  expired: 'La comprobación de seguridad ha caducado. Responde a la nueva pregunta.',
  wrong: 'La respuesta a la pregunta de seguridad no es correcta.',
};

/** Comprueba el captcha de un formulario: null si es correcto o el mensaje de error */
const check = (body) => { const r = verify(body || {}); return r ? MESSAGES[r] : null; };

module.exports = { issue, verify, check, MESSAGES };
