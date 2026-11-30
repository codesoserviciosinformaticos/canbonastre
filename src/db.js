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
  type        TEXT NOT NULL CHECK (type IN ('peticion','votacion','sugerencias','registro','socios')),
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

-- Socios: alta, cuota anual y evidencia del consentimiento de cobro recurrente.
-- NUNCA se guarda el número de tarjeta ni el CVV: los guarda la pasarela de pago
-- (tokenización). Aquí solo se guarda la referencia del token y datos no sensibles
-- (marca, últimos 4 dígitos, caducidad) para poder mostrarlos al socio.
CREATE TABLE IF NOT EXISTS members (
  id                       INTEGER PRIMARY KEY,
  user_id                  INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  member_number            INTEGER UNIQUE,
  status                   TEXT NOT NULL DEFAULT 'pendiente_pago'
                             CHECK (status IN ('pendiente_pago','activo','impagado','baja')),
  fee_cents                INTEGER NOT NULL,
  currency                 TEXT NOT NULL DEFAULT 'EUR',
  auto_renew               INTEGER NOT NULL DEFAULT 1,
  current_period_start     TEXT,
  current_period_end       TEXT,
  provider                 TEXT,
  provider_customer_id     TEXT,
  provider_subscription_id TEXT,
  checkout_token           TEXT,
  checkout_expires_at      TEXT,
  card_brand               TEXT,
  card_last4               TEXT,
  card_exp                 TEXT,
  consent_text             TEXT NOT NULL,
  consent_at               TEXT NOT NULL,
  consent_ip_hash          TEXT,
  cancelled_at             TEXT,
  notes                    TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id           INTEGER PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'EUR',
  status       TEXT NOT NULL CHECK (status IN ('pagado','fallido','reembolsado')),
  kind         TEXT NOT NULL DEFAULT 'alta' CHECK (kind IN ('alta','renovacion','manual')),
  provider     TEXT,
  provider_ref TEXT,
  period_start TEXT,
  period_end   TEXT,
  note         TEXT,
  created_by   INTEGER,
  created_at   TEXT NOT NULL,
  UNIQUE (provider, provider_ref)
);
CREATE INDEX IF NOT EXISTS payments_member ON payments(member_id);

CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  perms       TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL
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

// ---- Secciones de la web de la asociación (contenido editable desde el panel) ----
db.exec(`
CREATE TABLE IF NOT EXISTS pages (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  parent_id   INTEGER REFERENCES pages(id) ON DELETE SET NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT NOT NULL DEFAULT 'page' CHECK (kind IN ('page','link')),
  url         TEXT,                 -- kind=link: URL externa, ruta interna, 'socios' o 'space:<tipo>'
  summary     TEXT,
  content     TEXT,                 -- HTML ya saneado (src/html.js)
  hero_image  TEXT,
  in_menu     INTEGER NOT NULL DEFAULT 1,
  published   INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id, position);
`);

// ---- Migración: bases de datos creadas antes de los tipos "registro" y "socios" ----
// SQLite no permite cambiar un CHECK, así que se reconstruye la tabla (procedimiento oficial).
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'spaces'").get();
  if (row && !row.sql.includes("'socios'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      db.exec(row.sql.replace(/CREATE TABLE (IF NOT EXISTS )?"?spaces"?/i, 'CREATE TABLE spaces_new')
        .replace("'peticion','votacion','sugerencias'", "'peticion','votacion','sugerencias','registro','socios'"));
      db.exec('INSERT INTO spaces_new SELECT * FROM spaces; DROP TABLE spaces; ALTER TABLE spaces_new RENAME TO spaces;');
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

// ---- Migración: columnas nuevas en users ----
{
  const cols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  const add = (name, def) => { if (!cols.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def}`); };
  add('role_id', 'INTEGER REFERENCES roles(id) ON DELETE SET NULL');
  add('cadastral_ref', 'TEXT');
  add('household_size', 'INTEGER');
  add('age_confirmed_at', 'TEXT');
  add('privacy_accepted_at', 'TEXT');
  // Ubicación de la vivienda (mapa interno de la junta)
  add('lat', 'REAL');
  add('lng', 'REAL');
  add('geo_source', 'TEXT');   // catastro | cartociudad | manual
  add('geo_status', 'TEXT');   // ok | no_encontrado | fuera
  add('geo_at', 'TEXT');
  // Foto de perfil opcional (archivo en data/fotos; la de socio/a es la misma)
  add('photo', 'TEXT');
  // Un DNI/NIE = una cuenta (evita votar dos veces con cuentas distintas)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_dni ON users(dni) WHERE dni IS NOT NULL');
}

// ---- Pasarelas de pago configuradas desde el panel (credenciales cifradas: src/secrets.js) ----
db.exec(`
CREATE TABLE IF NOT EXISTS gateways (
  id           INTEGER PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('stripe','redsys')),
  name         TEXT NOT NULL,
  mode         TEXT NOT NULL DEFAULT 'test' CHECK (mode IN ('test','live')),
  enabled      INTEGER NOT NULL DEFAULT 1,
  credentials  TEXT,                  -- JSON cifrado con AES-256-GCM
  check_at     TEXT,
  check_ok     INTEGER,
  check_msg    TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
-- Pedidos enviados a una pasarela (Redsys necesita un nº de pedido propio para enlazar la notificación con el socio)
CREATE TABLE IF NOT EXISTS gateway_orders (
  id           INTEGER PRIMARY KEY,
  gateway_id   INTEGER NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
  order_ref    TEXT NOT NULL,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'alta',
  status       TEXT NOT NULL DEFAULT 'pendiente',
  response     TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (gateway_id, order_ref)
);
`);

// ---- Agenda de eventos y biblioteca de medios ----
db.exec(`
CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT,                 -- HTML saneado
  starts_at    TEXT NOT NULL,
  ends_at      TEXT,
  all_day      INTEGER NOT NULL DEFAULT 0,
  location     TEXT,
  image        TEXT,
  published    INTEGER NOT NULL DEFAULT 1,
  source_ref   TEXT UNIQUE,          -- origen al importar (evita duplicados)
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_start ON events(starts_at);
CREATE TABLE IF NOT EXISTS media (
  id           INTEGER PRIMARY KEY,
  url          TEXT NOT NULL UNIQUE, -- /media/… (subidas) o /static/img/web/… (importadas con la web)
  title        TEXT,
  mime         TEXT,
  size         INTEGER,
  source_url   TEXT UNIQUE,          -- origen al importar
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL
);
`);

// ---- Reservas del local social ----
db.exec(`
CREATE TABLE IF NOT EXISTS reservations (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  family      TEXT NOT NULL,
  email       TEXT NOT NULL,
  phone       TEXT NOT NULL,
  date        TEXT NOT NULL,       -- AAAA-MM-DD (hora local)
  start_time  TEXT NOT NULL,       -- HH:MM
  end_time    TEXT NOT NULL,
  people      INTEGER NOT NULL,
  reason      TEXT,
  comment     TEXT,
  status      TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada','cancelada')),
  admin_note  TEXT,
  decided_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at  TEXT,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reservations_date ON reservations(date, status);
`);
// Socio/a (25 € de limpieza) o no socio/a (60 € de alquiler)
{ const rc = new Set(db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name)); if (!rc.has('is_member')) db.exec('ALTER TABLE reservations ADD COLUMN is_member INTEGER NOT NULL DEFAULT 1'); }

// ---- Migración: secciones de la web compuestas por bloques ----
{
  const cols = new Set(db.prepare('PRAGMA table_info(pages)').all().map((c) => c.name));
  if (!cols.has('blocks')) db.exec('ALTER TABLE pages ADD COLUMN blocks TEXT'); // JSON validado (src/blocks.js)
  const evCols = new Set(db.prepare('PRAGMA table_info(events)').all().map((c) => c.name));
  if (!evCols.has('map_url')) db.exec('ALTER TABLE events ADD COLUMN map_url TEXT'); // enlace de Google Maps del lugar
  // Versión en catalán (si falta, se muestra la de castellano)
  for (const c of ['title_ca', 'description_ca', 'location_ca']) if (!evCols.has(c)) db.exec(`ALTER TABLE events ADD COLUMN ${c} TEXT`);
  // Precio para socios y para vecinos (NULL = no se indica; 0 = gratis)
  for (const c of ['price_member_cents', 'price_neighbor_cents']) if (!evCols.has(c)) db.exec(`ALTER TABLE events ADD COLUMN ${c} INTEGER`);
  const addCols = (table, cols) => { const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)); for (const c of cols) if (!have.has(c)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} TEXT`); };
  addCols('users', ['nationality']);              // nacionalidad (se usa para autorrellenar las firmas)
  addCols('spaces', ['title_ca', 'description_ca']);
  addCols('items', ['title_ca', 'summary_ca', 'body_ca']);
  addCols('options', ['label_ca']);
  const pgCols = new Set(db.prepare('PRAGMA table_info(pages)').all().map((c) => c.name));
  for (const c of ['title_ca', 'summary_ca', 'content_ca', 'blocks_ca', 'url_ca', 'lead', 'lead_ca']) if (!pgCols.has(c)) db.exec(`ALTER TABLE pages ADD COLUMN ${c} TEXT`);
  // Partes automáticas de la página que se pueden ocultar: tarjetas de subsecciones y columna lateral (socio, contacto)
  for (const c of ['show_children', 'show_aside']) if (!pgCols.has(c)) db.exec(`ALTER TABLE pages ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 1`);
  // Diseño de la cabecera de la página (editor visual): alineación, capa, tipografías, efectos… (JSON validado)
  if (!pgCols.has('head_style')) db.exec('ALTER TABLE pages ADD COLUMN head_style TEXT');
}

// ---- Migración: datos de firma para peticiones con validez ante la administración ----
{
  const cols = new Set(db.prepare('PRAGMA table_info(signatures)').all().map((c) => c.name));
  const add = (name, def) => { if (!cols.has(name)) db.exec(`ALTER TABLE signatures ADD COLUMN ${name} ${def}`); };
  add('nationality', 'TEXT');
  add('birth_date', 'TEXT');          // solo en iniciativas ciudadanas (comprobar la edad mínima)
  add('declared_at', 'TEXT');         // declaración responsable de empadronamiento y derecho de participación
  add('paper_signed_at', 'TEXT');     // la junta registra que ha firmado a mano el pliego
  add('paper_signed_by', 'INTEGER');
  add('anonymized_at', 'TEXT');       // fin del plazo de conservación
  add('signature_png', 'TEXT');
  // Confirmación por correo: solo cuentan las firmas confirmadas. Las anteriores a esta función se dan por confirmadas.
  if (!cols.has('confirmed_at')) { add('confirmed_at', 'TEXT'); db.exec('UPDATE signatures SET confirmed_at = created_at WHERE confirmed_at IS NULL'); }
  add('confirm_token', 'TEXT');     // SHA-256 del enlace enviado (el enlace en sí no se guarda)
  add('confirm_sent_at', 'TEXT');
  add('confirm_ip_hash', 'TEXT');       // firma dibujada en pantalla (PNG en base64), si la recogida la pide
}

// ---- Roles de la junta con acceso por apartados ----
// users.role: 'admin' (acceso total), 'gestor' (acceso según users.role_id → roles.perms), 'vecino' (sin panel)
const PERMS = {
  votos: 'Votaciones',
  sugerencias: 'Sugerencias',
  firmas: 'Firmas',
  espacios: 'Espacios y subdominios',
  vecinos: 'Vecinos',
  socios: 'Socios y cuotas',
  ajustes: 'Ajustes generales',
  actividad: 'Registro de actividad',
  web: 'Web y secciones',
  reservas: 'Reservas del local social',
  felino: 'Can Bonastre Felino (donaciones)',
  contabilidad: 'Contabilidad, donaciones y datos fiscales',
};
if (!db.prepare('SELECT id FROM roles LIMIT 1').get()) {
  const t = new Date().toISOString();
  const ins = db.prepare('INSERT INTO roles (name, description, perms, created_at) VALUES (?, ?, ?, ?)');
  const junta = ins.run('Junta', 'Gestiona la participación, vecinos y socios', JSON.stringify(['votos', 'sugerencias', 'firmas', 'espacios', 'vecinos', 'socios']), t);
  ins.run('Gestor de votaciones', 'Solo votaciones', JSON.stringify(['votos']), t);
  ins.run('Atención a vecinos', 'Sugerencias y vecinos', JSON.stringify(['sugerencias', 'vecinos']), t);
  ins.run('Tesorería', 'Socios y cuotas', JSON.stringify(['socios']), t);
  // Los antiguos "gestores" pasan al rol Junta
  db.prepare("UPDATE users SET role_id = ? WHERE role = 'gestor' AND role_id IS NULL").run(junta.lastInsertRowid);
}

const clean = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

function get(sql, ...params) { return db.prepare(sql).get(...clean(params)); }
function all(sql, ...params) { return db.prepare(sql).all(...clean(params)); }
function run(sql, ...params) { return db.prepare(sql).run(...clean(params)); }

// Transacción; dentro de otra se usa un punto de guardado (así se pueden anidar)
let txDepth = 0;
function tx(fn) {
  const inner = txDepth > 0;
  const sp = 'sp' + txDepth;
  db.exec(inner ? `SAVEPOINT ${sp}` : 'BEGIN IMMEDIATE');
  txDepth++;
  try {
    const r = fn();
    txDepth--;
    db.exec(inner ? `RELEASE ${sp}` : 'COMMIT');
    return r;
  } catch (e) {
    txDepth--;
    db.exec(inner ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
    throw e;
  }
}

const now = () => new Date().toISOString();

// ---- Ajustes ----
const DEFAULT_SETTINGS = {
  site_name: 'AAVV Can Bonastre',
  site_tagline: 'Portal de participación vecinal',
  main_site_url: 'https://canbonastre.org/',
  contact_email: 'info@canbonastre.org',
  local_town: 'Piera',          // población de las altas (se rellena sola)
  local_postcode: '08784',      // código postal de Can Bonastre
  notify_email: '',             // a quién avisar de las altas nuevas (vacío = email de contacto)
  auto_approve: '1', // vecinos y socios quedan validados al registrarse (la junta puede bloquear después)
  // Datos legales de la asociación (aviso legal LSSI y responsable del tratamiento RGPD)
  legal_name: 'Associació de Veïns Can Bonastre',
  legal_nif: 'G62453774',
  legal_address: 'Carrer de la Associació, 12 (Urb. Can Bonastre), 08784 Piera (Barcelona), España',
  legal_registry: '',
  privacy_text: '', // texto adicional opcional que se añade a la política de privacidad
  // Cuota de socio
  fee_cents: '2500', // 25 € al año
  payment_provider: config.isLocal ? 'simulada' : 'manual',
  payment_manual_instructions:
    'Tu alta queda pendiente de pago. Puedes pagar la cuota en efectivo a cualquier miembro de la junta o por transferencia ' +
    '(indica tu nombre y DNI en el concepto). La junta activará tu condición de socio/a al recibir el pago.',
  membership_grace_days: '15',
  vote_electorate_default: 'vecinos',
  statutes_url: '',
  // Web de la asociación integrada en el portal
  default_view: 'web',          // 'web' (web completa + participación) o 'portal' (solo portal vecinal)
  contact_phone: '93 135 54 50',
  facebook_url: 'https://www.facebook.com/groups/305111366871811',
  whatsapp_url: 'https://chat.whatsapp.com/ERjqHswnBerHcSfzO05I0o',          // grupo de WhatsApp de la urbanización (público)
  whatsapp_felino_url: 'https://chat.whatsapp.com/LvTAJsxhrmRDGasnnu9fzx',   // grupo de los gatos (Can Bonastre Felino)
  whatsapp_socios_url: 'https://chat.whatsapp.com/GqrlIZ4uIzm7NinVGuxycP',   // grupo exclusivo de socios: solo se muestra a socios al corriente
  web_home: '',                 // JSON: carrusel, destacado y colaboradores de la portada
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

// ---- Primera carga del contenido de la web (importado de canbonastre.org: src/web-seed.json) ----
if (!get('SELECT id FROM pages LIMIT 1')) {
  let seed = null;
  try { seed = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'web-seed.json'), 'utf8')); } catch { /* sin semilla */ }
  if (seed) {
    tx(() => {
      const t = now();
      const ids = {};
      for (const p of seed.pages) {
        const r = run(`INSERT INTO pages (slug, title, parent_id, position, kind, url, summary, content, hero_image, in_menu, published, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        p.slug, p.title, p.parent ? ids[p.parent] : null, p.position, p.kind, p.url || null, p.summary || null,
        p.content || null, p.hero_image || null, p.in_menu ? 1 : 0, t);
        ids[p.slug] = Number(r.lastInsertRowid);
      }
      if (!get("SELECT value FROM settings WHERE key = 'web_home'")) setSetting('web_home', JSON.stringify(seed.home));
    });
  }
}

function audit(user, action, detail) {
  run('INSERT INTO audit (user_id, user_name, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    user ? user.id : null, user ? user.name : null, action, detail || null, now());
}

module.exports = { db, get, all, run, tx, now, getSetting, setSetting, allSettings, audit, SECRET, PERMS };
