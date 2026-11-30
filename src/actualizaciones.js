'use strict';
/*
 * Actualizaciones de datos de la base de datos.
 *
 * Los cambios de estructura (tablas y columnas nuevas) se aplican solos al arrancar.
 * Los cambios de DATOS (marcar, mover o corregir registros que ya existen) van aquí: cada uno
 * tiene un identificador fijo, se aplica una sola vez y lo aprueba un administrador desde
 * Panel → Actualizaciones (o con «npm run actualizar-bbdd»). Antes de aplicar se guarda una
 * copia de la base de datos en data/copias/.
 *
 * Para añadir una: un objeto nuevo AL FINAL de LISTA con id único (fecha + nombre corto),
 * título, qué hace explicado para la junta, preview() (qué cambiaría, sin tocar nada) y run().
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { db, get, all, run, now, audit, tx } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS db_updates (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  applied_at  TEXT NOT NULL,
  applied_by  TEXT,
  result      TEXT,
  backup      TEXT
)`);

const eur = (c) => (c / 100).toFixed(2).replace('.', ',') + ' €';

const LISTA = [
  {
    id: '2026-12-01-felino-gastos-no-contabilizar',
    title: 'Can Bonastre Felino: gastos actuales sin contabilizar',
    description: 'Marca todas las esterilizaciones y gastos veterinarios que ya hay como «no contabilizar» y quita sus apuntes de Contabilidad (Resumen y Movimientos). '
      + 'Los registros, importes y facturas de Can Bonastre Felino no se tocan. Los que estén en un periodo de Contabilidad ya cerrado se quedan como están. '
      + 'A partir de aquí cada gasto se contabiliza con su casilla.',
    preview() {
      const S = all('SELECT id, cost_cents, ledger_id FROM sterilizations WHERE want_ledger = 1 OR ledger_id IS NOT NULL');
      const G = all('SELECT id, cost_cents, ledger_id FROM vet_expenses WHERE want_ledger = 1 OR ledger_id IS NOT NULL');
      const apuntes = [...S, ...G].filter((r) => r.ledger_id && get('SELECT id FROM ledger WHERE id = ?', r.ledger_id));
      const total = apuntes.reduce((a, r) => a + (get('SELECT amount_cents FROM ledger WHERE id = ?', r.ledger_id).amount_cents || 0), 0);
      return {
        n: S.length + G.length,
        lines: [
          `${S.length} esterilización(es) y ${G.length} gasto(s) veterinario(s) pasan a «no contabilizar».`,
          `${apuntes.length} apunte(s) salen de Contabilidad (${eur(total)} en gastos).`,
        ],
      };
    },
    run(user) {
      const Ster = require('./esterilizaciones');
      const Gat = require('./gatos');
      let s = 0; let g = 0; const notes = [];
      for (const r of all('SELECT id FROM sterilizations WHERE want_ledger = 1 OR ledger_id IS NOT NULL')) {
        const x = Ster.setLedger(Ster.byId(r.id), false, user); s++; notes.push(...x.notes);
      }
      for (const r of all('SELECT id FROM vet_expenses WHERE want_ledger = 1 OR ledger_id IS NOT NULL')) {
        const x = Gat.setExpenseLedger(Gat.expenseById(r.id), false, user); g++; notes.push(...x.notes);
      }
      const left = get('SELECT COUNT(*) AS n FROM ledger WHERE id IN (SELECT ledger_id FROM sterilizations UNION SELECT ledger_id FROM vet_expenses)').n;
      return `${s} esterilización(es) y ${g} gasto(s) marcados como «no contabilizar».`
        + (left ? ` ${left} apunte(s) se quedan en Contabilidad porque su periodo está cerrado.` : ' Ningún apunte de Felino queda en Contabilidad.')
        + (notes.length ? ' ' + [...new Set(notes)].join(' ') : '');
    },
  },
];

const applied = () => new Map(all('SELECT * FROM db_updates').map((r) => [r.id, r]));

/** Pendientes, con lo que cambiarían */
function pending() {
  const done = applied();
  return LISTA.filter((u) => !done.has(u.id)).map((u) => {
    let pv;
    try { pv = u.preview(); } catch (e) { pv = { n: -1, lines: ['No se ha podido calcular: ' + e.message] }; }
    return { id: u.id, title: u.title, description: u.description, preview: pv };
  });
}
const pendingCount = () => { const done = applied(); return LISTA.filter((u) => !done.has(u.id)).length; };
const history = () => all('SELECT * FROM db_updates ORDER BY applied_at DESC');

function backup(id) {
  const dir = path.join(config.dataDir, 'copias');
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  const file = path.join(dir, `antes-${id}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

/** Aplica una actualización pendiente (copia de seguridad antes). Devuelve { ok, result, backup } */
function apply(id, user) {
  const u = LISTA.find((x) => x.id === id);
  if (!u) throw new Error('Esa actualización no existe.');
  if (get('SELECT id FROM db_updates WHERE id = ?', id)) throw new Error('Esa actualización ya estaba aplicada.');
  const file = backup(id);
  let result;
  try {
    // Todo o nada: si algo falla, la base de datos queda como estaba
    result = tx(() => {
      const r = String(u.run(user || { id: null, email: 'consola' }) || 'Hecho.');
      run('INSERT INTO db_updates (id, title, applied_at, applied_by, result, backup) VALUES (?, ?, ?, ?, ?, ?)',
        u.id, u.title, now(), user ? user.email || user.name : 'consola', r, path.basename(file));
      return r;
    });
  } catch (e) {
    throw new Error(`No se ha aplicado (no se ha cambiado nada): ${e.message}`);
  }
  if (user && user.id) audit(user, 'actualizacion_bbdd', `${u.id}: ${result}`.slice(0, 500));
  return { ok: true, result, backup: path.basename(file) };
}

module.exports = { LISTA, pending, pendingCount, history, apply };
