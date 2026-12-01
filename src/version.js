'use strict';
/*
 * Versión del portal y notas de versión (notas-version.json, la más nueva primero).
 *
 * Numeración: cada versión nueva suma 1 al último número (1.0.1, 1.0.2 … 1.0.99).
 * Después de 1.0.99 viene 1.1.0; después de 1.99.99, 2.0.0; y así sucesivamente.
 * Para publicar una versión: npm run nueva-version -- "Título" "Cambio 1" "Cambio 2" …
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'notas-version.json');

function notas() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; }
}

/** Siguiente versión: 1.0.5 → 1.0.6 · 1.0.99 → 1.1.0 · 1.99.99 → 2.0.0 */
function siguiente(v) {
  let [ma, mi, pa] = String(v || '1.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  pa += 1;
  if (pa > 99) { pa = 0; mi += 1; }
  if (mi > 99) { mi = 0; ma += 1; }
  return `${ma}.${mi}.${pa}`;
}

/** Versión para mostrar: «1.1» en vez de «1.1.0» */
const corta = (v) => String(v).replace(/\.0$/, '');

const lista = notas();
const VERSION = (lista[0] && lista[0].version) || require('../package.json').version;

module.exports = { FILE, VERSION, notas, siguiente, corta };
