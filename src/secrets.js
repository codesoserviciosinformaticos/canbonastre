'use strict';
/*
 * Cifrado de las credenciales de las pasarelas de pago (AES-256-GCM).
 *
 * La clave NO se guarda en la base de datos, para que una copia de portal.db no sirva para usar las pasarelas:
 *   - En producción, ponla en el .env del servidor: PAYMENTS_KEY=<texto largo aleatorio>
 *   - Si no está, se genera una vez en DATA_DIR/.payments.key (fichero aparte, solo legible por el usuario del servidor).
 * Si se pierde la clave, hay que volver a escribir las credenciales en el panel (Ajustes → Pasarelas de pago).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

let KEY = null;
function key() {
  if (KEY) return KEY;
  let raw = process.env.PAYMENTS_KEY;
  if (!raw) {
    const file = path.join(config.dataDir, '.payments.key');
    try {
      raw = fs.readFileSync(file, 'utf8').trim();
    } catch {
      raw = crypto.randomBytes(32).toString('base64');
      fs.writeFileSync(file, raw + '\n', { mode: 0o600 });
    }
  }
  KEY = crypto.createHash('sha256').update('pasarelas|' + raw).digest();
  return KEY;
}

function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj || {}), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

function decrypt(text) {
  if (!text) return {};
  const [v, iv, tag, data] = String(text).split(':');
  if (v !== 'v1') return {};
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
  } catch {
    return { __error: 'No se pueden leer las credenciales guardadas (¿ha cambiado PAYMENTS_KEY?). Vuelve a escribirlas.' };
  }
}

/** Para mostrar en el panel: solo el principio y el final del secreto */
function mask(v) {
  const s = String(v || '');
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return s.slice(0, Math.min(7, s.length - 4)) + '••••' + s.slice(-4);
}

module.exports = { encrypt, decrypt, mask };
