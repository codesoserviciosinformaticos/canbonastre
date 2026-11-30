'use strict';
/*
 * Foto de perfil (opcional) de vecinos y socios. La foto es de la persona: la de socio/a es la misma que la de vecino/a.
 *  - Se guarda fuera de la carpeta pública (data/fotos) y solo la ven la propia persona y la junta con permiso
 *    de Vecinos o Socios (ruta /foto/:archivo).
 *  - El navegador la recorta a 400×400 antes de enviarla; aquí se comprueba que es una imagen real por su firma.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { get, run } = require('./db');

const DIR = path.join(config.dataDir, 'fotos');
const MAX = 400 * 1024;
const MAGIC = [
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'png', mime: 'image/png', test: (b) => b.length > 8 && b.toString('latin1', 1, 4) === 'PNG' },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];
const NAME_RE = /^u\d+-[a-f0-9]{16}\.(jpg|png|webp)$/;

/** Decodifica la foto (data URL). Devuelve { buf, kind } o { error } */
function decode(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'La foto debe ser una imagen JPG, PNG o WebP.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX) return { error: 'La foto ocupa demasiado (máximo 400 KB).' };
  const kind = MAGIC.find((k) => k.test(buf));
  if (!kind) return { error: 'El archivo no es una imagen válida.' };
  return { buf, kind };
}

/** Guarda la foto de un usuario (sustituye la anterior). Devuelve null o el mensaje de error. */
function save(userId, dataUrl) {
  const d = decode(dataUrl);
  if (d.error) return d.error;
  fs.mkdirSync(DIR, { recursive: true });
  const name = `u${userId}-${crypto.randomBytes(8).toString('hex')}.${d.kind.ext}`;
  fs.writeFileSync(path.join(DIR, name), d.buf);
  const old = get('SELECT photo FROM users WHERE id = ?', userId);
  run('UPDATE users SET photo = ? WHERE id = ?', name, userId);
  if (old && old.photo && NAME_RE.test(old.photo)) fs.rm(path.join(DIR, old.photo), { force: true }, () => {});
  return null;
}

/** Quita la foto de un usuario */
function remove(userId) {
  const old = get('SELECT photo FROM users WHERE id = ?', userId);
  run('UPDATE users SET photo = NULL WHERE id = ?', userId);
  if (old && old.photo && NAME_RE.test(old.photo)) fs.rm(path.join(DIR, old.photo), { force: true }, () => {});
}

/** URL de la foto (o null) */
const url = (u) => (u && u.photo && NAME_RE.test(u.photo) ? '/foto/' + u.photo : null);

/** Sirve una foto: solo a su dueño/a y a la junta con permiso de Vecinos o Socios */
function serve(req, res) {
  const file = String(req.params.file || '');
  if (!NAME_RE.test(file)) return res.status(404).end();
  const owner = get('SELECT id FROM users WHERE photo = ?', file);
  const { can } = require('./auth');
  const u = req.user;
  if (!owner || !u || (u.id !== owner.id && !can(u, 'vecinos') && !can(u, 'socios'))) return res.status(404).end();
  const kind = MAGIC.find((k) => file.endsWith('.' + k.ext));
  res.setHeader('Content-Type', kind.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(path.join(DIR, file)).on('error', () => res.status(404).end()).pipe(res);
}

module.exports = { decode, save, remove, url, serve, DIR };
