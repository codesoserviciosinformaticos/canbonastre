'use strict';
process.env.TZ = process.env.TZ || 'Europe/Madrid';
const path = require('path');

const env = process.env;
const baseDomain = (env.BASE_DOMAIN || 'localhost').toLowerCase().replace(/^\.+|\.+$/g, '');
const port = parseInt(env.PORT || '3000', 10);
const isLocal = baseDomain === 'localhost';
// Acceso provisional por IP (sin dominio): sin subdominios, enlaces relativos y cookies del propio host
const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(baseDomain);
// Un solo host con rutas absolutas (/admin, /web/…, /s/<espacio>): el mismo código funciona
// en new.canbonastre.org, en canbonastre.org o por IP sin tocar nada. Es lo predeterminado con dominio;
// SINGLE_HOST=0 vuelve al modo de un subdominio por espacio (en localhost es al revés: SINGLE_HOST=1 lo activa).
const singleHost = isIp || (isLocal ? env.SINGLE_HOST === '1' : env.SINGLE_HOST !== '0');
const scheme = env.PUBLIC_SCHEME || (isLocal || isIp ? 'http' : 'https');
const publicPort = env.PUBLIC_PORT !== undefined && env.PUBLIC_PORT !== ''
  ? env.PUBLIC_PORT
  : (isLocal || isIp ? String(port) : '');
const portSuffix = publicPort && !['80', '443'].includes(publicPort) ? ':' + publicPort : '';
const portalSub = singleHost ? '' : (env.PORTAL_SUBDOMAIN !== undefined ? env.PORTAL_SUBDOMAIN.trim().toLowerCase() : 'portal');
const portalHost = portalSub ? `${portalSub}.${baseDomain}` : baseDomain;
const useSubdomains = !singleHost && env.USE_SUBDOMAINS !== '0';
const cookieDomain = singleHost ? undefined : (env.COOKIE_DOMAIN !== undefined
  ? (env.COOKIE_DOMAIN || undefined)
  : (baseDomain.includes('.') ? '.' + baseDomain : undefined));

// Subdominios que nunca pueden usarse para un espacio
const RESERVED = new Set([
  'www', 'portal', 'admin', 'administracion', 'panel', 'api', 'static', 'cdn', 'assets',
  'mail', 'correo', 'webmail', 'smtp', 'imap', 'pop', 'pop3', 'ftp', 'sftp', 'ssh',
  'cpanel', 'whm', 'plesk', 'ns', 'ns1', 'ns2', 'ns3', 'dns', 'mx',
  'autodiscover', 'autoconfig', 'localhost', 'dev', 'test', 'staging', 'login', 'auth', 'cuenta',
]);
if (portalSub) RESERVED.add(portalSub);

function portalUrl(p = '/') {
  // Por IP todo vive en un único host: enlaces relativos (funcionan igual desde la red local y desde internet)
  if (singleHost) return p;
  return `${scheme}://${portalHost}${portSuffix}${p}`;
}

function spaceUrl(slug, p = '/') {
  if (useSubdomains) return `${scheme}://${slug}.${baseDomain}${portSuffix}${p}`;
  return portalUrl(`/s/${slug}${p === '/' ? '' : p}`);
}

function trustProxy() {
  const v = env.TRUST_PROXY;
  if (v === undefined || v === '') return 'loopback';
  if (v === 'true') return true;
  if (v === 'false' || v === '0') return false;
  return v;
}

module.exports = {
  baseDomain,
  port,
  isLocal,
  isIp,
  singleHost,
  scheme,
  secureCookies: scheme === 'https',
  portSuffix,
  portalSub,
  portalHost,
  useSubdomains,
  cookieDomain,
  reserved: RESERVED,
  trustProxy: trustProxy(),
  dataDir: path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data')),
  // La pasarela simulada solo se permite en local o si se activa explícitamente (nunca por defecto en producción)
  allowTestPayments: isLocal || env.PAYMENTS_ALLOW_TEST === '1',
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  portalUrl,
  spaceUrl,
};
