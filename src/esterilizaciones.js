'use strict';
/*
 * Can Bonastre Felino → Esterilizaciones: cada gato esterilizado, de qué colonia, cuándo, dónde y cuánto costó, con su factura.
 *  - Si se marca, suma el gato a los esterilizados de su colonia (y lo resta si se borra el registro).
 *  - Si tiene coste y se marca, anota el gasto en Contabilidad (categoría «Can Bonastre Felino: veterinario y comida»)
 *    con la misma factura como justificante. Respeta los periodos cerrados de la contabilidad.
 *  - Las facturas se guardan fuera de la carpeta pública (data/justificantes), como el resto de justificantes.
 */
const { db, get, all, run, tx, now } = require('./db');
const A = require('./accounting');
require('./colonias');

db.exec(`
CREATE TABLE IF NOT EXISTS sterilizations (
  id           INTEGER PRIMARY KEY,
  colony_id    INTEGER REFERENCES colonies(id) ON DELETE SET NULL,
  colony_name  TEXT,                         -- nombre de la colonia al registrarla (por si luego se borra)
  cat_name     TEXT NOT NULL,
  sex          TEXT NOT NULL CHECK (sex IN ('m','f')),
  date         TEXT NOT NULL,                -- AAAA-MM-DD
  clinic       TEXT,                         -- clínica o veterinario
  cost_cents   INTEGER NOT NULL DEFAULT 0,
  method       TEXT NOT NULL DEFAULT 'transferencia',
  invoice_ref  TEXT,
  invoice      TEXT,                         -- archivo de la factura (data/justificantes)
  counted      INTEGER NOT NULL DEFAULT 0,   -- 1 = sumado a los esterilizados de la colonia
  ledger_id    INTEGER,                      -- gasto anotado en Contabilidad
  notes        TEXT,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sterilizations_date ON sterilizations(date);
CREATE INDEX IF NOT EXISTS sterilizations_colony ON sterilizations(colony_id);
`);
// Clínicas veterinarias asociadas (de aquí se elige la clínica de cada esterilización)
db.exec(`
CREATE TABLE IF NOT EXISTS vet_clinics (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  nif           TEXT,
  address       TEXT,
  phone         TEXT,
  email         TEXT,
  contact       TEXT,                        -- persona de contacto
  price_m_cents INTEGER NOT NULL DEFAULT 0,  -- precio acordado: esterilizar un macho
  price_f_cents INTEGER NOT NULL DEFAULT 0,  -- precio acordado: esterilizar una hembra
  notes         TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
`);
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('clinic_id')) db.exec('ALTER TABLE sterilizations ADD COLUMN clinic_id INTEGER REFERENCES vet_clinics(id) ON DELETE SET NULL');
const clinics = (onlyActive) => all(`SELECT c.*, (SELECT COUNT(*) FROM sterilizations s WHERE s.clinic_id = c.id) AS uses, (SELECT COALESCE(SUM(cost_cents), 0) FROM sterilizations s WHERE s.clinic_id = c.id) AS spent
  FROM vet_clinics c ${onlyActive ? 'WHERE c.active = 1' : ''} ORDER BY c.active DESC, c.name COLLATE NOCASE`);
const clinicById = (id) => get('SELECT * FROM vet_clinics WHERE id = ?', id);
function readClinic(b) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const cents = (x) => { const n = parseFloat(String(x || '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
  const v = { name: s(b.name, 120), nif: s(b.nif, 12).toUpperCase().replace(/[\s.-]/g, ''), address: s(b.address, 200), phone: s(b.phone, 30), email: s(b.email, 160).toLowerCase(),
    contact: s(b.contact, 120), price_m_cents: cents(b.price_m), price_f_cents: cents(b.price_f), notes: s(b.notes, 1000), active: b.active ? 1 : 0, price_m: s(b.price_m, 12), price_f: s(b.price_f, 12) };
  const errors = [];
  if (v.name.length < 2) errors.push('Escribe el nombre de la clínica.');
  if (v.nif && !/^[A-Z0-9]{8,10}$/.test(v.nif)) errors.push('El NIF no es válido.');
  if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('El email no es válido.');
  return { v, errors };
}
function saveClinic(v, id) {
  if (id) {
    run(`UPDATE vet_clinics SET name = ?, nif = ?, address = ?, phone = ?, email = ?, contact = ?, price_m_cents = ?, price_f_cents = ?, notes = ?, active = ?, updated_at = ? WHERE id = ?`,
      v.name, v.nif || null, v.address || null, v.phone || null, v.email || null, v.contact || null, v.price_m_cents, v.price_f_cents, v.notes || null, v.active, now(), id);
    run('UPDATE sterilizations SET clinic = ? WHERE clinic_id = ?', v.name, id); // el nombre en los registros, al día
    return id;
  }
  return Number(run(`INSERT INTO vet_clinics (name, nif, address, phone, email, contact, price_m_cents, price_f_cents, notes, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    v.name, v.nif || null, v.address || null, v.phone || null, v.email || null, v.contact || null, v.price_m_cents, v.price_f_cents, v.notes || null, v.active, now(), now()).lastInsertRowid);
}
/** Borra la clínica si no tiene esterilizaciones; si tiene, solo se puede desactivar */
function removeClinic(id) {
  const used = get('SELECT COUNT(*) AS n FROM sterilizations WHERE clinic_id = ?', id).n;
  if (used) return false;
  run('DELETE FROM vet_clinics WHERE id = ?', id);
  return true;
}

// Color del pelaje (para reconocer al gato)
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('color')) db.exec('ALTER TABLE sterilizations ADD COLUMN color TEXT');
// Conceptos de la factura (esterilización, desparasitación…) y memoria de los ya usados, con su último precio por clínica
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('items')) db.exec('ALTER TABLE sterilizations ADD COLUMN items TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS ster_concepts (
  concept    TEXT NOT NULL,
  clinic_id  INTEGER NOT NULL DEFAULT 0,
  last_cents INTEGER NOT NULL DEFAULT 0,
  uses       INTEGER NOT NULL DEFAULT 0,
  last_used  TEXT NOT NULL,
  PRIMARY KEY (concept, clinic_id)
);
`);
const BASE_CONCEPTS = ['Esterilización (castración macho)', 'Esterilización (hembra)', 'Desparasitación interna', 'Desparasitación externa', 'Medicación', 'Vacuna', 'Microchip', 'Análisis', 'Consulta', 'Curas', 'Antibiótico'];
const itemsOf = (r) => { try { const a = JSON.parse((r && r.items) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const itemsText = (items) => items.map((i) => i.c + ' ' + (i.a / 100).toFixed(2).replace('.', ',') + ' €').join(' + ');
function rememberConcepts(items, clinicId) {
  for (const i of items) {
    run(`INSERT INTO ster_concepts (concept, clinic_id, last_cents, uses, last_used) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(concept, clinic_id) DO UPDATE SET last_cents = excluded.last_cents, uses = uses + 1, last_used = excluded.last_used`, i.c, clinicId || 0, i.a, now());
  }
}
/** Conceptos para el desplegable: los más usados primero, con el último precio (por clínica) */
function conceptMemory() {
  const rows = all('SELECT concept AS c, clinic_id AS k, last_cents AS a, uses FROM ster_concepts ORDER BY uses DESC, last_used DESC');
  const names = [...new Set(rows.map((r) => r.c).concat(BASE_CONCEPTS))];
  return { names, prices: rows.map((r) => ({ c: r.c, k: r.k, a: r.a })) };
}

const COLORS = ['Negro', 'Blanco', 'Gris', 'Naranja (rubio)', 'Crema', 'Marrón', 'Atigrado gris', 'Atigrado naranja', 'Atigrado marrón', 'Blanco y negro', 'Blanco y gris',
  'Blanco y naranja', 'Carey (negro y naranja)', 'Tricolor (calicó)', 'Siamés (puntas oscuras)', 'Gris azulado'];
// Muestra de color aproximada para la lista
const swatchOf = (c) => {
  const t = String(c || '').toLowerCase();
  const has = (w) => t.includes(w);
  if (has('tricolor') || has('calic')) return 'linear-gradient(135deg,#fff 0 33%,#e07b22 33% 66%,#222 66%)';
  if (has('carey')) return 'linear-gradient(135deg,#222 0 50%,#d2691e 50%)';
  if (has('siam')) return 'linear-gradient(135deg,#f3e6d0 0 60%,#5a3d2b 60%)';
  const base = has('negro') ? '#222' : has('naranja') || has('rubio') ? '#e07b22' : has('crema') ? '#f1d7a8' : has('marr') ? '#7a4e2d' : has('azul') ? '#7d8a99' : has('gris') ? '#9aa0a6' : has('blanco') ? '#fff' : '';
  if (!base) return '';
  if (has('blanco y')) return 'linear-gradient(135deg,#fff 0 50%,' + base + ' 50%)';
  if (has('atigrado')) return 'repeating-linear-gradient(135deg,' + base + ' 0 3px,rgba(0,0,0,.35) 3px 5px)';
  return base;
};

const CATEGORY = 'Can Bonastre Felino: veterinario y comida';
const SEX = { m: 'Macho', f: 'Hembra' };
const INVOICE_RE = /^[a-f0-9]{24}\.(pdf|png|jpe?g|webp)$/;
const byId = (id) => get('SELECT s.*, c.name AS colony_now, c.street AS colony_street FROM sterilizations s LEFT JOIN colonies c ON c.id = s.colony_id WHERE s.id = ?', id);

// Pago de la factura: pagada (con su fecha) o pendiente. Lo ya registrado se considera pagado.
{
  const cols = new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name));
  if (!cols.has('paid')) {
    db.exec('ALTER TABLE sterilizations ADD COLUMN paid INTEGER NOT NULL DEFAULT 1');
    db.exec('ALTER TABLE sterilizations ADD COLUMN paid_date TEXT');
    db.exec('ALTER TABLE sterilizations ADD COLUMN want_ledger INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE sterilizations SET paid_date = date, want_ledger = CASE WHEN ledger_id IS NOT NULL THEN 1 ELSE 0 END');
  }
}
const today = () => new Date().toISOString().slice(0, 10);
// Quién paga la esterilización: si no es la asociación, le cuesta 0 € (el importe se guarda como referencia y no va a Contabilidad)
// Foto del gato (se guarda en la biblioteca de imágenes: /media/…)
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('photo')) db.exec('ALTER TABLE sterilizations ADD COLUMN photo TEXT');
const PHOTO_RE = /^\/media\/[\w.-]{5,80}$/;
/** Gatos esterilizados de cada colonia, para la ficha emergente del mapa. withClinic: también la clínica (solo en el panel) */
function catsByColony(withClinic) {
  const out = {};
  for (const r of all('SELECT colony_id, cat_id, cat_name, sex, color, date, clinic, photo, deceased, deceased_date FROM sterilizations WHERE colony_id IS NOT NULL ORDER BY date DESC, id DESC')) {
    (out[r.colony_id] = out[r.colony_id] || []).push({ n: r.cat_name, s: r.sex, d: r.date, p: r.photo || '', ...(r.color ? { co: r.color } : {}), ...(r.deceased ? { x: 1, xd: r.deceased_date || '' } : {}), ...(withClinic ? { c: r.clinic || '', id: r.cat_id || 0 } : {}) });
  }
  return out;
}
// Fallecimiento del gato
{
  const cols = new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name));
  if (!cols.has('deceased')) {
    db.exec('ALTER TABLE sterilizations ADD COLUMN deceased INTEGER NOT NULL DEFAULT 0');
    db.exec('ALTER TABLE sterilizations ADD COLUMN deceased_date TEXT');
    db.exec('ALTER TABLE sterilizations ADD COLUMN deceased_note TEXT');
    db.exec('ALTER TABLE sterilizations ADD COLUMN census_removed INTEGER NOT NULL DEFAULT 0');
  }
}
// ---------- Gatos: la ficha de cada gato (las esterilizaciones y los gastos se asignan a ella) ----------
db.exec(`
CREATE TABLE IF NOT EXISTS cats (
  id             INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  sex            TEXT CHECK (sex IN ('m','f') OR sex IS NULL),
  color          TEXT,
  photo          TEXT,
  colony_id      INTEGER REFERENCES colonies(id) ON DELETE SET NULL,
  birth_date     TEXT,
  neutered       INTEGER NOT NULL DEFAULT 0,
  neutered_date  TEXT,
  deceased       INTEGER NOT NULL DEFAULT 0,
  deceased_date  TEXT,
  deceased_note  TEXT,
  notes          TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cats_colony ON cats(colony_id);
`);
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('cat_id')) {
  db.exec('ALTER TABLE sterilizations ADD COLUMN cat_id INTEGER REFERENCES cats(id) ON DELETE SET NULL');
}
// Ficha del gato al día con su esterilización (la crea si no existe)
function syncCat(sterId) {
  const s = get('SELECT * FROM sterilizations WHERE id = ?', sterId);
  if (!s) return null;
  const t = new Date().toISOString();
  if (s.cat_id && get('SELECT id FROM cats WHERE id = ?', s.cat_id)) {
    run(`UPDATE cats SET name = ?, sex = ?, color = COALESCE(?, color), photo = COALESCE(?, photo), colony_id = ?, neutered = 1, neutered_date = ?,
      deceased = ?, deceased_date = ?, deceased_note = ?, updated_at = ? WHERE id = ?`, s.cat_name, s.sex, s.color || null, s.photo || null, s.colony_id, s.date,
    s.deceased ? 1 : 0, s.deceased_date || null, s.deceased_note || null, t, s.cat_id);
    return s.cat_id;
  }
  const id = Number(run(`INSERT INTO cats (name, sex, color, photo, colony_id, neutered, neutered_date, deceased, deceased_date, deceased_note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`, s.cat_name, s.sex, s.color || null, s.photo || null, s.colony_id, s.date, s.deceased ? 1 : 0, s.deceased_date || null, s.deceased_note || null, t, t).lastInsertRowid);
  run('UPDATE sterilizations SET cat_id = ? WHERE id = ?', id, s.id);
  return id;
}
// Las esterilizaciones que aún no tienen ficha de gato la reciben ahora
for (const r of db.prepare('SELECT id FROM sterilizations WHERE cat_id IS NULL').all()) syncCat(r.id);
const recalcNeutered = (catId) => { if (catId) run('UPDATE cats SET neutered = EXISTS(SELECT 1 FROM sterilizations WHERE cat_id = cats.id), neutered_date = (SELECT MAX(date) FROM sterilizations WHERE cat_id = cats.id) WHERE id = ?', catId); };
/** Datos de una esterilización tal como los daría el formulario (para cambiarla desde la ficha del gato) */
function vFromRow(s) {
  const cl = s.clinic_id ? get('SELECT * FROM vet_clinics WHERE id = ?', s.clinic_id) : null;
  return { colony_id: s.colony_id, cat_name: s.cat_name, sex: s.sex, date: s.date, color: s.color || '', clinic_id: s.clinic_id, clinic: s.clinic || '', clinic_nif: cl ? cl.nif || null : null,
    cost_cents: s.cost_cents, method: s.method, invoice_ref: s.invoice_ref || '', notes: s.notes || '', invoice: s.invoice || null, count: !!s.counted || s.census_removed === 2,
    to_ledger: !!s.ledger_id || !!s.want_ledger, paid: !!s.paid, paid_date: s.paid_date, invoice_cat: s.invoice_cat || 0, payer: s.payer || 'asociacion', photo: s.photo || '',
    deceased: !!s.deceased, deceased_date: s.deceased_date, deceased_note: s.deceased_note || '', census_out: !!s.census_removed || !s.deceased, items: itemsOf(s), cat_id: s.cat_id };
}
const PAYERS = { asociacion: 'La asociación', ayuntamiento: 'El Ayuntamiento', piera_felina: 'Piera Felina', otro: 'Otro (colaborador, donación…)' };
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('payer')) db.exec("ALTER TABLE sterilizations ADD COLUMN payer TEXT NOT NULL DEFAULT 'asociacion'");
// Una factura puede incluir varios gatos: cada registro guarda cuál es (0 = el primero)
if (!new Set(db.prepare('PRAGMA table_info(sterilizations)').all().map((c) => c.name)).has('invoice_cat')) db.exec('ALTER TABLE sterilizations ADD COLUMN invoice_cat INTEGER NOT NULL DEFAULT 0');

function read(b) {
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
  const euros = parseFloat(String(b.cost || '').replace(/\./g, '').replace(',', '.'));
  const v = {
    colony_id: parseInt(b.colony_id, 10) || null, cat_name: s(b.cat_name, 80), sex: SEX[b.sex] ? b.sex : '',
    date: s(b.date, 10), color: s(b.color, 60), clinic_id: parseInt(b.clinic_id, 10) || null, clinic: '', clinic_nif: null, cost_cents: Number.isFinite(euros) && euros > 0 ? Math.round(euros * 100) : 0,
    method: A.METHODS[b.method] ? b.method : 'transferencia', invoice_ref: s(b.invoice_ref, 60), notes: s(b.notes, 1000),
    invoice: INVOICE_RE.test(String(b.invoice || '')) ? b.invoice : null,
    count: !!b.count, to_ledger: !!b.to_ledger, paid: !!b.paid, paid_date: s(b.paid_date, 10), invoice_cat: Math.max(0, Math.min(50, parseInt(b.invoice_cat, 10) || 0)), payer: PAYERS[b.payer] ? b.payer : 'asociacion', photo: PHOTO_RE.test(String(b.photo || '')) ? b.photo : '',
    deceased: !!b.deceased, deceased_date: s(b.deceased_date, 10), deceased_note: s(b.deceased_note, 200), census_out: !!b.census_out,
    cat_id: parseInt(b.cat_id, 10) || null,
  };
  v.cost = b.cost ? s(b.cost, 12) : '';
  const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
  const ic = arr(b.item_c); const ia = arr(b.item_a);
  v.items = ic.map((c, n) => ({ c: s(c, 120), a: (() => { const e = parseFloat(String(ia[n] || '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(e) && e > 0 ? Math.round(e * 100) : 0; })() }))
    .filter((i) => i.c || i.a).slice(0, 20);
  if (v.items.length) v.cost_cents = v.items.reduce((t, i) => t + i.a, 0);
  if (v.payer !== 'asociacion') { v.to_ledger = false; v.paid = true; }
  if (v.paid) { if (!A.validDate(v.paid_date)) v.paid_date = A.validDate(v.date) ? v.date : today(); v.notes = v.notes.replace(/\s*Factura pendiente de pago\.?/gi, '').trim(); }
  else v.paid_date = null;
  const errors = [];
  if (v.cat_name.length < 1) errors.push('Pon el nombre del gato (o una descripción, p. ej. «Atigrado gris»).');
  if (!v.sex) errors.push('Indica si es macho o hembra.');
  if (!A.validDate(v.date)) errors.push('Indica la fecha de la esterilización.');
  else if (v.date > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) errors.push('La fecha no puede ser futura.');
  if (v.colony_id && !get('SELECT id FROM colonies WHERE id = ?', v.colony_id)) errors.push('La colonia elegida no existe.');
  if (v.clinic_id) { const cl = clinicById(v.clinic_id); if (!cl) errors.push('La clínica elegida no existe.'); else { v.clinic = cl.name; v.clinic_nif = cl.nif || null; } }
  if (v.items.some((i) => !i.c)) errors.push('Cada importe necesita su concepto (p. ej. «Desparasitación»).');
  if (!v.items.length && b.cost && !v.cost_cents && String(b.cost).trim() !== '0') errors.push('El coste no es válido.');
  if (v.cost_cents > 100_000_00) errors.push('El coste no es válido.');
  if (v.deceased && v.deceased_date && !A.validDate(v.deceased_date)) errors.push('La fecha del fallecimiento no es válida.');
  if (!v.deceased || !A.validDate(v.deceased_date)) v.deceased_date = v.deceased ? null : null;
  if (v.paid && v.paid_date > new Date(Date.now() + 86400_000).toISOString().slice(0, 10)) errors.push('La fecha de pago no puede ser futura.');
  return { v, errors };
}

// Suma o resta el gato en los esterilizados de su colonia (sin pasar del total de adultos de ese sexo)
function adjustColony(colonyId, sex, delta) {
  if (!colonyId) return false;
  const c = get('SELECT * FROM colonies WHERE id = ?', colonyId);
  if (!c) return false;
  const col = sex === 'm' ? 'sterilized_males' : 'sterilized_females';
  const tot = sex === 'm' ? c.males : c.females;
  const next = c[col] + delta;
  if (next < 0) return false;
  if (next > tot) { // había más gatos de los anotados: se suma también al total de adultos de ese sexo
    if (delta < 0) return false;
    // un gato «sin identificar» pasa a ser de ese sexo (el total de la colonia no cambia si había alguno)
    run(`UPDATE colonies SET ${sex === 'm' ? 'males' : 'females'} = ?, ${col} = ?, adults_u = MAX(0, adults_u - 1), updated_at = ? WHERE id = ?`, next, next, now(), colonyId);
    return true;
  }
  run(`UPDATE colonies SET ${col} = ?, updated_at = ? WHERE id = ?`, next, now(), colonyId);
  return true;
}

const conceptOf = (v, colonyName) => (`Esterilización de «${v.cat_name}» (${SEX[v.sex].toLowerCase()}${colonyName ? ', ' + colonyName : ''})` +
  (v.items && v.items.length ? ': ' + v.items.map((i) => i.c).join(' + ') : '')).slice(0, 200);

/** Crea el registro; devuelve { id, counted, ledger, notes[] } */
function createCore(v, user) {
  return tx(() => {
    const col = v.colony_id ? get('SELECT id, name FROM colonies WHERE id = ?', v.colony_id) : null;
    const notes = [];
    let counted = false;
    if (v.count && col) { counted = adjustColony(col.id, v.sex, +1); if (!counted) notes.push(`No se ha sumado a la colonia: ya tenía todos los ${v.sex === 'm' ? 'machos esterilizados' : 'hembras esterilizadas'}. Revisa su censo.`); }
    let ledgerId = null;
    if (v.to_ledger && v.cost_cents && !v.paid) notes.push('Factura pendiente de pago: el gasto se anotará en Contabilidad cuando la marques como pagada.');
    if (v.to_ledger && v.cost_cents && v.paid) {
      const closed = A.closedOn(v.paid_date);
      if (closed) notes.push(`No se ha anotado en Contabilidad: el periodo «${closed.label}» está cerrado.`);
      else {
        ledgerId = Number(run(`INSERT INTO ledger (date, kind, category, concept, amount_cents, method, counterparty, nif, invoice_ref, receipt, notes, created_by, created_at, updated_at)
          VALUES (?, 'gasto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.paid_date, CATEGORY, conceptOf(v, col && col.name), v.cost_cents, v.method, v.clinic || null, v.clinic_nif, v.invoice_ref || null, v.invoice,
        'Registrado desde Esterilizaciones', user.id, now(), now()).lastInsertRowid);
      }
    }
    const id = Number(run(`INSERT INTO sterilizations (paid, paid_date, want_ledger, items, clinic_id, colony_id, colony_name, cat_name, color, sex, date, clinic, cost_cents, method, invoice_ref, invoice, counted, ledger_id, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.paid ? 1 : 0, v.paid_date, v.to_ledger ? 1 : 0, v.items.length ? JSON.stringify(v.items) : null, v.clinic_id, col ? col.id : null, col ? col.name : null, v.cat_name, v.color || null, v.sex, v.date, v.clinic || null, v.cost_cents, v.method,
    v.invoice_ref || null, v.invoice, counted ? 1 : 0, ledgerId, v.notes || null, user.id, now(), now()).lastInsertRowid);
    if (v.invoice_cat) run('UPDATE sterilizations SET invoice_cat = ? WHERE id = ?', v.invoice_cat, id);
    if (v.payer !== 'asociacion') run('UPDATE sterilizations SET payer = ? WHERE id = ?', v.payer, id);
    if (v.photo) run('UPDATE sterilizations SET photo = ? WHERE id = ?', v.photo, id);
    rememberConcepts(v.items, v.clinic_id);
    return { id, counted, ledgerId, notes };
  });
}

/** Cambia el registro y mantiene al día la colonia y el gasto enlazado */
function updateCore(s, v, user) {
  return tx(() => {
    const notes = [];
    const col = v.colony_id ? get('SELECT id, name FROM colonies WHERE id = ?', v.colony_id) : null;
    // Colonia o sexo cambiados: se deshace el recuento anterior y se rehace
    let counted = !!s.counted;
    if (counted && (s.colony_id !== (col && col.id) || s.sex !== v.sex || !v.count)) { adjustColony(s.colony_id, s.sex, -1); counted = false; }
    if (!counted && v.count && col) { counted = adjustColony(col.id, v.sex, +1); if (!counted) notes.push('No se ha sumado a la colonia: ya tenía todos los de ese sexo esterilizados.'); }
    // Gasto enlazado
    let ledgerId = s.ledger_id && get('SELECT id FROM ledger WHERE id = ?', s.ledger_id) ? s.ledger_id : null;
    const closedOld = ledgerId && A.closedOn(get('SELECT date FROM ledger WHERE id = ?', ledgerId).date);
    const closedNew = A.closedOn(v.paid_date || v.date);
    const book = v.to_ledger && v.cost_cents && v.paid;
    if (ledgerId && (closedOld || closedNew)) notes.push('El gasto en Contabilidad no se ha cambiado: su periodo está cerrado.');
    else if (ledgerId && !book) { run('DELETE FROM ledger WHERE id = ?', ledgerId); ledgerId = null; if (v.to_ledger && !v.paid) notes.push('Al quedar pendiente de pago, el gasto se ha quitado de Contabilidad hasta que la marques como pagada.'); }
    else if (ledgerId) {
      run(`UPDATE ledger SET date = ?, concept = ?, amount_cents = ?, method = ?, counterparty = ?, nif = ?, invoice_ref = ?, receipt = COALESCE(?, receipt), updated_at = ? WHERE id = ?`,
        v.paid_date, conceptOf(v, col && col.name), v.cost_cents, v.method, v.clinic || null, v.clinic_nif, v.invoice_ref || null, v.invoice, now(), ledgerId);
    } else if (book) {
      if (closedNew) notes.push(`No se ha anotado en Contabilidad: el periodo «${closedNew.label}» está cerrado.`);
      else {
        ledgerId = Number(run(`INSERT INTO ledger (date, kind, category, concept, amount_cents, method, counterparty, nif, invoice_ref, receipt, notes, created_by, created_at, updated_at)
          VALUES (?, 'gasto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.paid_date, CATEGORY, conceptOf(v, col && col.name), v.cost_cents, v.method, v.clinic || null, v.clinic_nif, v.invoice_ref || null, v.invoice || s.invoice,
        'Registrado desde Esterilizaciones', user.id, now(), now()).lastInsertRowid);
      }
    }
    if (v.to_ledger && v.cost_cents && !v.paid && !ledgerId) notes.push('Pendiente de pago: el gasto se anotará cuando la marques como pagada.');
    run(`UPDATE sterilizations SET paid = ?, paid_date = ?, want_ledger = ?, items = ?, clinic_id = ?, colony_id = ?, colony_name = ?, cat_name = ?, color = ?, sex = ?, date = ?, clinic = ?, cost_cents = ?, method = ?, invoice_ref = ?, invoice = COALESCE(?, invoice),
        counted = ?, ledger_id = ?, notes = ?, updated_at = ? WHERE id = ?`, v.paid ? 1 : 0, v.paid_date, v.to_ledger ? 1 : 0, v.items.length ? JSON.stringify(v.items) : null, v.clinic_id, col ? col.id : null, col ? col.name : null, v.cat_name, v.color || null, v.sex, v.date, v.clinic || null, v.cost_cents, v.method,
    v.invoice_ref || null, v.invoice, counted ? 1 : 0, ledgerId, v.notes || null, now(), s.id);
    run('UPDATE sterilizations SET payer = ?, photo = ? WHERE id = ?', v.payer, v.photo || null, s.id);
    rememberConcepts(v.items, v.clinic_id);
    return { notes };
  });
}

// Censo de la colonia: total de adultos de ese sexo (sin bajar de 0; los esterilizados nunca por encima del total)
function adjustTotal(colonyId, sex, delta) {
  if (!colonyId) return;
  const c = get('SELECT * FROM colonies WHERE id = ?', colonyId);
  if (!c) return;
  const col = sex === 'm' ? 'males' : 'females'; const st = sex === 'm' ? 'sterilized_males' : 'sterilized_females';
  const next = Math.max(0, c[col] + delta);
  run(`UPDATE colonies SET ${col} = ?, ${st} = MIN(${st}, ?), updated_at = ? WHERE id = ?`, next, next, now(), colonyId);
}
// Vuelve a meter en el censo un gato que se había quitado al marcarlo fallecido
function censusIn(id) {
  const s = get('SELECT * FROM sterilizations WHERE id = ?', id);
  if (!s || !s.census_removed) return;
  adjustTotal(s.colony_id, s.sex, +1);
  const ok = s.census_removed === 2 ? adjustColony(s.colony_id, s.sex, +1) : false;
  run('UPDATE sterilizations SET census_removed = 0, counted = ? WHERE id = ?', ok ? 1 : 0, id);
}
// Lo quita del censo de su colonia (adultos y esterilizados)
function censusOut(id) {
  const s = get('SELECT * FROM sterilizations WHERE id = ?', id);
  if (!s || s.census_removed || !s.colony_id) return false;
  if (s.counted) adjustColony(s.colony_id, s.sex, -1);
  adjustTotal(s.colony_id, s.sex, -1);
  run('UPDATE sterilizations SET census_removed = ?, counted = 0 WHERE id = ?', s.counted ? 2 : 1, id);
  return true;
}
function setDeath(id, v) {
  run('UPDATE sterilizations SET deceased = ?, deceased_date = ?, deceased_note = ? WHERE id = ?', v.deceased ? 1 : 0, v.deceased ? v.deceased_date || null : null, v.deceased ? v.deceased_note || null : null, id);
  return v.deceased && v.census_out ? censusOut(id) : false;
}
/** Alta: además, el fallecimiento si se indica */
function create(v, user) {
  const r = createCore(v, user);
  if (v.cat_id && get('SELECT id FROM cats WHERE id = ?', v.cat_id)) run('UPDATE sterilizations SET cat_id = ? WHERE id = ?', v.cat_id, r.id);
  if (setDeath(r.id, v)) r.notes.push('Al estar fallecido, se ha quitado del censo de su colonia.');
  r.catId = syncCat(r.id);
  return r;
}
/** Cambios: si estaba fuera del censo por fallecido, se repone antes y se vuelve a quitar si sigue fallecido */
function update(s, v, user) {
  censusIn(s.id);
  const fresh = byId(s.id);
  const r = updateCore(fresh, v, user);
  const out = setDeath(s.id, v);
  if (out && !s.census_removed) r.notes.push('Al marcarlo fallecido, se ha quitado del censo de su colonia (1 adulto y 1 esterilizado menos).');
  if (!v.deceased && s.census_removed) r.notes.push('Se ha vuelto a sumar al censo de su colonia.');
  if (v.cat_id && v.cat_id !== s.cat_id && get('SELECT id FROM cats WHERE id = ?', v.cat_id)) { run('UPDATE sterilizations SET cat_id = ? WHERE id = ?', v.cat_id, s.id); recalcNeutered(s.cat_id); }
  r.catId = syncCat(s.id);
  return r;
}

/** Marca la factura como pagada (hoy) y, si se quería, anota el gasto en Contabilidad */
function pay(s, user, date) {
  return tx(() => {
    const notes = [];
    const d = A.validDate(date) ? date : today();
    let ledgerId = s.ledger_id;
    if (s.want_ledger && s.cost_cents && !ledgerId && (s.payer || 'asociacion') === 'asociacion') {
      const closed = A.closedOn(d);
      if (closed) notes.push(`No se ha anotado en Contabilidad: el periodo «${closed.label}» está cerrado.`);
      else {
        const cl = s.clinic_id ? clinicById(s.clinic_id) : null;
        const v = { cat_name: s.cat_name, sex: s.sex, items: itemsOf(s) };
        ledgerId = Number(run(`INSERT INTO ledger (date, kind, category, concept, amount_cents, method, counterparty, nif, invoice_ref, receipt, notes, created_by, created_at, updated_at)
          VALUES (?, 'gasto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, d, CATEGORY, conceptOf(v, s.colony_now || s.colony_name), s.cost_cents, s.method, s.clinic || null, cl ? cl.nif || null : null, s.invoice_ref || null, s.invoice,
        'Registrado desde Esterilizaciones', user.id, now(), now()).lastInsertRowid);
      }
    }
    run('UPDATE sterilizations SET paid = 1, paid_date = ?, ledger_id = ?, notes = ?, updated_at = ? WHERE id = ?', d, ledgerId || null,
      (String(s.notes || '').replace(/\s*Factura pendiente de pago\.?/gi, '').trim()) || null, now(), s.id);
    return { ledgerId, notes };
  });
}

/** Borra el registro: resta el gato de su colonia y borra el gasto (si su periodo no está cerrado) */
function remove(s) {
  return tx(() => {
    const notes = [];
    if (s.counted) adjustColony(s.colony_id, s.sex, -1);
    if (s.ledger_id) {
      const l = get('SELECT date FROM ledger WHERE id = ?', s.ledger_id);
      if (l && A.closedOn(l.date)) notes.push('El gasto se queda en Contabilidad porque su periodo está cerrado.');
      else if (l) run('DELETE FROM ledger WHERE id = ?', s.ledger_id);
    }
    run('DELETE FROM sterilizations WHERE id = ?', s.id);
    recalcNeutered(s.cat_id); // la ficha del gato se conserva
    return { notes };
  });
}

function list(f = {}) {
  const w = []; const p = [];
  if (f.colonia) { w.push('s.colony_id = ?'); p.push(f.colonia); }
  if (f.anio) { w.push('substr(s.date, 1, 4) = ?'); p.push(String(f.anio)); }
  if (f.desde) { w.push('s.date >= ?'); p.push(f.desde); }
  if (f.hasta) { w.push('s.date <= ?'); p.push(f.hasta); }
  if (f.sexo && SEX[f.sexo]) { w.push('s.sex = ?'); p.push(f.sexo); }
  // Atajos desde las cifras de arriba (los mismos criterios que stats)
  const own = "COALESCE(s.payer, 'asociacion') = 'asociacion'";
  const EST = {
    'sin-factura': `${own} AND s.cost_cents > 0 AND (s.invoice IS NULL OR s.invoice = '')`,
    pendientes: `${own} AND s.cost_cents > 0 AND COALESCE(s.paid, 0) = 0`,
    ayuntamiento: "s.payer = 'ayuntamiento'",
    'piera-felina': "s.payer = 'piera_felina'",
    fallecidos: 's.deceased = 1',
    'este-anio': `substr(s.date, 1, 4) = '${new Date().getFullYear()}'`,
  };
  if (f.estado && EST[f.estado]) w.push(EST[f.estado]);
  if (f.q) { w.push('(s.cat_name LIKE ? OR s.color LIKE ? OR s.clinic LIKE ? OR s.notes LIKE ?)'); p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  return all(`SELECT s.*, c.name AS colony_now, c.street AS colony_street, g.photo AS cat_photo, g.birth_date FROM sterilizations s LEFT JOIN colonies c ON c.id = s.colony_id LEFT JOIN cats g ON g.id = s.cat_id
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY s.date DESC, s.id DESC LIMIT 1000`, ...p);
}

function stats(rows) {
  const y = String(new Date().getFullYear());
  const t = { n: rows.length, m: 0, f: 0, cost: 0, year: 0, yearCost: 0, noInvoice: 0, unpaid: 0, unpaidCost: 0, ayto: 0, aytoCost: 0, pf: 0, pfCost: 0, own: 0, dead: 0 };
  for (const r of rows) {
    const mine = (r.payer || 'asociacion') === 'asociacion';
    t[r.sex] += 1;
    if (r.deceased) t.dead += 1;
    if (r.payer === 'ayuntamiento') { t.ayto += 1; t.aytoCost += r.cost_cents; }
    if (r.payer === 'piera_felina') { t.pf += 1; t.pfCost += r.cost_cents; }
    if (!mine) { if (r.date.startsWith(y)) t.year += 1; continue; }
    t.own += 1; t.cost += r.cost_cents;
    if (r.date.startsWith(y)) { t.year += 1; t.yearCost += r.cost_cents; }
    if (r.cost_cents && !r.invoice) t.noInvoice += 1;
    if (r.cost_cents && !r.paid) { t.unpaid += 1; t.unpaidCost += r.cost_cents; }
  }
  t.avg = t.own ? Math.round(t.cost / t.own) : 0;
  return t;
}

const ESTADOS = { 'sin-factura': 'Con coste y sin factura', pendientes: 'Pendientes de pago', ayuntamiento: 'Pagadas por el Ayuntamiento', 'piera-felina': 'Pagadas por Piera Felina', fallecidos: 'Fallecidos', 'este-anio': 'Este año' };

/** Contabilizar o no (sale o no en Contabilidad → Resumen y Movimientos), sin tocar nada más */
function setLedger(s, on, user) {
  const v = vFromRow(s);
  v.to_ledger = !!on;
  v.count = !!s.counted; // el censo de la colonia no se toca
  return updateCore(s, v, user);
}

module.exports = { setLedger, ESTADOS, syncCat, vFromRow, recalcNeutered, rememberConcepts, PHOTO_RE, today, catsByColony, PAYERS, pay, itemsOf, itemsText, conceptMemory, clinics, clinicById, readClinic, saveClinic, removeClinic, COLORS, swatchOf, SEX, CATEGORY, INVOICE_RE, byId, read, create, update, remove, list, stats };
