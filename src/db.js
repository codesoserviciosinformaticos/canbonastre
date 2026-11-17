'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, 'portal.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  phone         TEXT,
  address       TEXT,
  dni           TEXT,
  role          TEXT NOT NULL DEFAULT 'vecino' CHECK (role IN ('admin','gestor','vecino')),
  status        TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','activo','bloqueado')),
  notes         TEXT,
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS spaces (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  type        TEXT NOT NULL CHECK (type IN ('peticion','votacion','sugerencias')),
  title       TEXT NOT NULL,
  description TEXT,
  color       TEXT NOT NULL DEFAULT '#1f6f5c',
  status      TEXT NOT NULL DEFAULT 'borrador' CHECK (status IN ('borrador','activo','archivado')),
  access      TEXT NOT NULL DEFAULT 'publico' CHECK (access IN ('publico','vecinos')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY,
  space_id   INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  summary    TEXT,
  body       TEXT,
  status     TEXT NOT NULL DEFAULT 'borrador' CHECK (status IN ('borrador','abierto','cerrado')),
  opens_at   TEXT,
  closes_at  TEXT,
  config     TEXT NOT NULL DEFAULT '{}',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS items_space ON items(space_id);

-- Opciones de una votación. "votes" es un contador: el voto es secreto y
-- nunca se guarda qué ha votado cada vecino, solo QUE ha votado (ballots).
CREATE TABLE IF NOT EXISTS options (
  id      INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  label   TEXT NOT NULL,
  sort    INTEGER NOT NULL DEFAULT 0,
  votes   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS options_item ON options(item_id);

CREATE TABLE IF NOT EXISTS ballots (
  id         INTEGER PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name  TEXT,
  user_email TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (item_id, user_id)
);

CREATE TABLE IF NOT EXISTS signatures (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL COLLATE NOCASE,
  dni         TEXT,
  address     TEXT,
  comment     TEXT,
  public_name INTEGER NOT NULL DEFAULT 0,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL,
  UNIQUE (item_id, email)
);

CREATE TABLE IF NOT EXISTS suggestions (
  id         INTEGER PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name       TEXT,
  email      TEXT,
  subject    TEXT,
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'nueva' CHECK (status IN ('nueva','en_revision','respondida','archivada')),
  reply      TEXT,
  replied_at TEXT,
  ip_hash    TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER,
  user_name  TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  created_at TEXT NOT NULL
);
`);

const clean = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

function get(sql, ...params) { return db.prepare(sql).get(...clean(params)); }
function all(sql, ...params) { return db.prepare(sql).all(...clean(params)); }
function run(sql, ...params) { return db.prepare(sql).run(...clean(params)); }

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const now = () => new Date().toISOString();

// ---- Ajustes ----
const DEFAULT_SETTINGS = {
  site_name: 'AAVV Can Bonastre',
  site_tagline: 'Portal de participación vecinal',
  main_site_url: 'https://canbonastre.org/',
  contact_email: '',
  auto_approve: '0',
  privacy_text:
    'Responsable: Asociación de Vecinos de Can Bonastre. Finalidad: gestionar tu participación (firmas, votaciones y sugerencias) en las iniciativas de la asociación. ' +
    'Legitimación: tu consentimiento. Tus datos no se ceden a terceros salvo obligación legal o cuando una recogida de firmas se presente ante la administración correspondiente. ' +
    'Puedes ejercer tus derechos de acceso, rectificación y supresión escribiendo a la junta de la asociación.',
};

function getSetting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : DEFAULT_SETTINGS[key];
}
function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
function allSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}

// Secreto interno (para hashes de IP). Se genera una vez y se guarda.
let secret = get("SELECT value FROM settings WHERE key = 'secret'");
if (!secret) {
  setSetting('secret', crypto.randomBytes(32).toString('hex'));
}
const SECRET = getSetting('secret');

function audit(user, action, detail) {
  run('INSERT INTO audit (user_id, user_name, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    user ? user.id : null, user ? user.name : null, action, detail || null, now());
}

module.exports = { db, get, all, run, tx, now, getSetting, setSetting, allSettings, audit, SECRET };
