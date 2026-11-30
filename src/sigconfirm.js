'use strict';
/*
 * Confirmación de firmas por correo electrónico.
 *  - Al firmar, la firma queda «pendiente» y se envía un correo con un enlace personal.
 *  - El enlace abre una página con el botón «Validar mi firma» (un POST): los antivirus de correo que abren
 *    los enlaces solos no pueden confirmar la firma por la persona.
 *  - Solo cuentan las firmas confirmadas. Se guarda cuándo se confirmó; en la base de datos solo queda la huella
 *    (SHA-256) del enlace, nunca el enlace en sí.
 *  - Las firmas sin confirmar se borran a los 30 días.
 */
const crypto = require('crypto');
const { get, run, now } = require('./db');

const VALID_DAYS = 14;
const PURGE_DAYS = 30;
const RESEND_MIN = 2; // minutos entre reenvíos

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Crea un enlace nuevo para la firma y devuelve el token «id.secreto» que va en el correo */
function newToken(sigId) {
  const secret = crypto.randomBytes(24).toString('base64url');
  run('UPDATE signatures SET confirm_token = ?, confirm_sent_at = ? WHERE id = ?', sha(secret), now(), sigId);
  return `${sigId}.${secret}`;
}

/** Busca la firma de un token. Devuelve { sig } o { error } */
function find(token) {
  const m = /^(\d{1,9})\.([A-Za-z0-9_-]{20,64})$/.exec(String(token || ''));
  if (!m) return { error: 'invalid' };
  const sig = get('SELECT * FROM signatures WHERE id = ?', Number(m[1]));
  if (!sig) return { error: 'invalid' };
  if (sig.confirmed_at) return { sig, already: true };
  if (!sig.confirm_token || sig.confirm_token.length !== 64) return { error: 'invalid' };
  const ok = crypto.timingSafeEqual(Buffer.from(sig.confirm_token), Buffer.from(sha(m[2])));
  if (!ok) return { error: 'invalid' };
  if (Date.now() - Date.parse(sig.confirm_sent_at || sig.created_at) > VALID_DAYS * 864e5) return { error: 'expired', sig };
  return { sig };
}

/** Confirma la firma (el enlace deja de servir) */
function confirm(sig, ipHash) {
  run('UPDATE signatures SET confirmed_at = ?, confirm_ip_hash = ?, confirm_token = NULL WHERE id = ? AND confirmed_at IS NULL', now(), ipHash || null, sig.id);
}

/** ¿Se puede reenviar ya el correo? (evita usar el formulario para mandar correos en bucle) */
const canResend = (sig) => !sig.confirm_sent_at || Date.now() - Date.parse(sig.confirm_sent_at) > RESEND_MIN * 60_000;

/** Envía (o reenvía) el correo de confirmación. Devuelve null si ha ido bien o el mensaje de error. */
async function sendMail(sig, item, confirmUrlBase, lang = 'es') {
  const mailer = require('./mailer');
  if (!mailer.configured()) return 'El correo del portal no está configurado.';
  const token = newToken(sig.id);
  const url = `${confirmUrlBase}/${token}`;
  const ca = lang === 'ca';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const first = esc(String(sig.name || '').split(' ')[0]);
  const html = ca
    ? `<p>Hola, ${first}:</p><p>Hem rebut la teva signatura a <strong>«${esc(item.title)}»</strong>.</p>
       <p>Perquè compti, confirma que l'has fet tu:</p>
       <p style="text-align:center;margin:26px 0"><a href="${url}" style="background:#1e7a45;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block">✔ Validar la meva signatura</a></p>
       <p style="font-size:13px;color:#666">L'enllaç caduca d'aquí a ${VALID_DAYS} dies. Si no has signat tu, ignora aquest correu: la signatura no comptarà i s'esborrarà.</p>`
    : `<p>Hola, ${first}:</p><p>Hemos recibido tu firma en <strong>«${esc(item.title)}»</strong>.</p>
       <p>Para que cuente, confirma que la has hecho tú:</p>
       <p style="text-align:center;margin:26px 0"><a href="${url}" style="background:#1e7a45;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block">✔ Validar mi firma</a></p>
       <p style="font-size:13px;color:#666">El enlace caduca en ${VALID_DAYS} días. Si no has firmado tú, ignora este correo: la firma no contará y se borrará.</p>`;
  try {
    await mailer.send({ to: sig.email, toName: sig.name, subject: ca ? `Confirma la teva signatura: ${item.title}` : `Confirma tu firma: ${item.title}`, html: mailer.layout(html) });
    return null;
  } catch (e) {
    console.error('Correo de confirmación de firma:', e.message);
    return 'No hemos podido enviar el correo de confirmación.';
  }
}

/** Borra las firmas que no se confirmaron en 30 días */
function sweep() {
  const r = run(`DELETE FROM signatures WHERE confirmed_at IS NULL AND created_at < ?`, new Date(Date.now() - PURGE_DAYS * 864e5).toISOString());
  if (r.changes) console.log(`Firmas sin confirmar borradas: ${r.changes}`);
}

module.exports = { newToken, find, confirm, canResend, sendMail, sweep, VALID_DAYS, PURGE_DAYS };
