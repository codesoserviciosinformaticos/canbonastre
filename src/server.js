'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const { get, all, run, now, allSettings } = require('./db');
const auth = require('./auth');
const util = require('./util');

const app = express();
app.set('trust proxy', config.trustProxy);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.disable('x-powered-by');

// ---------- Primer administrador ----------
if (!get("SELECT id FROM users WHERE role = 'admin'")) {
  const email = (config.adminEmail || 'admin@' + config.baseDomain).toLowerCase();
  const pw = config.adminPassword || util.randomPassword(14);
  run(`INSERT INTO users (email, name, password_hash, role, status, created_at) VALUES (?, 'Administración', ?, 'admin', 'activo', ?)
       ON CONFLICT(email) DO UPDATE SET role = 'admin', status = 'activo'`, email, auth.hashPassword(pw), now());
  console.log('\n  Administrador creado:');
  console.log(`    email:      ${email}`);
  console.log(`    contraseña: ${config.adminPassword ? '(la de ADMIN_PASSWORD)' : pw}`);
  console.log('  Cámbiala al entrar en «Mi cuenta».\n');
}

// ---------- Endpoint para Caddy on-demand TLS ----------
// Caddy pregunta aquí antes de emitir un certificado para un subdominio nuevo.
// Solo responde a peticiones desde la propia máquina.
app.get('/_tls-check', (req, res) => {
  const ip = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return res.sendStatus(403);
  const domain = String(req.query.domain || '').toLowerCase();
  if (domain === config.baseDomain || domain === config.portalHost || domain === 'www.' + config.baseDomain) return res.sendStatus(200);
  if (domain.endsWith('.' + config.baseDomain)) {
    const sub = domain.slice(0, -(config.baseDomain.length + 1));
    if (get('SELECT id FROM spaces WHERE slug = ?', sub)) return res.sendStatus(200);
  }
  res.sendStatus(404);
});

// ---------- Cabeceras de seguridad ----------
const payments = require('./payments');
const members = require('./members');
app.use((req, res, next) => {
  const self = config.singleHost ? '' : `${config.scheme}://*.${config.baseDomain}${config.portSuffix} ${config.scheme}://${config.baseDomain}${config.portSuffix}`;
  // form-action limita a dónde pueden enviar (y redirigir) los formularios: el dominio y la pasarela de pago activa
  const payHosts = payments.current().formActionHosts.join(' ');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org https://www.ign.es; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com; object-src 'none'; base-uri 'self'; " +
    `form-action 'self' ${self} ${payHosts}; frame-ancestors 'none'`);
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// ---------- Webhooks de la pasarela de pago ----------
// Van ANTES de los parsers y del CSRF: la pasarela firma el cuerpo original y cada módulo debe verificar esa firma.
app.post('/pagos/webhook/gw/:id', express.raw({ type: '*/*', limit: '1mb' }), (req, res, next) => {
  const p = payments.get('gw:' + String(req.params.id).replace(/\D/g, ''));
  if (!p || !p.webhook || p.id === 'manual') return res.sendStatus(404);
  Promise.resolve(p.webhook(req, res)).catch(next);
});
app.post('/pagos/webhook/:provider', express.raw({ type: '*/*', limit: '1mb' }), (req, res, next) => {
  const p = payments.providers[req.params.provider];
  if (!p || !p.webhook || !p.available()) return res.sendStatus(404);
  Promise.resolve(p.webhook(req, res)).catch(next);
});

// Versión de los ficheros estáticos (cambia al modificarlos) para evitar CSS/JS antiguos en caché
const fs = require('fs');
// Todos los .css y .js de public/ cuentan: así cualquier script cambiado se descarga de nuevo
const assetVersion = (() => {
  const h = require('crypto').createHash('sha1');
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(css|js)$/.test(e.name)) { const st = fs.statSync(p); h.update(p + st.size + ':' + st.mtimeMs); }
  } };
  walk(path.join(__dirname, '..', 'public'));
  return h.digest('hex').slice(0, 12);
})();
app.locals.assetV = assetVersion;
app.locals.appVersion = require('./version').VERSION; // versión del portal (notas-version.json)
app.locals.CBS = require('../public/js/estilo-comun'); // tipografías, cabecera y efectos del editor visual

app.use('/static/vendor/leaflet', express.static(path.join(__dirname, '..', 'node_modules', 'leaflet', 'dist'), { maxAge: '30d' }));
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '7d' }));
// Subida de imágenes del panel (cuerpo binario; el control de acceso y del formato se hace en la ruta)
app.post('/admin/felino/esterilizaciones/foto', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '8mb' }));
app.post('/admin/felino/esterilizaciones/factura', express.raw({ type: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], limit: '10mb' }));
app.post('/admin/contabilidad/justificante', express.raw({ type: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'], limit: '8mb' }));
app.post('/admin/web/imagen', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], limit: '6mb' }));
app.post('/admin/web/video', express.raw({ type: ['video/mp4', 'video/webm'], limit: '40mb' }));
// Las secciones de la web pueden tener textos largos
app.use('/admin/web', express.urlencoded({ extended: false, limit: '1mb' }));
app.use('/colaborar', express.urlencoded({ extended: false, limit: '600kb' })); // logotipo (máx. 300 KB) en base64
app.use(/^\/(cuenta|admin\/vecinos\/\d+)\/foto$/, express.urlencoded({ extended: false, limit: '700kb' })); // foto (máx. 400 KB) en base64
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
// Casilla única de aceptación de los formularios públicos: cubre la confirmación de edad, las condiciones
// y la política de privacidad que su texto enumera (views/partials/consent.ejs). El cobro recurrente va aparte.
app.use((req, res, next) => {
  if (req.body && !Buffer.isBuffer(req.body) && req.body.accept === '1') {
    for (const k of ['age', 'adult', 'terms', 'consent']) if (req.body[k] === undefined) req.body[k] = '1';
  }
  next();
});
app.use(auth.parseCookies);
app.use(require('./i18n').middleware); // idioma de la web (es/ca)
app.use((req, res, next) => { res.locals.photoUrl = require('./photos').url; next(); });
app.use((req, res, next) => { res.locals.newCaptcha = () => require('./captcha').issue(res.locals.lang); next(); });
// Marca: colores y logotipo configurados en Ajustes
app.use((req, res, next) => { const b = require('./brand'); res.locals.brand = b.current(); res.locals.brandCss = b.css(res.locals.brand); next(); });
// Consentimiento de cookies (cb_cookies = "1.<preferencias 0|1>"). null = aún no ha decidido → se muestra el aviso
app.use((req, res, next) => {
  const m = /^1\.([01])$/.exec(String(req.cookies.cb_cookies || ''));
  res.locals.cookieConsent = m ? { pref: m[1] === '1' } : null;
  res.locals.cookieDomain = config.cookieDomain || '';
  // La cookie «vista» (versión anterior) ya no se usa: se borra si alguien la tiene guardada
  const VIEW = require('./web').VIEW_COOKIE;
  if (req.cookies[VIEW] && req.method === 'GET' && !req.path.startsWith('/static')) res.clearCookie(VIEW, { domain: config.cookieDomain, path: '/' });
  next();
});
app.use(auth.loadSession);
app.use((req, res, next) => {
  let m = false;
  try { m = !!(req.user && require('./members').isCurrentMember(req.user.id)); } catch { m = false; }
  res.locals.isMember = m;
  res.locals.waSocios = m ? (require('./db').getSetting('whatsapp_socios_url') || '') : '';
  res.locals.wd = require('./participation'); // datos de los elementos automáticos del editor visual
  next();
});
app.use(auth.flash);

// Las páginas con sesión iniciada no se guardan en cachés intermedias ni en el historial compartido
app.use((req, res, next) => {
  if (req.user || req.path.startsWith('/admin')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// Menú superior del portal: un apartado por espacio publicado, en orden fijo por tipo
const NAV_ORDER = { votacion: 1, peticion: 2, sugerencias: 3, registro: 4, socios: 5 };
function navSpaces() {
  return all("SELECT id, slug, type, title, title_ca FROM spaces WHERE status = 'activo'").map((x) => require('./i18n').space(x))
    .sort((x, y) => (NAV_ORDER[x.type] - NAV_ORDER[y.type]) || x.title.localeCompare(y.title));
}

// Enlaces a los espacios de alta (si existen y están publicados)
function signupUrls() {
  const s = get("SELECT slug FROM spaces WHERE type = 'socios' AND status = 'activo' ORDER BY id LIMIT 1");
  const v = get("SELECT slug FROM spaces WHERE type = 'registro' AND status = 'activo' ORDER BY id LIMIT 1");
  return { sociosUrl: s ? config.spaceUrl(s.slug) : null, vecinosUrl: v ? config.spaceUrl(v.slug) : null };
}

// ---------- Variables para las plantillas ----------
app.use((req, res, next) => {
  Object.assign(res.locals, {
    user: req.user,
    isStaff: auth.isStaff(req.user),
    site: allSettings(),
    portalUrl: config.portalUrl,
    spaceUrl: config.spaceUrl,
    cfg: { baseDomain: config.baseDomain, useSubdomains: config.useSubdomains },
    TYPES: util.TYPES,
    STATE: util.ITEM_STATE_LABEL,
    SUGGESTION_STATUS: util.SUGGESTION_STATUS,
    fmtDate: util.fmtDate,
    fmtMoney: util.fmtMoney,
    MEMBER_STATUS: util.MEMBER_STATUS,
    can: (perm) => auth.can(req.user, perm),
    ...signupUrls(),
    icon: require('./icons').icon,
    navSpaces: navSpaces(),
    fmtDay: util.fmtDay,
    toLocalInput: util.toLocalInput,
    paragraphs: util.paragraphs,
    currentUrl: `${req.protocol}://${req.get('host')}${req.originalUrl}`,
    path: req.path,
    space: null,
    base: '',
    title: null,
  });
  // Web de la asociación
  const webLib = require('./web');
  res.locals.webFooter = () => require('./pie').forView(require('./i18n').current());
  res.locals.webMode = webLib.viewOf(req) === 'web';
  if (res.locals.webMode) {
    res.locals.webMenu = webLib.menu();
    res.locals.isExternal = webLib.isExternal;
    res.locals.buttonize = webLib.buttonize;
    res.locals.sponsors = webLib.home().sponsors;
  }
  next();
});

app.use(auth.csrf);

// ---------- Resolución de host → portal o espacio ----------
app.use((req, res, next) => {
  const host = (req.hostname || '').toLowerCase();
  const base = config.baseDomain;
  req.hostKind = 'portal';
  // En producción solo se atiende el dominio propio (evita usos con cabeceras Host falsas)
  if (!config.isLocal && !config.singleHost && host !== base && !host.endsWith('.' + base)) return res.redirect(301, config.portalUrl('/'));
  if (!config.singleHost && host.endsWith('.' + base) && host !== config.portalHost && host !== 'www.' + base) {
    const sub = host.slice(0, -(base.length + 1));
    if (sub.includes('.')) {
      return res.status(404).render('error', { title: 'Dirección no válida', message: 'Esta dirección no existe.' });
    }
    if (sub === 'admin' || sub === 'panel') return res.redirect(config.portalUrl('/admin'));
    if (config.reserved.has(sub)) return res.redirect(config.portalUrl('/'));
    const space = get('SELECT * FROM spaces WHERE slug = ?', sub);
    if (!space) {
      return res.status(404).render('error', {
        title: 'Espacio no encontrado',
        message: `No existe ningún espacio en ${host}.`,
        link: { href: config.portalUrl('/'), text: 'Ir al portal vecinal' },
      });
    }
    req.hostKind = 'space';
    req.space = space;
  }
  next();
});

// Login/registro y páginas legales en cualquier host
app.use(require('./routes/auth'));
app.use(require('./routes/legal'));
app.use(require('./routes/checkout'));
app.use(require('./routes/tools'));

// Cambiar el idioma de la web (castellano / catalán). Es una preferencia que pide el propio visitante.
// Fotos de perfil: privadas (solo la persona y la junta con permiso)
app.get('/foto/:file', (req, res) => require('./photos').serve(req, res));

app.get('/idioma/:lang', (req, res) => {
  const i18n = require('./i18n');
  const lang = i18n.LANGS[req.params.lang] ? req.params.lang : 'es';
  const pref = res.locals.cookieConsent && res.locals.cookieConsent.pref; // persistente solo si se aceptan las preferencias
  res.cookie(i18n.COOKIE, lang, { httpOnly: true, sameSite: 'lax', secure: config.secureCookies, domain: config.cookieDomain, path: '/', ...(pref ? { maxAge: 365 * 86400_000 } : {}) });
  res.redirect(util.safeNext(String(req.query.next || '/').replace(/([?&])lang=(es|ca)&?/, '$1').replace(/[?&]$/, ''), '/', req));
});

// Enlaces antiguos de «versión anterior»: ya solo hay una versión. Se borra la preferencia y se vuelve a la página.
app.get('/vista/:modo', (req, res) => {
  res.clearCookie(require('./web').VIEW_COOKIE, { domain: config.cookieDomain, path: '/' });
  res.redirect(util.safeNext(req.query.next, '/', req));
});

// Imágenes subidas desde el panel (secciones de la web)
app.use('/media', express.static(path.join(config.dataDir, 'uploads'), {
  maxAge: '30d', index: false, dotfiles: 'deny',
  setHeaders: (res) => res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"),
}));

const spaceRouter = require('./routes/space');
const portalRouter = require('./routes/portal');
app.use((req, res, next) => (req.hostKind === 'space' ? spaceRouter(req, res, next) : portalRouter(req, res, next)));

// ---------- 404 y errores ----------
app.use((req, res) => {
  res.status(404).render('error', { title: 'Página no encontrada', message: 'La página que buscas no existe.' });
});

app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Error', message: 'Ha ocurrido un error inesperado. Si se repite, avisa a la junta.' });
});

// ---------- Tarea periódica: renovaciones y vencimientos de cuotas ----------
setTimeout(() => members.sweep(), 5_000).unref();
// Conservación de datos: las firmas se anonimizan al acabar su plazo (por defecto, un año tras el cierre)
setTimeout(() => require('./petitions').sweep(), 8_000).unref();
setInterval(() => require('./petitions').sweep(), 6 * 3600_000).unref();
setTimeout(() => require('./sigconfirm').sweep(), 9_000).unref();
setInterval(() => require('./sigconfirm').sweep(), 6 * 3600_000).unref();
// Donaciones mensuales de Can Bonastre Felino: renovaciones e impagos
setTimeout(() => require('./donations').sweep(), 12_000).unref();
setInterval(() => require('./donations').sweep(), 3600_000).unref();
setTimeout(() => require('./colaboradores').sweep(), 15_000).unref();
setInterval(() => require('./gifts').sweep(), 6 * 3600_000).unref();
setInterval(() => require('./colaboradores').sweep(), 24 * 3600_000).unref();
setInterval(() => members.sweep(), 3600_000).unref();

app.listen(config.port, () => {
  console.log(`Portal vecinal escuchando en el puerto ${config.port}`);
  console.log(`  Portal:  ${config.portalUrl('/')}`);
  console.log(`  Admin:   ${config.portalUrl('/admin')}`);
  console.log(`  Espacios: ${config.spaceUrl('<subdominio>')}`);
});
