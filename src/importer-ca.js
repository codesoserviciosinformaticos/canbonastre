'use strict';
/*
 * Versión en catalán de la web: importa de la web antigua (Polylang, canbonastre.org/ca/…) el texto
 * catalán de cada sección y pone en catalán los títulos de los enlaces del menú. Solo rellena lo
 * que esté vacío, salvo que se pida sobrescribir. Se lanza desde Panel → Importar.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { all, get, run, now } = require('./db');
const { sanitize, decode, toText } = require('./html');
const { importImage } = require('./importer');

const SITE = 'https://canbonastre.org';
const UA = 'PortalVecinalCanBonastre/1.0 (importacion de contenidos)';
const IMG_DIR = path.join(__dirname, '..', 'public', 'img', 'web');

// Sección del portal → página catalana de la web antigua (id de WordPress)
const PAGES = {
  'la-asociacion': 694, agenda: 223, 'local-social': 662, entidades: 1468,
  'club-tenis-can-bonastre': 1382, 'futsal-can-bonastre': 1355, 'piera-felina': 1157,
  servicios: 829, colaboradores: 568,
};
// Títulos en catalán de las secciones que no vienen de la web antigua (enlaces y secciones nuevas)
const MUNI = 'https://www.viladepiera.cat/serveis-i-tramits/';
const TITLES = {
  'la-asociacion': "L'associació", 'quienes-somos': 'Qui som', 'hazte-socio': "Fes-te'n soci/a", agenda: 'Agenda', 'local-social': 'Local social',
  'sugerencias-web': 'Suggeriments', entidades: 'Entitats', servicios: 'Serveis', colaboradores: 'Col·laboradors', 'fiestas-mayores': 'Festes Majors',
  'can-bonastre-felino': 'Can Bonastre Felino', 'club-tenis-can-bonastre': 'Club Tennis Can Bonastre', 'futsal-can-bonastre': 'Futsal Can Bonastre', 'piera-felina': 'Piera Felina',
  tramites: 'Tràmits (seu electrònica)', 'atencion-ciudadania': 'Atenció a la ciutadania', 'bus-urbano': 'Bus urbà', 'servicios-municipales': 'Serveis municipals',
  'tramites-gestiones': 'Tràmits i gestions', 'carpeta-ciudadana': 'Carpeta ciutadana', notificaciones: 'Notificacions electròniques',
  'verificacion-documentos': 'Verificació de documents', impuestos: 'Impostos', 'factura-electronica': 'Factura electrònica',
};
// Los enlaces al Ayuntamiento van a la web original en catalán (sin el traductor de Google)
const URLS = {
  'atencion-ciudadania': MUNI + 'atencio-a-la-ciutadania', 'bus-urbano': MUNI + 'bus-urba', 'servicios-municipales': MUNI + 'serveis',
  'tramites-gestiones': MUNI + 'tramits-i-gestions', 'carpeta-ciudadana': MUNI + 'carpeta-ciutadana', notificaciones: MUNI + 'notificacions-electroniques',
  'verificacion-documentos': MUNI + 'verificacio-de-documents', impuestos: MUNI + 'impostos', 'factura-electronica': MUNI + 'factura-electronica',
};
// Enlaces de la web antigua (en catalán o castellano) → rutas del portal
const LINKS = {
  'la-associacio': '/web/la-asociacion', 'la-asociacion': '/web/la-asociacion', entitats: '/web/entidades', entidades: '/web/entidades',
  'club-tenis-can-bonastre-2': '/web/club-tenis-can-bonastre', 'club-tenis-can-bonastre': '/web/club-tenis-can-bonastre',
  'futsal-can-bonastre-2': '/web/futsal-can-bonastre', 'futsal-can-bonastre': '/web/futsal-can-bonastre',
  'piera-felina-2': '/web/piera-felina', 'piera-felina': '/web/piera-felina', serveis: '/web/servicios', servicios: '/web/servicios',
  collaboradors: '/web/colaboradores', colaboradores: '/web/colaboradores', 'local-social': '/web/local-social', 'local-social-2': '/web/local-social',
  'fes-ten-soci': '/hazte-socio', 'hazte-socio': '/hazte-socio', suggerencies: '/sugerencias', sugerencias: '/sugerencias',
  'calendari-de-esdeveniments': '/web/agenda', 'calendario-de-eventos': '/web/agenda',
  'avis-legal': '/aviso-legal', 'aviso-legal': '/aviso-legal', 'politica-de-privacitat': '/privacidad', 'politica-de-privacidad': '/privacidad',
  'politica-de-galetes': '/cookies', 'politica-de-cookies': '/cookies',
};
const SPONSOR = /(logo-vermell|images-3|escaner_20241128-\d|logo-escudo)/;

function mapLink(href) {
  let u;
  try { u = new URL(href, SITE); } catch { return null; }
  if (!/(^|\.)canbonastre\.org$/i.test(u.hostname)) return href;
  const seg = u.pathname.split('/').filter((s) => s && s !== 'ca');
  if (!seg.length) return '/';
  if (seg.includes('wp-content')) return null;
  return LINKS[seg[seg.length - 1]] || null;
}

/** Nombre local que el importador inicial dio a una imagen de la web antigua */
const bundledName = (orig) => {
  const base = path.basename(orig).toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/-+/g, '-');
  return crypto.createHash('sha1').update(orig).digest('hex').slice(0, 6) + '-' + base.slice(-60);
};

async function cleanHtml(raw) {
  // 1) Imágenes: la misma que en castellano si ya está en el portal; si no, se descarga a la biblioteca
  const map = new Map();
  for (const m of raw.matchAll(/https:\/\/canbonastre\.org\/wp-content\/uploads\/[^\s"'?)]+\.(jpe?g|png|webp|gif)/gi)) {
    const orig = m[0];
    if (map.has(orig) || SPONSOR.test(orig.toLowerCase())) continue;
    const local = bundledName(orig);
    if (fs.existsSync(path.join(IMG_DIR, local))) map.set(orig, '/static/img/web/' + local);
    else { const u = await importImage(orig, path.basename(orig)); if (u) map.set(orig, u); }
  }
  const mapImage = (_src, attrs) => {
    for (const c of [attrs['data-opt-src'], attrs['data-src'], attrs.src, attrs['data-lazy-src']].filter(Boolean).map(decode)) {
      const m = c.match(/https:\/\/canbonastre\.org\/wp-content\/uploads\/[^\s"'?]+\.(jpe?g|png|webp|gif)/i);
      if (m && map.has(m[0])) return map.get(m[0]);
    }
    return null;
  };
  let s = sanitize(raw, { mapImage, mapLink });
  // 2) Mismo tratamiento que el castellano: sin la primera imagen (es la de cabecera), sin restos de plugins
  s = s.replace(/^(<p>)?(<a [^>]*>)?\s*<img src="[^"]+"[^>]*>\s*(<\/a>)?(<\/p>)?/, '');
  s = s.replace(/<h4>Vista<\/h4>[\s\S]*<\/table>/, '').replace(/<h4>Vista<\/h4>[\s\S]*$/, '');
  s = s.replace(/<p>(Més informació|Formulari de sol·licitud|Llegir més|Llegeix més)<\/p>/gi, '');
  s = s.replace(/<p><a>[^<]*<\/a><\/p>/g, '').replace(/<a>([^<]*)<\/a>/g, '$1');
  s = s.replace(/<\/p>\s*<p>/g, '</p><p>').trim();
  return s;
}

/**
 * Importa el catalán. opts.overwrite: sustituye lo que ya hubiera en catalán.
 * Devuelve un resumen { contenidos, titulos, enlaces, errores }.
 */
async function importCatalan(opts = {}) {
  const res = { contenidos: 0, titulos: 0, enlaces: 0, errores: [] };
  const pages = all('SELECT id, slug, kind, title_ca, content_ca, blocks, blocks_ca, url_ca FROM pages');
  for (const p of pages) {
    if (TITLES[p.slug] && (opts.overwrite || !p.title_ca)) { run('UPDATE pages SET title_ca = ? WHERE id = ?', TITLES[p.slug], p.id); res.titulos++; }
    if (p.kind === 'link' && URLS[p.slug] && (opts.overwrite || !p.url_ca)) { run('UPDATE pages SET url_ca = ? WHERE id = ?', URLS[p.slug], p.id); res.enlaces++; }
    const wpId = PAGES[p.slug];
    if (!wpId || p.kind !== 'page' || (p.content_ca && !opts.overwrite)) continue;
    try {
      const r = await fetch(`${SITE}/wp-json/wp/v2/pages/${wpId}?_fields=id,title,content`, { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const wp = await r.json();
      const html = await cleanHtml(wp.content.rendered);
      if (!html) continue;
      run('UPDATE pages SET content_ca = ?, summary_ca = ?, updated_at = ? WHERE id = ?', html, toText(html.replace(/<h2>[\s\S]*?<\/h2>/, ''), 180), now(), p.id);
      // Si la sección está hecha con bloques de un solo texto (p. ej. tras pasarla al editor visual), se traduce ese bloque
      if (p.blocks && (!p.blocks_ca || opts.overwrite)) {
        try {
          const b = JSON.parse(p.blocks);
          if (b.length === 1 && (b[0].type === 'text' || b[0].type === 'image_text')) {
            run('UPDATE pages SET blocks_ca = ? WHERE id = ?', JSON.stringify([{ ...b[0], html }]), p.id);
          }
        } catch { /* sin bloques */ }
      }
      res.contenidos++;
    } catch (e) { res.errores.push(`${p.slug}: ${e.message}`); }
  }
  return res;
}

module.exports = { importCatalan, TITLES };
