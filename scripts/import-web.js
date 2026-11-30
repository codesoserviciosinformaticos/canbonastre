'use strict';
/*
 * Importa el contenido de la web actual (canbonastre.org, WordPress) a src/web-seed.json
 * y descarga sus imágenes a public/img/web/. El portal carga ese archivo la primera vez
 * (si la tabla de secciones está vacía). Después, todo se edita desde el panel: Web.
 *
 *   npm run import-web
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sanitize, toText, decode } = require('../src/html');

const SITE = 'https://canbonastre.org';
const IMG_DIR = path.join(__dirname, '..', 'public', 'img', 'web');
const OUT = path.join(__dirname, '..', 'src', 'web-seed.json');
const UA = 'PortalVecinalCanBonastre/1.0 (importacion de contenidos)';

const MUNI = 'https://www-viladepiera-cat.translate.goog/serveis-i-tramits/';
const MUNI_Q = '?_x_tr_sl=ca&_x_tr_tl=es&_x_tr_hl=es';

// Estructura del menú (igual que la web actual, en castellano)
const MENU = [
  { slug: 'la-asociacion', wp: 692, title: 'La asociación', icon: 'asociacion', children: [
    { slug: 'quienes-somos', wp: 692, title: 'Quiénes somos' },
    { slug: 'hazte-socio', kind: 'link', url: 'socios', title: 'Hazte socio/a' },
    { slug: 'agenda', wp: 192, title: 'Agenda' },
    { slug: 'local-social', wp: 674, title: 'Local social' },
    { slug: 'sugerencias-web', kind: 'link', url: 'space:sugerencias', title: 'Sugerencias' },
  ] },
  { slug: 'entidades', wp: 1475, title: 'Entidades', children: [
    { slug: 'club-tenis-can-bonastre', wp: 1362, title: 'Club Tenis Can Bonastre' },
    { slug: 'futsal-can-bonastre', wp: 1321, title: 'Futsal Can Bonastre' },
    { slug: 'piera-felina', wp: 1110, title: 'Piera Felina' },
  ] },
  { slug: 'servicios', wp: 819, title: 'Servicios', children: [
    { slug: 'tramites', kind: 'link', url: 'https://piera.eadministracio.cat/info.6', title: 'Trámites (sede electrónica)' },
    { slug: 'atencion-ciudadania', kind: 'link', url: MUNI + 'atencio-a-la-ciutadania' + MUNI_Q, title: 'Atención a la ciudadanía' },
    { slug: 'bus-urbano', kind: 'link', url: MUNI + 'bus-urba' + MUNI_Q, title: 'Bus urbano' },
    { slug: 'servicios-municipales', kind: 'link', url: MUNI + 'serveis' + MUNI_Q, title: 'Servicios municipales' },
    { slug: 'tramites-gestiones', kind: 'link', url: MUNI + 'tramits-i-gestions' + MUNI_Q, title: 'Trámites y gestiones' },
    { slug: 'carpeta-ciudadana', kind: 'link', url: MUNI + 'carpeta-ciutadana' + MUNI_Q, title: 'Carpeta ciudadana' },
    { slug: 'notificaciones', kind: 'link', url: MUNI + 'notificacions-electroniques' + MUNI_Q, title: 'Notificaciones electrónicas' },
    { slug: 'verificacion-documentos', kind: 'link', url: MUNI + 'verificacio-de-documents' + MUNI_Q, title: 'Verificación de documentos' },
    { slug: 'impuestos', kind: 'link', url: MUNI + 'impostos' + MUNI_Q, title: 'Impuestos' },
    { slug: 'factura-electronica', kind: 'link', url: MUNI + 'factura-electronica' + MUNI_Q, title: 'Factura electrónica' },
  ] },
  { slug: 'colaboradores', wp: 566, title: 'Colaboradores' },
];

// Enlaces de la web antigua → rutas del portal
const LINK_MAP = {
  'hazte-socio': '/hazte-socio', 'la-asociacion': '/web/la-asociacion', 'calendario-de-eventos': '/web/agenda',
  'local-social-2': '/web/local-social', 'sugerencias': '/sugerencias', 'entidades': '/web/entidades',
  'club-tenis-can-bonastre': '/web/club-tenis-can-bonastre', 'futsal-can-bonastre': '/web/futsal-can-bonastre',
  'piera-felina': '/web/piera-felina', 'servicios': '/web/servicios', 'colaboradores': '/web/colaboradores',
  'aviso-legal': '/aviso-legal', 'politica-de-privacidad': '/privacidad', 'politica-de-cookies': '/privacidad',
};

function mapLink(href) {
  let u;
  try { u = new URL(href, SITE); } catch { return null; }
  if (!/(^|\.)canbonastre\.org$/i.test(u.hostname)) return href;
  if (u.pathname.startsWith('/ca/')) return null; // versión en catalán: se quita el enlace
  const seg = u.pathname.split('/').filter(Boolean);
  if (!seg.length) return '/';
  if (seg.includes('wp-content')) return null;
  return LINK_MAP[seg[seg.length - 1]] || null;
}

async function get(url, type = 'text') {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return type === 'json' ? r.json() : type === 'buf' ? Buffer.from(await r.arrayBuffer()) : r.text();
}

const pendingImages = new Map(); // url original → nombre local
function mapImage(_src, attrs) {
  const cands = [attrs['data-opt-src'], attrs['data-src'], attrs.src, attrs['data-lazy-src']].filter(Boolean).map(decode);
  for (const c of cands) {
    const m = c.match(/https:\/\/canbonastre\.org\/wp-content\/uploads\/[^\s"'?]+\.(jpe?g|png|webp|gif)/i);
    if (m) {
      const orig = m[0];
      if (!pendingImages.has(orig)) {
        const base = path.basename(orig).toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/-+/g, '-');
        const name = crypto.createHash('sha1').update(orig).digest('hex').slice(0, 6) + '-' + base.slice(-60);
        pendingImages.set(orig, name);
      }
      return '/static/img/web/' + pendingImages.get(orig);
    }
  }
  return null;
}

function clean(html) {
  let s = sanitize(html, { mapImage, mapLink });
  // Botones y textos propios de la web antigua que aquí no tienen sentido
  s = s.replace(/<p>(Más información|Formulario de solicitud|Leer más)<\/p>/gi, '');
  return s;
}

async function main() {
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const ids = new Set();
  const walk = (list) => list.forEach((n) => { if (n.wp) ids.add(n.wp); if (n.children) walk(n.children); });
  walk(MENU);
  const wp = {};
  for (const id of ids) {
    const p = await get(`${SITE}/wp-json/wp/v2/pages/${id}?_fields=id,title,content,modified`, 'json');
    wp[id] = { title: decode(p.title.rendered), html: clean(p.content.rendered), modified: p.modified };
    console.log(`  ${id} ${wp[id].title}: ${wp[id].html.length} caracteres`);
  }

  const pages = [];
  let pos = 0;
  const add = (n, parent) => {
    const node = { slug: n.slug, title: n.title, parent, position: pos++, kind: n.kind || 'page', url: n.url || '', in_menu: 1 };
    if (n.wp) {
      node.content = wp[n.wp].html;
      node.summary = toText(wp[n.wp].html, 180);
      node.source = `${SITE}/?page_id=${n.wp}`;
    }
    pages.push(node);
    (n.children || []).forEach((c) => add(c, n.slug));
  };
  MENU.forEach((n) => add(n, null));
  // "Quiénes somos" es la misma página que "La asociación": se deja solo en el padre
  const qs = pages.find((p) => p.slug === 'quienes-somos');
  if (qs) { qs.kind = 'link'; qs.url = '/web/la-asociacion'; delete qs.content; }

  // Portada: imágenes del carrusel y del cartel de fiestas (no están en la API de páginas)
  const home = {
    slides: [
      { image: 'https://canbonastre.org/wp-content/uploads/2024/10/444990360_10227691605168000_4789427872263666200_n.jpg', title: 'Diversión para todas las edades', text: 'Organizamos todo tipo de actividades para todas las edades', cta: 'Ver la agenda', href: '/web/agenda' },
      { image: 'https://canbonastre.org/wp-content/uploads/2024/10/10b80e22-0437-40c7-9ba4-e4bdbde22b30-21.jpg', title: 'Celebraciones particulares', text: '¿Necesitas un local para tus celebraciones? Aquí lo tienes', cta: 'Conoce el local social', href: '/web/local-social' },
      { image: 'https://canbonastre.org/wp-content/uploads/2024/10/444213677_10227691605568010_4575512116809603348_n.jpg', title: 'Asociación de Vecinos de Can Bonastre', text: 'Lugar de encuentro donde compartir actividades y eventos', cta: 'Hazte socio/a', href: '/hazte-socio' },
    ],
    featured: { image: 'https://canbonastre.org/wp-content/uploads/2026/05/WhatsApp-Image-2026-05-25-at-16.58.34-1.jpeg', title: 'Fiestas de Can Bonastre 2026', text: 'Accede a nuestra agenda para ver todas las actividades.', href: '/web/agenda' },
  };
  for (const s of [...home.slides, home.featured]) s.image = mapImage(null, { src: s.image });

  // Descargar imágenes
  let ok = 0;
  for (const [orig, name] of pendingImages) {
    const dest = path.join(IMG_DIR, name);
    if (fs.existsSync(dest)) { ok++; continue; }
    try {
      const buf = await get(orig, 'buf');
      if (buf.length > 6 * 1024 * 1024) { console.warn('  imagen demasiado grande, se omite:', orig); continue; }
      fs.writeFileSync(dest, buf);
      ok++;
    } catch (e) { console.warn('  no se pudo descargar', orig, e.message); }
  }
  // Quitar del contenido imágenes que no se han podido descargar
  const have = new Set(fs.readdirSync(IMG_DIR));
  const dropMissing = (html) => html.replace(/<img src="\/static\/img\/web\/([^"]+)"[^>]*>/g, (t, n) => (have.has(n) ? t : ''));
  pages.forEach((p) => { if (p.content) p.content = dropMissing(p.content); });

  // Logos de patrocinadores: en la web antigua se repiten al pie de cada página.
  // Aquí van en una franja común ("Colaboradores") y se quitan del contenido.
  const SPONSOR = /(logo-vermell|images-3|escaner_20241128-\d)/;
  const sponsors = [];
  const imgRe = /<img src="\/static\/img\/web\/([^"]+)"[^>]*>/g;
  pages.forEach((p) => {
    if (!p.content) return;
    let c = p.content;
    c = c.replace(imgRe, (t, n) => {
      if (SPONSOR.test(n)) { if (!sponsors.includes(n)) sponsors.push(n); return ''; }
      if (/logo-escudo/.test(n)) return '';
      return t;
    });
    // Primera imagen → imagen de cabecera de la sección
    const first = c.match(/^(<p>)?(<a [^>]*>)?\s*<img src="([^"]+)"[^>]*>\s*(<\/a>)?(<\/p>)?/);
    if (first) { p.hero_image = first[3]; c = c.slice(first[0].length); }
    // Restos del calendario del plugin de WordPress
    c = c.replace(/<h4>Vista<\/h4>[\s\S]*<\/table>/, '');
    // Botones sin destino
    c = c.replace(/<p><a>\s*FORMULARIO DE SUGERENCIAS\s*<\/a><\/p>/i, '<p><a href="/sugerencias">Ir al buzón de sugerencias</a></p>');
    c = c.replace(/<p><a>[^<]*<\/a><\/p>/g, '').replace(/<a>([^<]*)<\/a>/g, '$1');
    // Erratas de la web original
    c = c.replace('<h2>Entitats</h2>', '<h2>Entidades</h2>')
      .replace(/correo i<a href="mailto:info@canboanstre\.org">nfo@canbonastre\.org,<\/a>/, 'correo <a href="mailto:info@canbonastre.org">info@canbonastre.org</a>,')
      .replace('tel:+341355450', 'tel:+34931355450')
      .replace('Can Bonoastre', 'Can Bonastre').replace('acitividades', 'actividades').replace(/límpieza/g, 'limpieza')
      .replace('socios,.', 'socios.').replace('asociación asociación', 'asociación').replace('nuestra tareas', 'nuestras tareas')
      .replace('Está información', 'Esta información').replace('a las que damos', 'y a las que damos');
    c = c.replace(/<\/p>\s*<p>/g, '</p><p>').replace(/\s+(?=<)/g, (s) => (s.includes('\n') ? '' : s)).trim();
    p.content = c;
  });
  pages.forEach((p) => { if (p.content != null) p.summary = toText(p.content.replace(/<h2>[\s\S]*?<\/h2>/, ''), 180); });
  home.sponsors = sponsors.map((n) => '/static/img/web/' + n);
  // Las imágenes que ya no se usan en ningún sitio se borran
  const used = JSON.stringify({ pages, home });
  for (const n of fs.readdirSync(IMG_DIR)) if (!used.includes(n)) fs.unlinkSync(path.join(IMG_DIR, n));

  fs.writeFileSync(OUT, JSON.stringify({ imported_at: new Date().toISOString(), source: SITE, home, pages }, null, 2));
  console.log(`\n${pages.length} secciones y ${ok}/${pendingImages.size} imágenes → ${path.relative(process.cwd(), OUT)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
