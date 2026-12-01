'use strict';
// Publica una versión nueva: suma 1 (1.0.7 → 1.0.8; 1.0.99 → 1.1.0), la anota en
// notas-version.json con sus cambios y actualiza package.json.
//   npm run nueva-version -- "Título" "Cambio 1" "Cambio 2" …
//   npm run nueva-version -- --ver      → muestra la versión actual y cuál sería la siguiente
const fs = require('fs');
const path = require('path');
const V = require('../src/version');

const args = process.argv.slice(2);
const actual = V.VERSION;
const nueva = V.siguiente(actual);
if (args[0] === '--ver' || !args.length) {
  console.log(`Versión actual: ${actual} · la siguiente será ${nueva}`);
  if (!args.length) console.log('Uso: npm run nueva-version -- "Título" "Cambio 1" "Cambio 2" …');
  process.exit(0);
}
const [titulo, ...cambios] = args.map((s) => s.trim()).filter(Boolean);
if (!cambios.length) { console.error('Indica al menos un cambio después del título.'); process.exit(1); }

const d = new Date(); const p = (n) => String(n).padStart(2, '0');
const lista = V.notas();
lista.unshift({ version: nueva, fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, titulo, cambios });
fs.writeFileSync(V.FILE, JSON.stringify(lista, null, 2) + '\n');

fs.writeFileSync(path.join(__dirname, '..', 'views', 'partials', '_version.ejs'), nueva + '\n');

const pkgFile = path.join(__dirname, '..', 'package.json');
const pkg = fs.readFileSync(pkgFile, 'utf8');
fs.writeFileSync(pkgFile, pkg.replace(/"version":\s*"[^"]*"/, `"version": "${nueva}"`));
console.log(`✔ Versión ${actual} → ${nueva}: ${titulo}`);
