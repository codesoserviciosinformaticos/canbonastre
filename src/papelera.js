'use strict';
/*
 * Papelera: antes de borrar un vecino/a o una ficha de socio/a se guarda una copia de todo lo que
 * desaparece (la fila, lo que se borra en cascada —ficha de socio/a, pagos…— y los enlaces que
 * quedarían vacíos —autor de firmas, sugerencias, apuntes…—). «Deshacer» lo vuelve a poner todo
 * tal cual, con los mismos números. Se guarda 30 días; después se borra definitivamente.
 */
const { db, get, all, run, now, tx } = require('./db');

const DIAS = 30;
const NO_GUARDAR = new Set(['sessions']); // las sesiones abiertas no se restauran

db.exec(`CREATE TABLE IF NOT EXISTS papelera (
  id            INTEGER PRIMARY KEY,
  tipo          TEXT NOT NULL,
  titulo        TEXT NOT NULL,
  datos         TEXT NOT NULL,
  borrado_por   TEXT,
  borrado_en    TEXT NOT NULL,
  restaurado_en TEXT,
  restaurado_por TEXT
)`);

const q = (n) => '"' + String(n).replace(/"/g, '""') + '"';

/** Claves ajenas de toda la base de datos: tabla padre → [{ table, from, to, onDelete }] */
function fkMap() {
  const map = {};
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
    for (const fk of all(`PRAGMA foreign_key_list(${q(name)})`)) {
      (map[fk.table] = map[fk.table] || []).push({ table: name, from: fk.from, to: fk.to, onDelete: String(fk.on_delete).toUpperCase() });
    }
  }
  return map;
}

/** Copia de las filas de «table» con «col» en «vals» y de todo lo que se perdería al borrarlas */
function capturar(table, col, vals) {
  const fks = fkMap();
  const out = { rows: [], nulls: [] };
  const visto = new Set();
  const recoger = (t, c, vs) => {
    if (!vs.length || NO_GUARDAR.has(t)) return;
    const rows = all(`SELECT rowid AS __rowid, * FROM ${q(t)} WHERE ${q(c)} IN (${vs.map(() => '?').join(',')})`, ...vs)
      .filter((r) => !visto.has(t + ':' + r.__rowid));
    if (!rows.length) return;
    rows.forEach((r) => { visto.add(t + ':' + r.__rowid); out.rows.push({ table: t, row: r }); });
    for (const fk of fks[t] || []) {
      const keys = rows.map((r) => r[fk.to || 'id']).filter((v) => v != null);
      if (!keys.length) continue;
      if (fk.onDelete === 'CASCADE') recoger(fk.table, fk.from, keys);
      else if (fk.onDelete === 'SET NULL') {
        for (const r of all(`SELECT rowid AS __rowid, ${q(fk.from)} AS v FROM ${q(fk.table)} WHERE ${q(fk.from)} IN (${keys.map(() => '?').join(',')})`, ...keys)) {
          out.nulls.push({ table: fk.table, rowid: r.__rowid, col: fk.from, val: r.v });
        }
      }
    }
  };
  recoger(table, col, vals);
  return out;
}

/** Guarda la copia en la papelera y devuelve su número (llamar ANTES de borrar) */
function guardar(tipo, titulo, table, id, user) {
  limpiar();
  const datos = capturar(table, 'id', [id]);
  const r = run('INSERT INTO papelera (tipo, titulo, datos, borrado_por, borrado_en) VALUES (?, ?, ?, ?, ?)',
    tipo, titulo, JSON.stringify(datos), user ? user.email || user.name : null, now());
  return Number(r.lastInsertRowid);
}

/** Vuelve a poner todo lo guardado. Lanza un error explicado si no se puede. */
function restaurar(id, user) {
  const p = get('SELECT * FROM papelera WHERE id = ?', id);
  if (!p) throw new Error('Ese elemento ya no está en la papelera.');
  if (p.restaurado_en) throw new Error('Ya se había restaurado.');
  const d = JSON.parse(p.datos);
  tx(() => {
    for (const { table, row } of d.rows) {
      const { __rowid, ...cols } = row;
      const names = Object.keys(cols);
      try {
        run(`INSERT INTO ${q(table)} (rowid, ${names.map(q).join(', ')}) VALUES (?, ${names.map(() => '?').join(', ')})`, __rowid, ...names.map((n) => cols[n]));
      } catch (e) {
        if (/UNIQUE|PRIMARY KEY/i.test(e.message)) {
          throw new Error(table === 'users'
            ? 'No se puede restaurar: ya existe otra cuenta con ese email o DNI.'
            : 'No se puede restaurar: algunos datos ya existen de nuevo (' + table + ').');
        }
        throw e;
      }
    }
    for (const n of d.nulls) {
      run(`UPDATE ${q(n.table)} SET ${q(n.col)} = ? WHERE rowid = ? AND ${q(n.col)} IS NULL`, n.val, n.rowid);
    }
    run('UPDATE papelera SET restaurado_en = ?, restaurado_por = ? WHERE id = ?', now(), user ? user.email || user.name : null, id);
  });
  return p;
}

function limpiar() {
  run(`DELETE FROM papelera WHERE borrado_en < datetime('now', '-${DIAS} days') OR restaurado_en < datetime('now', '-${DIAS} days')`);
}
function lista() { limpiar(); return all('SELECT id, tipo, titulo, borrado_por, borrado_en, restaurado_en, restaurado_por FROM papelera ORDER BY id DESC'); }
const pendientes = () => get('SELECT COUNT(*) AS n FROM papelera WHERE restaurado_en IS NULL').n;

module.exports = { DIAS, guardar, restaurar, lista, pendientes, capturar };
