'use strict';
/**
 * Recuperar la contraseña por correo: enlace de un solo uso que caduca en 1 hora.
 * En la base de datos solo se guarda el resumen (sha256) del enlace, nunca el enlace en sí.
 */
const crypto = require('crypto');
const { db, get, run, now, getSetting } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  created_at TEXT NOT NULL
)`);

const HORAS = 1;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

/** Crea el enlace (anula los anteriores del mismo usuario) y devuelve el token en claro */
function crear(userId) {
  run('DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?', userId, now());
  const token = crypto.randomBytes(32).toString('base64url');
  run('INSERT INTO password_resets (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', sha(token), userId, new Date(Date.now() + HORAS * 3600_000).toISOString(), now());
  return token;
}

/** Usuario del enlace si sigue siendo válido */
function comprobar(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const r = get(`SELECT pr.id AS reset_id, u.* FROM password_resets pr JOIN users u ON u.id = pr.user_id
                 WHERE pr.id = ? AND pr.used_at IS NULL AND pr.expires_at > ?`, sha(token), now());
  if (!r || r.status === 'bloqueado') return null;
  return r;
}

const gastar = (resetId, userId) => {
  run('UPDATE password_resets SET used_at = ? WHERE id = ?', now(), resetId);
  run('DELETE FROM password_resets WHERE user_id = ? AND id <> ?', userId, resetId);
};

/** Envía el correo con el enlace */
async function enviar(user, token) {
  const mailer = require('./mailer');
  const B = require('./brand').current();
  const url = mailer.publicBase() + '/recuperar/' + token;
  const nombre = String(user.name || '').split(' ')[0];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<p>Hola${nombre ? ' ' + esc(nombre) : ''}:</p>
<p>Hemos recibido una petición para cambiar la contraseña de tu cuenta del portal vecinal.</p>
<p style="margin:24px 0"><a href="${url}" style="background:${B.primary};color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:700;display:inline-block">Elegir una contraseña nueva</a></p>
<p style="font-size:13px;color:#666">El enlace sirve una sola vez y caduca en ${HORAS === 1 ? '1 hora' : HORAS + ' horas'}. Si no lo has pedido tú, ignora este correo: tu contraseña no cambia.</p>
<p style="font-size:12px;color:#888;word-break:break-all">Si el botón no funciona, copia esta dirección en el navegador:<br>${url}</p>`;
  await mailer.send({
    to: user.email, toName: user.name, subject: 'Cambiar la contraseña · ' + (getSetting('legal_name') || 'Portal vecinal'),
    html: mailer.layout(html, { siteUrl: mailer.publicBase() }),
    text: `Hola${nombre ? ' ' + nombre : ''}:\n\nPara elegir una contraseña nueva abre este enlace (sirve una vez y caduca en 1 hora):\n${url}\n\nSi no lo has pedido tú, ignora este correo.`,
  });
}

module.exports = { crear, comprobar, gastar, enviar, HORAS };
