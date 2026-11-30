'use strict';
/*
 * Can Bonastre Felino → Gatos y Gastos.
 *  - Gatos: la ficha de cada gato (foto, nombre, sexo, color, colonia, nacimiento, castración, fallecimiento, notas).
 *    Se crea sola al registrar su esterilización; también se puede dar de alta a mano.
 *  - Gastos: gastos veterinarios que no son la esterilización (vacunas, tratamientos, análisis…), con su factura,
 *    asignados a uno o varios gatos. Si los paga la asociación y están pagados, se anotan en Contabilidad.
 */
const { db, get, all, run, tx, now } = require('./db');
const A = require('./accounting');
const S = require('./esterilizaciones');

db.exec(`
CREATE TABLE IF NOT EXISTS vet_expenses (
  id           INTEGER PRIMARY KEY,
  date         TEXT NOT NULL,
  clinic_id    INTEGER REFERENCES vet_clinics(id) ON DELETE SET NULL,
  clinic       TEXT,
  items        TEXT,
  cost_cents   INTEGER NOT NULL DEFAULT 0,
  payer        TEXT NOT NULL DEFAULT 'asociacion',
  paid         INTEGER NOT NULL DEFAULT 1,
  paid_date    TEXT,
  method       TEXT NOT NULL DEFAULT 'transferencia',
  invoice      TEXT,
  invoice_ref  TEXT,
  want_ledger  INTEGER NOT NULL DEFAULT 1,
  ledger_id    INTEGER,
  notes        TEXT,
  created_by   INTEGER,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vet_expense_cats (
  expense_id INTEGER NOT NULL,
  cat_id     INTEGER NOT NULL,
  PRIMARY KEY (expense_id, cat_id)
);
CREATE INDEX IF NOT EXISTS vet_expense_cats_cat ON vet_expense_cats(cat_id);
`);

const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
const arr = (x) => (Array.isArray(x) ? x : x == null || x === '' ? [] : [x]);
const cents = (x) => { const e = parseFloat(String(x || '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(e) && e > 0 ? Math.round(e * 100) : 0; };

// ---------- Gatos ----------
const catById = (id) => get(`SELECT c.*, co.name AS colony_name, co.street AS colony_street FROM cats c LEFT JOIN colonies co ON co.id = c.colony_id WHERE c.id = ?`, id);
const catOptions = () => all(`SELECT c.id, c.name, c.sex, c.color, c.photo, c.colony_id, c.deceased, c.neutered, co.name AS colony_name FROM cats c LEFT JOIN colonies co ON co.id = c.colony_id ORDER BY c.deceased, c.name COLLATE NOCASE`);

function listCats(f = {}) {
  const w = []; const p = [];
  if (f.colonia) { w.push('c.colony_id = ?'); p.push(f.colonia); }
  if (f.estado === 'vivos') w.push('c.deceased = 0');
  if (f.estado === 'fallecidos') w.push('c.deceased = 1');
  if (f.estado === 'esterilizados') w.push('c.neutered = 1');
  if (f.estado === 'sin') w.push('c.neutered = 0');
  if (f.sexo === 'm' || f.sexo === 'f') { w.push('c.sex = ?'); p.push(f.sexo); }
  if (f.q) { w.push('(c.name LIKE ? OR c.color LIKE ? OR c.notes LIKE ?)'); p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  return all(`SELECT c.*, co.name AS colony_name,
      (SELECT COALESCE(SUM(CASE WHEN COALESCE(st.payer, 'asociacion') = 'asociacion' THEN st.cost_cents ELSE 0 END), 0) FROM sterilizations st WHERE st.cat_id = c.id) AS ster_cost,
      (SELECT COALESCE(SUM(CASE WHEN e.payer = 'asociacion' THEN e.cost_cents * 1.0 / (SELECT COUNT(*) FROM vet_expense_cats x WHERE x.expense_id = e.id) ELSE 0 END), 0)
         FROM vet_expenses e JOIN vet_expense_cats ec ON ec.expense_id = e.id WHERE ec.cat_id = c.id) AS other_cost,
      (SELECT COUNT(*) FROM vet_expense_cats ec WHERE ec.cat_id = c.id) AS n_expenses
    FROM cats c LEFT JOIN colonies co ON co.id = c.colony_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
    ORDER BY c.deceased, c.name COLLATE NOCASE LIMIT 2000`, ...p);
}

function readCat(b) {
  const v = {
    name: s(b.name, 80), sex: b.sex === 'm' || b.sex === 'f' ? b.sex : null, color: s(b.color, 60), photo: S.PHOTO_RE.test(String(b.photo || '')) ? b.photo : '',
    colony_id: parseInt(b.colony_id, 10) || null, birth_date: s(b.birth_date, 10), notes: s(b.notes, 2000),
    deceased: !!b.deceased, deceased_date: s(b.deceased_date, 10), deceased_note: s(b.deceased_note, 200), census_out: !!b.census_out,
  };
  const errors = [];
  if (!v.name) errors.push('Pon el nombre del gato (o una descripción).');
  if (v.birth_date && !A.validDate(v.birth_date)) errors.push('La fecha de nacimiento no es válida.');
  if (!A.validDate(v.birth_date)) v.birth_date = null;
  if (!v.deceased || !A.validDate(v.deceased_date)) v.deceased_date = null;
  if (v.colony_id && !get('SELECT id FROM colonies WHERE id = ?', v.colony_id)) errors.push('La colonia elegida no existe.');
  return { v, errors };
}

/** Alta a mano (gato aún sin esterilizar, o del que no hay factura) */
function createCat(v) {
  const t = now();
  return Number(run(`INSERT INTO cats (name, sex, color, photo, colony_id, birth_date, deceased, deceased_date, deceased_note, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    v.name, v.sex, v.color || null, v.photo || null, v.colony_id, v.birth_date, v.deceased ? 1 : 0, v.deceased_date, v.deceased ? v.deceased_note || null : null, v.notes || null, t, t).lastInsertRowid);
}

/**
 * Cambios en la ficha. Si el gato tiene esterilización, el nombre, sexo, color, foto, colonia y fallecimiento se cambian
 * a través de ella (así se mantienen el censo de la colonia y la contabilidad).
 */
function updateCat(c, v, user) {
  const notes = [];
  const ster = get('SELECT * FROM sterilizations WHERE cat_id = ? ORDER BY date DESC, id DESC LIMIT 1', c.id);
  if (ster) {
    const sv = { ...S.vFromRow(ster), cat_name: v.name, sex: v.sex || ster.sex, color: v.color, photo: v.photo, colony_id: v.colony_id,
      deceased: v.deceased, deceased_date: v.deceased_date, deceased_note: v.deceased_note, census_out: v.census_out, cat_id: c.id };
    if (sv.colony_id !== ster.colony_id) sv.count = !!sv.colony_id; // cambia de colonia: cuenta en la nueva
    const r = S.update(ster, sv, user);
    notes.push(...(r.notes || []));
    // Otras esterilizaciones del mismo gato (raro): solo el nombre, color y foto
    run('UPDATE sterilizations SET cat_name = ?, color = ?, photo = ? WHERE cat_id = ? AND id <> ?', v.name, v.color || null, v.photo || null, c.id, ster.id);
  }
  run(`UPDATE cats SET name = ?, sex = COALESCE(?, sex), color = ?, photo = ?, colony_id = ?, birth_date = ?, deceased = ?, deceased_date = ?, deceased_note = ?, notes = ?, updated_at = ? WHERE id = ?`,
    v.name, v.sex, v.color || null, v.photo || null, v.colony_id, v.birth_date, v.deceased ? 1 : 0, v.deceased_date, v.deceased ? v.deceased_note || null : null, v.notes || null, now(), c.id);
  return { notes };
}

function removeCat(c) {
  if (get('SELECT id FROM sterilizations WHERE cat_id = ? LIMIT 1', c.id)) return 'Este gato tiene una esterilización registrada: bórrala primero (o márcalo como fallecido).';
  if (get('SELECT 1 FROM vet_expense_cats WHERE cat_id = ? LIMIT 1', c.id)) return 'Este gato tiene gastos asignados: quítaselos primero.';
  run('DELETE FROM cats WHERE id = ?', c.id);
  return null;
}

/** Historial médico del gato: esterilizaciones y gastos (con la parte que le toca si el gasto es de varios gatos) */
function historyOf(catId) {
  const ster = all('SELECT * FROM sterilizations WHERE cat_id = ? ORDER BY date DESC', catId).map((r) => ({ kind: 'ster', id: r.id, date: r.date, clinic: r.clinic, items: S.itemsOf(r), cost: r.cost_cents, share: r.cost_cents, payer: r.payer || 'asociacion', invoice: r.invoice, paid: r.paid, n: 1 }));
  const exp = all(`SELECT e.*, (SELECT COUNT(*) FROM vet_expense_cats x WHERE x.expense_id = e.id) AS n FROM vet_expenses e JOIN vet_expense_cats ec ON ec.expense_id = e.id WHERE ec.cat_id = ? ORDER BY e.date DESC`, catId)
    .map((r) => ({ kind: 'exp', id: r.id, date: r.date, clinic: r.clinic, items: S.itemsOf(r), cost: r.cost_cents, share: Math.round(r.cost_cents / Math.max(1, r.n)), payer: r.payer, invoice: r.invoice, paid: r.paid, n: r.n }));
  const rows = ster.concat(exp).sort((a, b) => (a.date < b.date ? 1 : -1));
  const total = rows.reduce((t, r) => t + (r.payer === 'asociacion' ? r.share : 0), 0);
  return { rows, total };
}

function catStats(rows) {
  const t = { n: rows.length, alive: 0, dead: 0, neutered: 0, pending: 0 };
  for (const c of rows) { if (c.deceased) t.dead += 1; else t.alive += 1; if (c.neutered) t.neutered += 1; else if (!c.deceased) t.pending += 1; }
  return t;
}

// ---------- Gastos ----------
const expenseById = (id) => get('SELECT * FROM vet_expenses WHERE id = ?', id);
const catsOfExpense = (id) => all('SELECT c.id, c.name, c.sex, c.photo FROM vet_expense_cats ec JOIN cats c ON c.id = ec.cat_id WHERE ec.expense_id = ? ORDER BY c.name COLLATE NOCASE', id);

function readExpense(b) {
  const v = {
    date: s(b.date, 10), clinic_id: parseInt(b.clinic_id, 10) || null, clinic: '', clinic_nif: null, method: A.METHODS[b.method] ? b.method : 'transferencia',
    payer: S.PAYERS[b.payer] ? b.payer : 'asociacion', paid: !!b.paid, paid_date: s(b.paid_date, 10), invoice: S.INVOICE_RE.test(String(b.invoice || '')) ? b.invoice : null,
    invoice_ref: s(b.invoice_ref, 60), to_ledger: !!b.to_ledger, notes: s(b.notes, 1000),
    cats: [...new Set(arr(b.cat_ids).map((x) => parseInt(x, 10)).filter((x) => x > 0))].slice(0, 100),
  };
  const ic = arr(b.item_c); const ia = arr(b.item_a);
  v.items = ic.map((c, n) => ({ c: s(c, 120), a: cents(ia[n]) })).filter((i) => i.c || i.a).slice(0, 30);
  v.cost_cents = v.items.reduce((t, i) => t + i.a, 0);
  if (v.payer !== 'asociacion') { v.to_ledger = false; v.paid = true; }
  if (v.paid) { if (!A.validDate(v.paid_date)) v.paid_date = A.validDate(v.date) ? v.date : S.today(); } else v.paid_date = null;
  const errors = [];
  if (!A.validDate(v.date)) errors.push('Indica la fecha del gasto.');
  if (!v.items.length) errors.push('Añade al menos un concepto con su importe.');
  if (v.items.some((i) => !i.c)) errors.push('Cada importe necesita su concepto.');
  if (v.clinic_id) { const cl = S.clinicById(v.clinic_id); if (!cl) errors.push('La clínica elegida no existe.'); else { v.clinic = cl.name; v.clinic_nif = cl.nif || null; } }
  v.cats = v.cats.filter((id) => get('SELECT id FROM cats WHERE id = ?', id));
  return { v, errors };
}

const expConcept = (v) => {
  const names = v.cats.map((id) => (get('SELECT name FROM cats WHERE id = ?', id) || {}).name).filter(Boolean);
  return ('Veterinario: ' + v.items.map((i) => i.c).join(' + ') + (names.length ? ' (' + (names.length > 4 ? names.slice(0, 4).join(', ') + ' y ' + (names.length - 4) + ' más' : names.join(', ')) + ')' : '')).slice(0, 200);
};
const insertLedger = (v, user) => Number(run(`INSERT INTO ledger (date, kind, category, concept, amount_cents, method, counterparty, nif, invoice_ref, receipt, notes, created_by, created_at, updated_at)
  VALUES (?, 'gasto', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.paid_date, S.CATEGORY, expConcept(v), v.cost_cents, v.method, v.clinic || null, v.clinic_nif, v.invoice_ref || null, v.invoice,
'Registrado desde Gastos de Can Bonastre Felino', user.id, now(), now()).lastInsertRowid);
const setCats = (id, catIds) => { run('DELETE FROM vet_expense_cats WHERE expense_id = ?', id); for (const c of catIds) run('INSERT OR IGNORE INTO vet_expense_cats (expense_id, cat_id) VALUES (?, ?)', id, c); };

function createExpense(v, user) {
  return tx(() => {
    const notes = [];
    let ledgerId = null;
    const book = v.to_ledger && v.cost_cents && v.paid && v.payer === 'asociacion';
    if (v.to_ledger && v.cost_cents && !v.paid && v.payer === 'asociacion') notes.push('Pendiente de pago: se anotará en Contabilidad cuando lo marques como pagado.');
    if (book) { const c = A.closedOn(v.paid_date); if (c) notes.push(`No se ha anotado en Contabilidad: el periodo «${c.label}» está cerrado.`); else ledgerId = insertLedger(v, user); }
    const id = Number(run(`INSERT INTO vet_expenses (date, clinic_id, clinic, items, cost_cents, payer, paid, paid_date, method, invoice, invoice_ref, want_ledger, ledger_id, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, v.date, v.clinic_id, v.clinic || null, JSON.stringify(v.items), v.cost_cents, v.payer, v.paid ? 1 : 0, v.paid_date, v.method,
    v.invoice, v.invoice_ref || null, v.to_ledger ? 1 : 0, ledgerId, v.notes || null, user.id, now(), now()).lastInsertRowid);
    setCats(id, v.cats);
    S.rememberConcepts(v.items, v.clinic_id);
    return { id, ledgerId, notes };
  });
}

function updateExpense(e, v, user) {
  return tx(() => {
    const notes = [];
    let ledgerId = e.ledger_id && get('SELECT id FROM ledger WHERE id = ?', e.ledger_id) ? e.ledger_id : null;
    const book = v.to_ledger && v.cost_cents && v.paid && v.payer === 'asociacion';
    const closedOld = ledgerId && A.closedOn(get('SELECT date FROM ledger WHERE id = ?', ledgerId).date);
    const closedNew = A.closedOn(v.paid_date || v.date);
    if (ledgerId && (closedOld || closedNew)) notes.push('El gasto en Contabilidad no se ha cambiado: su periodo está cerrado.');
    else if (ledgerId && !book) { run('DELETE FROM ledger WHERE id = ?', ledgerId); ledgerId = null; }
    else if (ledgerId) {
      run(`UPDATE ledger SET date = ?, concept = ?, amount_cents = ?, method = ?, counterparty = ?, nif = ?, invoice_ref = ?, receipt = COALESCE(?, receipt), updated_at = ? WHERE id = ?`,
        v.paid_date, expConcept(v), v.cost_cents, v.method, v.clinic || null, v.clinic_nif, v.invoice_ref || null, v.invoice, now(), ledgerId);
    } else if (book) { if (closedNew) notes.push(`No se ha anotado en Contabilidad: el periodo «${closedNew.label}» está cerrado.`); else ledgerId = insertLedger({ ...v, invoice: v.invoice || e.invoice }, user); }
    run(`UPDATE vet_expenses SET date = ?, clinic_id = ?, clinic = ?, items = ?, cost_cents = ?, payer = ?, paid = ?, paid_date = ?, method = ?, invoice = COALESCE(?, invoice), invoice_ref = ?, want_ledger = ?,
      ledger_id = ?, notes = ?, updated_at = ? WHERE id = ?`, v.date, v.clinic_id, v.clinic || null, JSON.stringify(v.items), v.cost_cents, v.payer, v.paid ? 1 : 0, v.paid_date, v.method, v.invoice,
    v.invoice_ref || null, v.to_ledger ? 1 : 0, ledgerId, v.notes || null, now(), e.id);
    setCats(e.id, v.cats);
    S.rememberConcepts(v.items, v.clinic_id);
    return { notes };
  });
}

/** Contabilizar o no un gasto (sale o no en Contabilidad → Resumen y Movimientos), sin tocar nada más */
function setExpenseLedger(e, on, user) {
  const v = { ...e, items: S.itemsOf(e), cats: catsOfExpense(e.id).map((c) => c.id), paid: !!e.paid, paid_date: e.paid_date,
    clinic_nif: e.clinic_id ? (S.clinicById(e.clinic_id) || {}).nif || null : null, to_ledger: !!on, invoice: null };
  return updateExpense(e, v, user);
}

function payExpense(e, user) {
  const v = { ...e, items: S.itemsOf(e), cats: catsOfExpense(e.id).map((c) => c.id), paid: true, paid_date: S.today(), clinic_nif: e.clinic_id ? (S.clinicById(e.clinic_id) || {}).nif || null : null, to_ledger: !!e.want_ledger };
  return updateExpense(e, v, user);
}

function removeExpense(e) {
  return tx(() => {
    const notes = [];
    if (e.ledger_id) {
      const l = get('SELECT date FROM ledger WHERE id = ?', e.ledger_id);
      if (l && A.closedOn(l.date)) notes.push('El gasto se queda en Contabilidad porque su periodo está cerrado.');
      else if (l) run('DELETE FROM ledger WHERE id = ?', e.ledger_id);
    }
    run('DELETE FROM vet_expense_cats WHERE expense_id = ?', e.id);
    run('DELETE FROM vet_expenses WHERE id = ?', e.id);
    return { notes };
  });
}

function listExpenses(f = {}) {
  const w = []; const p = [];
  if (f.anio) { w.push('substr(e.date, 1, 4) = ?'); p.push(String(f.anio)); }
  if (f.gato) { w.push('EXISTS (SELECT 1 FROM vet_expense_cats x WHERE x.expense_id = e.id AND x.cat_id = ?)'); p.push(f.gato); }
  if (f.q) { w.push('(e.items LIKE ? OR e.clinic LIKE ? OR e.notes LIKE ?)'); p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  return all(`SELECT e.* FROM vet_expenses e ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY e.date DESC, e.id DESC LIMIT 1000`, ...p)
    .map((e) => ({ ...e, cats: catsOfExpense(e.id) }));
}
function expenseStats(rows) {
  const y = String(new Date().getFullYear());
  const t = { n: rows.length, cost: 0, year: 0, unpaid: 0, unpaidCost: 0, other: 0, otherCost: 0, noInvoice: 0 };
  for (const e of rows) {
    if (e.payer !== 'asociacion') { t.other += 1; t.otherCost += e.cost_cents; continue; }
    t.cost += e.cost_cents; if (e.date.startsWith(y)) t.year += e.cost_cents;
    if (!e.paid) { t.unpaid += 1; t.unpaidCost += e.cost_cents; }
    if (!e.invoice) t.noInvoice += 1;
  }
  return t;
}

module.exports = { catById, catOptions, listCats, readCat, createCat, updateCat, removeCat, historyOf, catStats,
  setExpenseLedger, expenseById, catsOfExpense, readExpense, createExpense, updateExpense, payExpense, removeExpense, listExpenses, expenseStats };
