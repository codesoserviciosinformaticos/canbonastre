'use strict';
// Actualizaciones de datos pendientes de la base de datos, desde la consola.
//   npm run actualizar-bbdd              → lista las pendientes y lo que cambiarían (no toca nada)
//   npm run actualizar-bbdd -- --aplicar → las aplica todas, por orden (con copia de seguridad antes de cada una)
// Lo normal es aprobarlas desde el panel: Panel → Sistema → Actualizaciones.
const U = require('../src/actualizaciones');

const apply = process.argv.includes('--aplicar');
const pend = U.pending();
if (!pend.length) { console.log('✔ La base de datos está al día: no hay actualizaciones pendientes.'); process.exit(0); }

console.log(`\n${pend.length} actualización(es) pendiente(s):\n`);
for (const u of pend) {
  console.log(`• ${u.title}  [${u.id}]`);
  for (const l of u.preview.lines) console.log(`    ${l}`);
}
if (!apply) {
  console.log('\nNo se ha cambiado nada. Apruébalas en Panel → Sistema → Actualizaciones, o aquí con:  npm run actualizar-bbdd -- --aplicar\n');
  process.exit(0);
}
console.log('');
for (const u of pend) {
  try {
    const r = U.apply(u.id, null);
    console.log(`✔ ${u.title}: ${r.result}  (copia previa: data/copias/${r.backup})`);
  } catch (e) {
    console.error(`✘ ${u.title}: ${e.message}`);
    process.exit(1);
  }
}
process.exit(0);
