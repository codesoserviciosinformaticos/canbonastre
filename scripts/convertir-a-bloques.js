'use strict';
// Pasa toda la web al formato del editor visual: la portada y cada página quedan como secciones con
// columnas y elementos (títulos, textos, imágenes, botones…) que se editan y se mueven arrastrando.
// Antes de tocar nada guarda una copia completa de la base de datos en data/copias/.
// Uso: node scripts/convertir-a-bloques.js            → solo enseña lo que haría
//      node scripts/convertir-a-bloques.js --aplicar  → hace la copia de seguridad y convierte
const path = require('path');
const fs = require('fs');
const config = require('../src/config');
const { db, get, all, run, setSetting, getSetting } = require('../src/db');
const blocks = require('../src/blocks');
const conv = require('../src/convertir');
const { sanitize } = require('../src/html');

const apply = process.argv.includes('--aplicar');
const LEGACY = new Set(['text', 'image_text', 'quote', 'cta', 'button', 'spacer', 'stats', 'cards', 'columns']);
const plan = [];

// Portada (castellano y catalán)
const home = { es: conv.homeBlocks('es'), ca: conv.homeBlocks('ca') };
plan.push(`Portada: ${home.es.length} secciones (y su versión en catalán)${getSetting('web_home_blocks') ? ' · sustituye la portada guardada en el editor' : ''}`);

// Páginas
const updates = [];
for (const p of all("SELECT * FROM pages WHERE kind = 'page' ORDER BY id")) {
  const u = { id: p.id, slug: p.slug };
  for (const lang of ['es', 'ca']) {
    const bk = lang === 'ca' ? 'blocks_ca' : 'blocks'; const ck = lang === 'ca' ? 'content_ca' : 'content'; const lk = lang === 'ca' ? 'lead_ca' : 'lead';
    const title = (lang === 'ca' && p.title_ca) || p.title;
    let list = null;
    try { list = p[bk] ? JSON.parse(p[bk]) : null; } catch { list = null; }
    if (list && list.length) {
      if (list.some((b) => LEGACY.has(b.type))) { u[bk] = conv.legacyToRows(list); u.note = (u.note || '') + ` ${lang}: bloques antiguos → secciones`; }
    } else if (p[ck] && String(p[ck]).trim()) {
      const r = conv.contentToBlocks(p[ck], title, p);
      if (r.blocks.length) { u[bk] = r.blocks; u.classic = true; if (r.lead && !p[lk]) u[lk] = r.lead; u.note = (u.note || '') + ` ${lang}: texto → ${r.blocks[0].cols[0].widgets.length} elementos`; }
    }
  }
  if (u.blocks || u.blocks_ca) { updates.push(u); plan.push(`Página «${p.slug}»:${u.note}`); }
}

console.log(plan.join('\n'));
if (!apply) { console.log('\n(Solo vista previa. Para convertir: node scripts/convertir-a-bloques.js --aplicar)'); process.exit(0); }

// Copia de seguridad completa antes de cambiar nada
const dir = path.join(config.dataDir, 'copias');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `pre-bloques-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.db`);
db.exec(`VACUUM INTO '${file.split(path.sep).join('/').replace(/'/g, "''")}'`);
console.log('\nCopia de seguridad:', file);

db.exec('BEGIN');
try {
  setSetting('web_home_blocks', JSON.stringify(home.es));
  setSetting('web_home_blocks_ca', JSON.stringify(home.ca));
  for (const u of updates) {
    if (u.blocks) run('UPDATE pages SET blocks = ?, summary = COALESCE(summary, ?) WHERE id = ?', JSON.stringify(u.blocks), blocks.summary(u.blocks), u.id);
    if (u.blocks_ca) run('UPDATE pages SET blocks_ca = ? WHERE id = ?', JSON.stringify(u.blocks_ca), u.id);
    if (u.lead) run('UPDATE pages SET lead = ? WHERE id = ?', u.lead, u.id);
    if (u.lead_ca) run('UPDATE pages SET lead_ca = ? WHERE id = ?', u.lead_ca, u.id);
    // La columna lateral y las tarjetas de subpáginas ya van como elementos dentro de la página
    if (u.classic) run('UPDATE pages SET show_aside = 0, show_children = 0 WHERE id = ?', u.id);
  }
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }
void sanitize;
console.log(`Hecho: portada + ${updates.length} páginas convertidas.`);
