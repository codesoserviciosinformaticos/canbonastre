'use strict';
process.env.TZ = process.env.TZ || 'Europe/Madrid';
const path = require('path');

const env = process.env;
const baseDomain = (env.BASE_DOMAIN || 'localhost').toLowerCase().replace(/^\.+|\.+$/g, '');
const port = parseInt(env.PORT || '3000', 10);
const isLocal = baseDomain === 'localhost';
const scheme = env.PUBLIC_SCHEME || (isLocal ? 'http' : 'https');
const publicPort = env.PUBLIC_PORT !== undefined && env.PUBLIC_PORT !== ''
  ? env.PUBLIC_PORT
  : (isLocal ? String(port) : '');
const portSuffix = publicPort && !['80', '443'].includes(publicPort) ? ':' + publicPort : '';
const portalSub = env.PORTAL_SUBDOMAIN !== undefined ? env.PORTAL_SUBDOMAIN.trim().toLowerCase() : 'portal';
const portalHost = portalSub ? `${portalSub}.${baseDomain}` : baseDomain;
const useSubdomains = env.USE_SUBDOMAINS !== '0';
const cookieDomain = env.COOKIE_DOMAIN !== undefined
  ? (env.COOKIE_DOMAIN || undefined)
  : (baseDomain.includes('.') ? '.' + baseDomain : undefined);

// Subdominios que nunca pueden usarse para un espacio
const RESERVED = new Set([
  'www', 'portal', 'admin', 'administracion', 'panel', 'api', 'static', 'cdn', 'assets',
  'mail', 'correo', 'webmail', 'smtp', 'imap', 'pop', 'pop3', 'ftp', 'sftp', 'ssh',
  'cpanel', 'whm', 'plesk', 'ns', 'ns1', 'ns2', 'ns3', 'dns', 'mx',
  'autodiscover', 'autoconfig', 'localhost', 'dev', 'test', 'staging', 'login', 'auth', 'cuenta',
]);
if (portalSub) RESERVED.add(portalSub);

function portalUrl(p = '/') {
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
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  portalUrl,
  spaceUrl,
};
