'use strict';
/*
 * Envío de correo por SMTP sin dependencias externas (Gmail, Outlook, el correo del hosting…).
 *  - Configuración en Panel → Ajustes → Correo. La contraseña se guarda cifrada (src/secrets.js).
 *  - SSL directo (puerto 465) o STARTTLS (puerto 587). Autenticación AUTH PLAIN o LOGIN.
 *  - Los envíos masivos (avisos de eventos) pasan por una cola: se mandan de uno en uno, poco a poco,
 *    para no saturar el servidor de correo, y quedan registrados.
 *  - Cada aviso lleva un enlace para darse de baja de los avisos (art. 21 LSSI-CE).
 */
const net = require('net');
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');
const { db, get, all, run, now, getSetting, setSetting } = require('./db');
const secrets = require('./secrets');

db.exec(`
CREATE TABLE IF NOT EXISTS mail_campaigns (
  id          INTEGER PRIMARY KEY,
  subject     TEXT NOT NULL,
  html        TEXT NOT NULL,
  audience    TEXT NOT NULL,                 -- socios | vecinos
  event_id    INTEGER,
  total       INTEGER NOT NULL DEFAULT 0,
  sent        INTEGER NOT NULL DEFAULT 0,
  failed      INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'en_cola', -- en_cola | enviando | terminada
  created_by  INTEGER,
  created_at  TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS mail_queue (
  id          INTEGER PRIMARY KEY,
  campaign_id INTEGER NOT NULL REFERENCES mail_campaigns(id) ON DELETE CASCADE,
  user_id     INTEGER,
  email       TEXT NOT NULL,
  name        TEXT,
  status      TEXT NOT NULL DEFAULT 'pendiente', -- pendiente | enviado | error
  error       TEXT,
  tries       INTEGER NOT NULL DEFAULT 0,
  sent_at     TEXT
);
CREATE INDEX IF NOT EXISTS mail_queue_pending ON mail_queue(status, id);
`);
// Baja de los avisos por correo
const ucols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
if (!ucols.has('mail_optout')) db.exec('ALTER TABLE users ADD COLUMN mail_optout INTEGER NOT NULL DEFAULT 0');

// ---------- Configuración ----------
function config() {
  let pass = '';
  try { pass = getSetting('smtp_pass_enc') ? secrets.decrypt(getSetting('smtp_pass_enc')).pass || '' : ''; } catch { pass = ''; }
  return {
    host: getSetting('smtp_host') || '', port: parseInt(getSetting('smtp_port') || '587', 10) || 587,
    secure: getSetting('smtp_secure') || 'starttls', // ssl | starttls | none
    user: getSetting('smtp_user') || '', pass, from: getSetting('smtp_from') || getSetting('contact_email') || '',
    fromName: getSetting('smtp_from_name') || getSetting('legal_name') || 'Asociación',
  };
}
const configured = () => { const c = config(); return !!(c.host && c.from); };
function saveConfig(b) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const host = s(b.smtp_host, 200);
  if (host && !/^[a-z0-9.-]+$/i.test(host)) throw new Error('El servidor SMTP no es válido.');
  const from = s(b.smtp_from, 200);
  if (from && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(from)) throw new Error('El remitente debe ser una dirección de correo.');
  setSetting('smtp_host', host);
  setSetting('smtp_port', String(Math.min(65535, Math.max(1, parseInt(b.smtp_port, 10) || 587))));
  setSetting('smtp_secure', ['ssl', 'starttls', 'none'].includes(b.smtp_secure) ? b.smtp_secure : 'starttls');
  setSetting('smtp_user', s(b.smtp_user, 200));
  setSetting('smtp_from', from);
  setSetting('smtp_from_name', s(b.smtp_from_name, 120));
  if (b.smtp_pass) setSetting('smtp_pass_enc', secrets.encrypt({ pass: String(b.smtp_pass).slice(0, 300) }));
}

// ---------- SMTP ----------
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const wrap76 = (s) => s.replace(/(.{76})/g, '$1\r\n');

function buildMessage({ from, fromName, to, toName, subject, html, text, listUnsubscribe }) {
  const boundary = 'b' + crypto.randomBytes(12).toString('hex');
  const domain = from.split('@')[1] || 'localhost';
  const headers = [
    `From: ${encWord(fromName)} <${from}>`, `To: ${toName ? encWord(toName) + ' ' : ''}<${to}>`, `Subject: ${encWord(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${crypto.randomBytes(10).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  if (listUnsubscribe) headers.push(`List-Unsubscribe: <${listUnsubscribe}>`);
  const part = (type, body) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(body))].join('\r\n');
  return [...headers, '', part('text/plain', text || html.replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n')), part('text/html', html), `--${boundary}--`, ''].join('\r\n');
}

/** Envía un correo. Devuelve una promesa; rechaza con el error del servidor. */
function send(msg, cfg = config()) {
  return new Promise((resolve, reject) => {
    if (!cfg.host || !cfg.from) return reject(new Error('El correo no está configurado (Ajustes → Correo).'));
    const data = buildMessage({ ...msg, from: cfg.from, fromName: cfg.fromName });
    let sock = cfg.secure === 'ssl' ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host }) : net.connect({ host: cfg.host, port: cfg.port });
    sock.setTimeout(30_000);
    let buf = ''; let step = 'greet'; let done = false;
    const fail = (e) => { if (done) return; done = true; try { sock.destroy(); } catch { /* */ } reject(e instanceof Error ? e : new Error(String(e))); };
    const write = (line) => sock.write(line + '\r\n');
    const ehlo = () => { step = 'ehlo'; write('EHLO ' + (os.hostname().replace(/[^a-z0-9.-]/gi, '') || 'portal')); };
    const auth = () => {
      if (!cfg.user) return mailFrom();
      step = 'auth'; write('AUTH PLAIN ' + b64(`\0${cfg.user}\0${cfg.pass}`));
    };
    const mailFrom = () => { step = 'from'; write(`MAIL FROM:<${cfg.from}>`); };
    let ehloText = '';
    const onReply = (code, text) => {
      const ok = code >= 200 && code < 400;
      switch (step) {
        case 'greet': if (code !== 220) return fail(new Error('Servidor: ' + text)); return ehlo();
        case 'ehlo':
          if (!ok) return fail(new Error('EHLO: ' + text));
          ehloText = text;
          if (cfg.secure === 'starttls' && !(sock instanceof tls.TLSSocket)) {
            if (!/STARTTLS/i.test(ehloText)) return fail(new Error('El servidor no admite STARTTLS: usa SSL (465) o revisa el puerto.'));
            step = 'starttls'; return write('STARTTLS');
          }
          return auth();
        case 'starttls': {
          if (code !== 220) return fail(new Error('STARTTLS: ' + text));
          sock.removeAllListeners('data');
          const plain = sock;
          sock = tls.connect({ socket: plain, servername: cfg.host }, () => { ehlo(); });
          sock.setTimeout(30_000);
          sock.on('data', onData); sock.on('error', fail); sock.on('timeout', () => fail(new Error('Tiempo de espera agotado')));
          return;
        }
        case 'auth': if (code !== 235) return fail(new Error('Usuario o contraseña del correo incorrectos (' + text + ')')); return mailFrom();
        case 'from': if (!ok) return fail(new Error('Remitente rechazado: ' + text)); step = 'rcpt'; return write(`RCPT TO:<${msg.to}>`);
        case 'rcpt': if (!ok) return fail(new Error('Destinatario rechazado: ' + text)); step = 'data'; return write('DATA');
        case 'data': if (code !== 354) return fail(new Error('DATA: ' + text)); step = 'body';
          return sock.write(data.replace(/^\./gm, '..') + '\r\n.\r\n');
        case 'body': if (!ok) return fail(new Error('Mensaje rechazado: ' + text)); step = 'quit'; done = true; write('QUIT'); resolve(true); return sock.end();
        default:
      }
    };
    let lines = [];
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        lines.push(line);
        if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) { const code = parseInt(line.slice(0, 3), 10); const text = lines.join(' '); lines = []; onReply(code, text); }
      }
    };
    sock.on('data', onData);
    sock.on('error', fail);
    sock.on('timeout', () => fail(new Error('Tiempo de espera agotado al conectar con el servidor de correo')));
  });
}

// Dirección pública de la web para los enlaces de los correos (Ajustes → Correo, o la del servidor)
function publicBase() {
  const c = require('./config');
  return (getSetting('public_base_url') || process.env.PUBLIC_URL || `${c.scheme}://${c.portalHost}${c.portSuffix}`).replace(/\/$/, '');
}

// ---------- Avisos a socios o vecinos ----------
const AUDIENCES = { socios: 'Socios y socias al corriente', vecinos: 'Todos los vecinos y vecinas registrados' };
function recipients(audience) {
  if (audience === 'socios') {
    return all(`SELECT u.id, u.email, u.name FROM members m JOIN users u ON u.id = m.user_id
      WHERE m.status = 'activo' AND m.current_period_end > ? AND u.status = 'activo' AND u.mail_optout = 0`, new Date().toISOString());
  }
  return all("SELECT id, email, name FROM users WHERE status = 'activo' AND mail_optout = 0");
}
const optoutToken = (userId) => crypto.createHmac('sha256', require('./db').SECRET).update('optout:' + userId).digest('hex').slice(0, 32);

/** Pone en la cola un aviso para una audiencia. Devuelve el id de la campaña. */
function queueCampaign({ subject, html, audience, eventId, createdBy }) {
  const list = recipients(audience);
  const r = run('INSERT INTO mail_campaigns (subject, html, audience, event_id, total, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    subject, html, audience, eventId || null, list.length, createdBy || null, now());
  const id = Number(r.lastInsertRowid);
  for (const u of list) run('INSERT INTO mail_queue (campaign_id, user_id, email, name) VALUES (?, ?, ?, ?)', id, u.id, u.email, u.name);
  kick();
  return { id, total: list.length };
}

/** Plantilla común de los correos */
function layout(html, { unsubscribeUrl, siteUrl } = {}) {
  const B = require('./brand').current();
  const name = getSetting('legal_name') || 'Associació de Veïns Can Bonastre';
  return `<!doctype html><html><body style="margin:0;background:#f4f1ec;font-family:Segoe UI,Arial,sans-serif;color:#222">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="background:${B.primary};color:#fff;padding:16px 24px;font-size:18px;font-weight:700">${name}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.6">${html}</td></tr>
<tr><td style="padding:14px 24px;background:#faf7f2;font-size:12px;color:#777">Recibes este aviso porque estás registrado/a en el portal vecinal de Can Bonastre${siteUrl ? ` (<a href="${siteUrl}" style="color:${B.primary}">${siteUrl.replace(/^https?:\/\//, '')}</a>)` : ''}.
${unsubscribeUrl ? `<br><a href="${unsubscribeUrl}" style="color:#777">No quiero recibir más avisos por correo</a>.` : ''}</td></tr>
</table></td></tr></table></body></html>`;
}

// ---------- Envío de la cola, de uno en uno ----------
let busy = false; let timer = null;
function kick() { if (!timer) timer = setTimeout(() => { timer = null; drain().catch((e) => console.error('Cola de correo', e.message)); }, 500); }
async function drain() {
  if (busy) return;
  busy = true;
  try {
    const cfg = config();
    if (!cfg.host) return;
    const base = publicBase();
    for (let i = 0; i < 40; i++) { // tanda de 40; la siguiente, en el próximo ciclo
      const q = get("SELECT q.*, c.subject, c.html FROM mail_queue q JOIN mail_campaigns c ON c.id = q.campaign_id WHERE q.status = 'pendiente' AND q.tries < 3 ORDER BY q.id LIMIT 1");
      if (!q) break;
      run("UPDATE mail_campaigns SET status = 'enviando' WHERE id = ? AND status = 'en_cola'", q.campaign_id);
      const unsub = q.user_id && base ? `${base}/avisos/baja/${q.user_id}/${optoutToken(q.user_id)}` : null;
      const html = layout(q.html.replace(/\{nombre\}/g, String(q.name || '').split(' ')[0] || ''), { unsubscribeUrl: unsub, siteUrl: base || null });
      try {
        await send({ to: q.email, toName: q.name, subject: q.subject, html, listUnsubscribe: unsub }, cfg);
        run("UPDATE mail_queue SET status = 'enviado', sent_at = ?, tries = tries + 1 WHERE id = ?", now(), q.id);
        run('UPDATE mail_campaigns SET sent = sent + 1 WHERE id = ?', q.campaign_id);
      } catch (e) {
        const tries = q.tries + 1;
        run('UPDATE mail_queue SET tries = ?, error = ?, status = ? WHERE id = ?', tries, String(e.message).slice(0, 300), tries >= 3 ? 'error' : 'pendiente', q.id);
        if (tries >= 3) run('UPDATE mail_campaigns SET failed = failed + 1 WHERE id = ?', q.campaign_id);
        if (/no está configurado|incorrectos|STARTTLS|conectar/i.test(e.message)) break; // fallo de configuración: no seguir insistiendo
      }
      await new Promise((r) => setTimeout(r, 1500)); // ritmo pausado
    }
    for (const c of all("SELECT id FROM mail_campaigns WHERE status != 'terminada'")) {
      if (!get("SELECT id FROM mail_queue WHERE campaign_id = ? AND status = 'pendiente' AND tries < 3 LIMIT 1", c.id)) run("UPDATE mail_campaigns SET status = 'terminada', finished_at = ? WHERE id = ?", now(), c.id);
    }
  } finally { busy = false; }
}
setInterval(() => drain().catch(() => {}), 60_000).unref();

module.exports = { publicBase, config, configured, saveConfig, send, AUDIENCES, recipients, queueCampaign, layout, optoutToken, drain };
