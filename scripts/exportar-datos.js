'use strict';
// Empaqueta los datos actuales del portal para llevarlos a otro servidor.
// Uso:  npm run exportar-datos            (desde la carpeta del portal, con el portal en marcha o parado)
//
// Crea data/exportar/datos-AAAAMMDD-HHMM.tar.gz con:
//   portal.db       base de datos completa (vecinos, socios, colonias, web, ajustes y la clave interna)
//   uploads/        imágenes y archivos subidos desde el panel
//   justificantes/  facturas y justificantes de contabilidad
//   fotos/          fotos de colonias y gatos
// Contiene datos personales: no lo subas a GitHub ni lo envíes por correo sin cifrar.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const dataDir = path.resolve(root, process.env.DATA_DIR || 'data');
const src = path.join(dataDir, 'portal.db');
if (!fs.existsSync(src)) { console.error(`No encuentro la base de datos en ${src}`); process.exit(1); }

const d = new Date(); const p = (n) => String(n).padStart(2, '0');
const name = `datos-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
const outDir = path.join(dataDir, 'exportar');
const work = path.join(outDir, name);
fs.mkdirSync(work, { recursive: true });

// Copia coherente aunque el portal esté funcionando (incluye lo pendiente del WAL)
const dbCopy = path.join(work, 'portal.db');
new DatabaseSync(src, { readOnly: true }).exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`);

const DIRS = ['uploads', 'justificantes', 'fotos'];
for (const dir of DIRS) {
  const from = path.join(dataDir, dir);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(work, dir), { recursive: true });
}

const chk = new DatabaseSync(dbCopy, { readOnly: true });
const n = {};
for (const t of ['users', 'members', 'colonies', 'cats', 'pages']) { try { n[t] = chk.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; } catch { n[t] = 0; } }
const count = (t) => n[t];
const nf = {};
for (const dir of DIRS) { try { nf[dir] = fs.readdirSync(path.join(work, dir), { recursive: true }).filter((f) => fs.statSync(path.join(work, dir, f)).isFile()).length; } catch { nf[dir] = 0; } }
const files = (dir) => nf[dir];
chk.close();

const tgz = path.join(outDir, name + '.tar.gz');
try {
  // Rutas relativas: el tar de Git en Windows confunde «C:» con un servidor remoto
  execFileSync('tar', ['-czf', name + '.tar.gz', '-C', name, '.'], { cwd: outDir, stdio: 'ignore' });
  fs.rmSync(work, { recursive: true, force: true });
} catch {
  console.log('(No se ha podido comprimir: queda la carpeta sin comprimir, que el instalador también acepta.)');
}
const out = fs.existsSync(tgz) ? tgz : work;
const size = fs.existsSync(tgz) ? (fs.statSync(tgz).size / 1048576).toFixed(1) + ' MB' : '';

console.log(`
Datos exportados: ${out} ${size}
  Usuarios: ${count('users')} · Socios: ${count('members')} · Colonias: ${count('colonies')} · Gatos: ${count('cats')} · Páginas web: ${count('pages')}
  Archivos: ${files('uploads')} subidos · ${files('justificantes')} justificantes · ${files('fotos')} fotos

En el servidor nuevo:
  1. Copia este archivo (por SFTP/scp, no por GitHub: contiene datos personales).
  2. En la carpeta del portal:  npm run instalar -- --datos=/ruta/${path.basename(out)}
`);
