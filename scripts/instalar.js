'use strict';
// Instalador del portal en un servidor nuevo (o para cambiarlo de dominio).
// Uso:  npm run instalar
//       npm run instalar -- --dominio=new.canbonastre.org --datos=/ruta/datos-AAAAMMDD-HHMM.tar.gz
//
// Pregunta lo que falte y:
//   1. escribe el archivo .env (guarda una copia del anterior si existía);
//   2. carga los datos exportados con «npm run exportar-datos» (base de datos, subidas, justificantes y fotos)
//      o, si no se indican, crea una base de datos nueva y vacía;
//   3. deja apuntada la dirección pública para los enlaces de los correos;
//   4. si no hay ningún administrador, crea uno y muestra su contraseña provisional.
//
// El portal usa SQLite (un archivo, data/portal.db): no hace falta servidor de base de datos,
// ni usuario ni contraseña de base de datos.
// Todas las rutas son absolutas (/admin, /web/…, /s/<espacio>), así que para pasar más adelante
// de new.canbonastre.org a canbonastre.org basta con volver a ejecutar este script con el dominio nuevo
// (sin --datos) o cambiar BASE_DOMAIN y PUBLIC_URL en .env.
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  return m ? [m[1], m[2] === undefined ? 'si' : m[2]] : [a, 'si'];
}));
const yes = (v) => /^(s|si|sí|y|yes|1|true)$/i.test(String(v || '').trim());
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
async function ask(key, question, def) {
  if (args[key] !== undefined) return String(args[key]).trim();
  if (args.auto) return def;
  const a = (await rl.question(`${question}${def ? ` [${def}]` : ''}: `)).trim();
  return a || def;
}
const stamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

(async () => {
  console.log('\nInstalación del portal de la AAVV Can Bonastre\n');

  // ---------- 1. Datos del servidor ----------
  let dominio = (await ask('dominio', 'Dirección web (sin https://)', 'new.canbonastre.org')).toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+$/.test(dominio) || !dominio.includes('.')) { console.error(`Dirección no válida: ${dominio}`); process.exit(1); }
  const https = yes(await ask('https', '¿Se entra por HTTPS? (s/n)', 's'));
  const puerto = parseInt(await ask('puerto', 'Puerto interno del portal (el proxy Caddy/nginx apunta aquí)', '3000'), 10) || 3000;
  const dataRel = await ask('carpeta', 'Carpeta de datos', './data');
  const dataDir = path.resolve(root, dataRel);
  let datos = await ask('datos', 'Archivo de datos exportado (.tar.gz o carpeta; vacío = base de datos nueva)', '');
  datos = datos.replace(/^["']|["']$/g, '');
  const publicUrl = `${https ? 'https' : 'http'}://${dominio}`;

  // ---------- 2. .env ----------
  const envFile = path.join(root, '.env');
  const keep = {};
  if (fs.existsSync(envFile)) {
    // Se conservan las líneas que este script no gestiona (correo, pasarelas…)
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) keep[m[1]] = m[2];
    }
    fs.copyFileSync(envFile, `${envFile}.antes-${stamp()}`);
  }
  const MANAGED = ['BASE_DOMAIN', 'PUBLIC_SCHEME', 'PUBLIC_URL', 'PORT', 'PUBLIC_PORT', 'SINGLE_HOST', 'TRUST_PROXY', 'DATA_DIR', 'TZ',
    'PORTAL_SUBDOMAIN', 'USE_SUBDOMAINS', 'COOKIE_DOMAIN', 'PAYMENTS_ALLOW_TEST', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
  const extra = Object.entries(keep).filter(([k]) => !MANAGED.includes(k));
  const env = [
    '# Generado por «npm run instalar» el ' + new Date().toLocaleString('es-ES'),
    '# Un solo dominio con rutas absolutas: para cambiar de dominio basta con tocar BASE_DOMAIN y PUBLIC_URL.',
    `BASE_DOMAIN=${dominio}`,
    `PUBLIC_SCHEME=${https ? 'https' : 'http'}`,
    `PUBLIC_URL=${publicUrl}`,
    `PORT=${puerto}`,
    'PUBLIC_PORT=',
    'SINGLE_HOST=1',
    'TRUST_PROXY=loopback',
    `DATA_DIR=${dataRel}`,
    'TZ=Europe/Madrid',
    ...(extra.length ? ['', '# Conservado del .env anterior', ...extra.map(([k, v]) => `${k}=${v}`)] : []),
    '',
  ].join('\n');
  fs.writeFileSync(envFile, env, { mode: 0o600 });
  console.log(`\n✔ .env escrito para ${publicUrl}`);

  // ---------- 3. Datos ----------
  fs.mkdirSync(dataDir, { recursive: true });
  const dbFile = path.join(dataDir, 'portal.db');
  if (datos) {
    const srcPath = path.resolve(datos);
    if (!fs.existsSync(srcPath)) { console.error(`No encuentro ${srcPath}`); process.exit(1); }
    if (fs.existsSync(dbFile)) {
      const ok = yes(await ask('sobrescribir', `Ya hay una base de datos en ${dbFile}. ¿Reemplazarla por la exportada? (se guarda una copia) (s/n)`, 'n'));
      if (!ok) { console.log('No se ha tocado la base de datos.'); datos = ''; }
      else {
        const bk = path.join(dataDir, 'copias');
        fs.mkdirSync(bk, { recursive: true });
        const st = stamp();
        for (const ext of ['', '-wal', '-shm']) {
          if (fs.existsSync(dbFile + ext)) fs.renameSync(dbFile + ext, path.join(bk, `antes-instalar-${st}.db${ext}`));
        }
        console.log(`✔ Base de datos anterior guardada en ${bk}`);
      }
    }
    if (datos) {
      let from = srcPath;
      let tmp = null;
      if (fs.statSync(srcPath).isFile()) {
        tmp = fs.mkdtempSync(path.join(dataDir, '.importar-'));
        // Rutas relativas: el tar de Git en Windows confunde «C:» con un servidor remoto
        execFileSync('tar', ['-xzf', path.relative(dataDir, srcPath), '-C', path.basename(tmp)], { cwd: dataDir, stdio: 'inherit' });
        from = tmp;
      }
      if (!fs.existsSync(path.join(from, 'portal.db'))) { console.error('El archivo exportado no contiene portal.db'); process.exit(1); }
      fs.copyFileSync(path.join(from, 'portal.db'), dbFile);
      for (const dir of ['uploads', 'justificantes', 'fotos']) {
        if (fs.existsSync(path.join(from, dir))) fs.cpSync(path.join(from, dir), path.join(dataDir, dir), { recursive: true });
      }
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      console.log(`✔ Datos cargados desde ${path.basename(srcPath)}`);
    }
  } else if (!fs.existsSync(dbFile)) {
    console.log('✔ Se creará una base de datos nueva y vacía');
  }

  // ---------- 4. Ajustes y administrador ----------
  // Se carga el portal con la configuración recién escrita (crea o actualiza las tablas)
  Object.assign(process.env, { BASE_DOMAIN: dominio, PUBLIC_SCHEME: https ? 'https' : 'http', PUBLIC_URL: publicUrl,
    PORT: String(puerto), PUBLIC_PORT: '', SINGLE_HOST: '1', DATA_DIR: dataDir });
  const { get, all, run, now, setSetting, getSetting } = require('../src/db');
  setSetting('public_base_url', publicUrl);
  console.log(`✔ Enlaces de los correos: ${getSetting('public_base_url')}`);

  const admins = all("SELECT email FROM users WHERE role = 'admin' AND status = 'activo'");
  if (admins.length) {
    console.log(`✔ Administradores: ${admins.length} (entran con su correo y contraseña de siempre)`);
  } else {
    const { isEmail, randomPassword } = require('../src/util');
    const { hashPassword } = require('../src/auth');
    let email = '';
    email = (await ask('admin', 'Correo del administrador', '')).toLowerCase();
    while (!isEmail(email)) {
      if (args.auto || args.admin !== undefined) { console.error('La base de datos no tiene administrador: indica un correo válido (--admin=correo@dominio).'); process.exit(1); }
      email = (await rl.question('Correo del administrador: ')).trim().toLowerCase();
    }
    const password = randomPassword(14);
    const u = get('SELECT id FROM users WHERE email = ?', email);
    if (u) run("UPDATE users SET role = 'admin', status = 'activo', password_hash = ? WHERE id = ?", hashPassword(password), u.id);
    else run("INSERT INTO users (email, name, password_hash, role, status, created_at) VALUES (?, 'Administración', ?, 'admin', 'activo', ?)", email, hashPassword(password), now());
    console.log(`✔ Administrador ${email} · contraseña provisional: ${password}  (cámbiala al entrar)`);
  }
  rl.close();

  console.log(`
Listo. Para arrancarlo:
  npm install --omit=dev
  npm start                 (o el servicio de systemd: deploy/portal-canbonastre.service)

El proxy (Caddy o nginx) debe enviar ${dominio} a http://127.0.0.1:${puerto}. Con Caddy basta con:
  ${dominio} {
      encode zstd gzip
      reverse_proxy 127.0.0.1:${puerto}
  }
`);
  process.exit(0);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
