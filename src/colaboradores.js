'use strict';
/*
 * Solicitudes de colaboración de negocios (patrocinio) desde la sección «Colaboradores» de la web.
 * La junta las revisa en el panel; al aceptarlas, el logotipo puede añadirse a la franja de colaboradores.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { db, get, all, run, now } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS collab_requests (
  id           INTEGER PRIMARY KEY,
  contact_name TEXT NOT NULL,
  business     TEXT NOT NULL,
  email        TEXT NOT NULL,
  phone        TEXT NOT NULL,
  address      TEXT NOT NULL,
  town         TEXT NOT NULL,
  postcode     TEXT NOT NULL,
  province     TEXT NOT NULL,
  logo         TEXT,               -- /media/colab-….png
  link         TEXT,               -- web o red social del negocio
  message      TEXT,
  status       TEXT NOT NULL DEFAULT 'nueva' CHECK (status IN ('nueva','contactada','aceptada','descartada')),
  admin_note   TEXT,
  ip_hash      TEXT,
  decided_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
`);

const STATUS = { nueva: 'Nueva', contactada: 'Contactada', aceptada: 'Aceptada (colabora)', descartada: 'Descartada' };
const LOGO_MAX = 300 * 1024; // 300 KB
const MAGIC = [
  { ext: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
];

/** Decodifica el logotipo enviado como data URL y comprueba que sea una imagen real (por su firma, no por lo que dice el navegador) */
function decodeLogo(dataUrl) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { error: 'El logotipo debe ser una imagen PNG, JPG o WebP.' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > LOGO_MAX) return { error: 'El logotipo ocupa demasiado (máximo 300 KB).' };
  const kind = MAGIC.find((k) => k.test(buf));
  if (!kind) return { error: 'El archivo del logotipo no es una imagen válida.' };
  return { buf, kind };
}

function read(body) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const v = {
    contact_name: s(body.contact_name, 120), business: s(body.business, 120), email: s(body.email, 200).toLowerCase(),
    phone: s(body.phone, 30), address: s(body.address, 200), town: s(body.town, 80), postcode: s(body.postcode, 10), province: s(body.province, 80),
    link: s(body.link, 300), message: s(body.message, 2000),
  };
  const errors = [];
  if (v.contact_name.length < 3) errors.push('Escribe tu nombre y apellidos.');
  if (v.business.length < 2) errors.push('Indica el nombre comercial del negocio.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) errors.push('El email no es válido.');
  if (v.phone.replace(/\D/g, '').length < 9) errors.push('Indica un teléfono de contacto.');
  if (v.address.length < 4) errors.push('Indica la dirección del negocio.');
  if (v.town.length < 2) errors.push('Indica la población.');
  if (!/^\d{5}$/.test(v.postcode)) errors.push('El código postal debe tener 5 cifras.');
  if (v.province.length < 2) errors.push('Indica la provincia.');
  if (v.link && !/^https?:\/\/[^\s"'<>]+\.[^\s"'<>]+$/i.test(v.link)) errors.push('El enlace del logotipo debe empezar por https:// (web, Instagram, Facebook…).');
  let logo = null;
  if (body.logo_data) {
    logo = decodeLogo(body.logo_data);
    if (logo.error) { errors.push(logo.error); logo = null; }
  }
  if (!body.accept) errors.push('Debes aceptar la política de privacidad y que te contactemos.');
  return { v, logo, errors };
}

function saveLogo(logo) {
  const dir = path.join(config.dataDir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const name = `colab-${crypto.randomBytes(8).toString('hex')}.${logo.kind.ext}`;
  fs.writeFileSync(path.join(dir, name), logo.buf);
  return '/media/' + name;
}

function create(v, logo, ipHash) {
  const url = logo ? saveLogo(logo) : null;
  const r = run(`INSERT INTO collab_requests (contact_name, business, email, phone, address, town, postcode, province, logo, link, message, ip_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.contact_name, v.business, v.email, v.phone, v.address, v.town, v.postcode, v.province,
  url, v.link || null, v.message || null, ipHash || null, now(), now());
  return Number(r.lastInsertRowid);
}

const newCount = () => get("SELECT COUNT(*) AS n FROM collab_requests WHERE status = 'nueva'").n;

/** Borra el logotipo guardado (si no se usa en la web) */
function removeLogo(url) {
  if (!url || !/^\/media\/colab-[a-f0-9]{16}\.(png|jpg|webp)$/.test(url)) return;
  const inUse = get('SELECT COUNT(*) AS n FROM settings WHERE value LIKE ?', '%' + url + '%').n;
  if (!inUse) fs.rm(path.join(config.dataDir, 'uploads', url.slice(7)), { force: true }, () => {});
}

/** Conservación: las solicitudes descartadas o sin respuesta se borran al año */
function sweep() {
  const limit = new Date(Date.now() - 365 * 86400_000).toISOString();
  const old = all("SELECT id, logo FROM collab_requests WHERE status IN ('nueva', 'contactada', 'descartada') AND updated_at < ?", limit);
  for (const r of old) { removeLogo(r.logo); run('DELETE FROM collab_requests WHERE id = ?', r.id); }
  if (old.length) console.log(`Colaboradores: ${old.length} solicitud(es) antigua(s) borrada(s).`);
}

module.exports = { STATUS, LOGO_MAX, read, create, newCount, removeLogo, sweep };
