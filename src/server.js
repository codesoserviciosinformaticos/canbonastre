'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const { get, run, now, allSettings } = require('./db');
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
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'self' " +
    `${config.scheme}://*.${config.baseDomain}${config.portSuffix} ${config.scheme}://${config.baseDomain}${config.portSuffix}; frame-ancestors 'self'`);
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '7d' }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(auth.parseCookies);
app.use(auth.loadSession);
app.use(auth.flash);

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
    fmtDay: util.fmtDay,
    toLocalInput: util.toLocalInput,
    paragraphs: util.paragraphs,
    currentUrl: `${req.protocol}://${req.get('host')}${req.originalUrl}`,
    path: req.path,
    space: null,
    base: '',
    title: null,
  });
  next();
});

app.use(auth.csrf);

// ---------- Resolución de host → portal o espacio ----------
app.use((req, res, next) => {
  const host = (req.hostname || '').toLowerCase();
  const base = config.baseDomain;
  req.hostKind = 'portal';
  if (host.endsWith('.' + base) && host !== config.portalHost && host !== 'www.' + base) {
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

// Login/registro en cualquier host
app.use(require('./routes/auth'));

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

app.listen(config.port, () => {
  console.log(`Portal vecinal escuchando en el puerto ${config.port}`);
  console.log(`  Portal:  ${config.portalUrl('/')}`);
  console.log(`  Admin:   ${config.portalUrl('/admin')}`);
  console.log(`  Espacios: ${config.spaceUrl('<subdominio>')}`);
});
