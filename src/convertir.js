'use strict';
// Convierte la web actual al formato del editor visual (secciones con columnas y elementos), para que todo
// se pueda editar, mover y arrastrar. Lo usa scripts/convertir-a-bloques.js (hace copia de seguridad antes).
const { get, all, allSettings } = require('./db');
const i18n = require('./i18n');
const blocks = require('./blocks');

// ---------- Ayudantes para montar secciones y elementos ----------
const W = (type, props = {}) => ({ type, align: 'left', effect: 'none', delay: 0, hover: 'none', hide: 'none', ...props });
const Row = (layout, cols, opts = {}) => ({
  type: 'row', layout, effect: 'none', bg: 'none', align: 'left', space: 'normal', bg_image: '', overlay: 40, bg_color: '', text_color: 'auto', width: 'boxed', gap: 'm',
  valign: 'top', tablet: 'auto', reverse: false, hide: 'none', anchor: '', title: '', audience: 'all', overlap: false, ...opts,
  cols: cols.map((widgets) => ({ widgets: widgets.filter(Boolean), boxed: false })),
});
const strip = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8230;/g, '…').replace(/\s+/g, ' ').trim();

// ---------- HTML de una página → elementos (títulos, textos, botones e imágenes por separado) ----------
// El HTML ya está saneado (src/html.js): etiquetas sencillas y bien cerradas, así que basta con recorrer el primer nivel.
function topNodes(html) {
  const s = String(html || '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const m = /<([a-z0-9]+)\b[^>]*>/gi;
    m.lastIndex = i;
    const open = m.exec(s);
    if (!open) { const rest = s.slice(i).trim(); if (rest) out.push({ tag: '#text', html: rest }); break; }
    const before = s.slice(i, open.index).trim();
    if (before) out.push({ tag: '#text', html: before });
    const tag = open[1].toLowerCase();
    if (/^(img|br|hr)$/.test(tag)) { out.push({ tag, html: open[0] }); i = open.index + open[0].length; continue; }
    // Busca el cierre que corresponde (teniendo en cuenta etiquetas iguales anidadas)
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    re.lastIndex = open.index + open[0].length;
    let depth = 1; let end = s.length; let r;
    while ((r = re.exec(s))) { depth += r[1] ? -1 : 1; if (!depth) { end = r.index + r[0].length; break; } }
    out.push({ tag, html: s.slice(open.index, end), inner: s.slice(open.index + open[0].length, Math.max(open.index + open[0].length, end - tag.length - 3)) });
    i = end;
  }
  return out;
}

function htmlToWidgets(html) {
  const ws = [];
  let buf = '';
  const flush = () => { if (buf.trim()) ws.push(W('text', { html: buf.trim(), style: 'normal' })); buf = ''; };
  for (const n of topNodes(html)) {
    const inner = (n.inner || '').trim();
    if (/^h[2-4]$/.test(n.tag)) {
      flush();
      ws.push(W('heading', { eyebrow: '', eyebrow_color: 'main', text: strip(inner), level: n.tag === 'h4' ? 'h4' : n.tag, size: n.tag === 'h2' ? 'm' : 's', color: '' }));
      continue;
    }
    if (n.tag === 'p') {
      // Párrafo que solo tiene un enlace de texto → botón
      const a = inner.match(/^<a\b[^>]*href="([^"]+)"[^>]*>([^<]{1,80})<\/a>$/i);
      if (a) { flush(); ws.push(W('button', { text: strip(a[2]), href: a[1].replace(/&amp;/g, '&'), style: 'outline', size: 'm', full: false, inline: false })); continue; }
      // Párrafo que solo tiene una imagen (con o sin enlace) → imagen
      const im = inner.match(/^(?:<a\b[^>]*href="([^"]+)"[^>]*>\s*)?<img\b[^>]*src="([^"]+)"[^>]*>(?:\s*<\/a>)?$/i);
      if (im) {
        flush();
        const alt = (inner.match(/alt="([^"]*)"/i) || [])[1] || '';
        const wd = parseInt((inner.match(/width="(\d+)"/i) || [])[1], 10) || 0;
        ws.push(W('image', { image: im[2], alt, caption: '', href: im[1] ? im[1].replace(/&amp;/g, '&') : '', shape: 'rounded', ratio: 'auto', shadow: false, badge: '', badge_text: '', maxw: wd, align: wd ? 'center' : 'left' }));
        continue;
      }
    }
    if (n.tag === 'img') { flush(); ws.push(W('image', { image: (n.html.match(/src="([^"]+)"/i) || [])[1] || '', alt: (n.html.match(/alt="([^"]*)"/i) || [])[1] || '', caption: '', href: '', shape: 'rounded', ratio: 'auto', shadow: false })); continue; }
    if (n.tag === 'blockquote' && !/<(p|ul|ol)\b[^>]*>[\s\S]*<(p|ul|ol)\b/i.test(inner)) { flush(); ws.push(W('quote', { text: strip(inner), author: '' })); continue; }
    buf += n.html;
  }
  flush();
  return ws;
}

// Página con texto (sin bloques) → como la ficha de siempre: texto (con la foto al lado) a la izquierda y la columna
// lateral (menú de la sección, «Hazte socio/a» y contacto) a la derecha. El primer título pasa a la cabecera.
function contentToBlocks(html, title, page = {}) {
  let h = String(html || '').trim();
  let lead = null;
  const m = h.match(/^<h2>([\s\S]*?)<\/h2>/);
  if (m) {
    // Igual que la ficha de siempre: si repite el título se quita; si no, en un apartado principal pasa a ser el subtítulo
    const tx = strip(m[1]);
    if (tx.toLowerCase() === String(title || '').toLowerCase()) h = h.slice(m[0].length);
    else if (!page.parent_id) { lead = tx; h = h.slice(m[0].length); }
  }
  const ws = htmlToWidgets(h);
  if (page.hero_image) {
    const first = ws.find((w) => w.type === 'text');
    if (first && ws.indexOf(first) <= 1) first.image = page.hero_image;
    else ws.unshift(W('image', { image: page.hero_image, alt: '', shape: 'rounded', shadow: true, maxw: 360, align: 'right' }));
  }
  if (page.id && page.show_children !== 0 && get('SELECT id FROM pages WHERE parent_id = ? AND published = 1 LIMIT 1', page.id)) ws.push(W('pages', { parent: '', count: 12 }));
  if (!ws.length) return { lead, blocks: [] };
  if (page.show_aside === 0) return { lead, blocks: [Row('1', [ws], { width: 'boxed' })] };
  const side = [W('aside', { part: 'nav' }), W('aside', { part: 'socio' }), W('aside', { part: 'contact' })];
  return { lead, blocks: [Row('3-1', [ws, side], { gap: 'l', tablet: 'stack' })] };
}

// Bloques del editor antiguo → secciones con elementos (la portada con imagen y la galería se quedan como bloque)
function legacyToRows(list) {
  const out = [];
  for (const b of list || []) {
    const base = { bg: b.bg === 'image' ? 'none' : (b.bg || 'none'), space: b.space || 'normal', align: b.align || 'left' };
    const fx = b.effect && b.effect !== 'none' ? b.effect : 'none';
    const e = (w) => ({ ...w, effect: fx });
    switch (b.type) {
      case 'text':
        out.push(Row('1', [htmlToWidgets(b.html).map(e)], { ...base, width: b.width === 'wide' ? 'boxed' : 'narrow' }));
        break;
      case 'image_text': {
        const img = e(W('image', { image: b.image || '', alt: b.alt || '', caption: '', href: '', shape: 'rounded', ratio: 'auto', shadow: false }));
        const txt = htmlToWidgets(b.html).map(e);
        if (b.button && b.href) txt.push(e(W('button', { text: b.button, href: b.href, style: 'primary', size: 'm' })));
        out.push(Row('1-1', b.side === 'right' ? [txt, [img]] : [[img], txt], { ...base, valign: 'center', gap: 'l' }));
        break;
      }
      case 'quote':
        out.push(Row('1', [[e(W('quote', { text: b.text || '', author: b.author || '' }))]], { ...base, width: 'narrow' }));
        break;
      case 'cta':
        out.push(Row('1', [[e(W('heading', { text: b.title || '', level: 'h2', size: 'sec', align: 'center' })), b.text ? e(W('text', { html: `<p>${String(b.text).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c])}</p>`, style: 'lead', align: 'center' })) : null,
          b.button && b.href ? e(W('button', { text: b.button, href: b.href, style: 'gold', size: 'l', align: 'center' })) : null]], { ...base, bg: base.bg === 'none' ? 'red' : base.bg, width: 'narrow' }));
        break;
      case 'button':
        out.push(Row('1', [[e(W('button', { text: b.text || '', href: b.href || '', style: b.style || 'primary', size: b.size === 'l' ? 'l' : 'm', align: b.align || 'left' }))]], { ...base, space: 'compact' }));
        break;
      case 'spacer':
        out.push(Row('1', [[b.line ? W('divider', { style: 'solid', width: '100' }) : W('spacer', { size: b.size === 's' ? 24 : b.size === 'l' ? 96 : 48 })]], { ...base, space: 'none' }));
        break;
      case 'stats': {
        const items = (b.items || []).slice(0, 4);
        if (!items.length) break;
        out.push(Row(items.map(() => '1').join('-'), items.map((s) => [e(W('number', { number: s.number || '', label: s.label || '', count: true, align: 'center' }))]), { ...base, title: b.title || '', align: 'center' }));
        break;
      }
      case 'cards': {
        const items = b.items || [];
        for (let k = 0; k < items.length; k += 3) {
          const chunk = items.slice(k, k + 3);
          const lay = chunk.length === 1 ? '1' : chunk.length === 2 ? '1-1' : '1-1-1';
          out.push(Row(lay, chunk.map((c) => [e(W('card', { image: c.image || '', title: c.title || '', text: c.text || '', href: c.href || '' }))]), { ...base, title: k === 0 ? (b.title || '') : '', space: k === 0 ? base.space : 'compact' }));
        }
        break;
      }
      case 'columns':
        out.push(Row((b.cols || []).map(() => '1').join('-') || '1', (b.cols || []).map((c) => htmlToWidgets(c.html).map(e)), { ...base, title: b.title || '' }));
        break;
      default:
        out.push(b); // hero, gallery, row… se quedan igual (también se pueden mover)
    }
  }
  return blocks.parse(JSON.stringify(out));
}

// ---------- Portada: todas sus franjas como secciones y elementos editables ----------
function homeBlocks(lang) {
  const t = (s) => i18n.t(s, lang);
  const ca = lang === 'ca';
  const site = allSettings();
  let h = {};
  try { h = JSON.parse(site.web_home || '{}') || {}; } catch { h = {}; }
  const L = (o, k) => (ca && o[k + '_ca']) || o[k] || '';
  const slides = (h.slides || []).filter((s) => s && s.image);
  const intro = get("SELECT hero_image FROM pages WHERE slug = 'la-asociacion'");
  const feat = h.featured && h.featured.image ? h.featured : null;
  const out = [];
  // 1) Carrusel
  out.push(Row('1', [[W('slider', { eyebrow: 'Associació de Veïns · Can Bonastre', height: 'l', socio: true,
    items: slides.map((s) => ({ image: s.image, title: L(s, 'title'), text: L(s, 'text'), button: L(s, 'cta'), href: s.href || '' })) })]], { width: 'full', space: 'none', gap: 'none' }));
  // 2) Accesos a Participa (encima del carrusel)
  out.push(Row('1', [[W('participa')]], { overlap: true, space: 'compact' }));
  // 3) Quiénes somos
  out.push(Row('1-1', [
    [W('image', { image: (intro && intro.hero_image) || (slides[0] && slides[0].image) || '', alt: t('Vecinos y vecinas de Can Bonastre en una actividad de la asociación'), shape: 'rounded', ratio: 'auto', shadow: false, badge: '{cuota}', badge_text: t('al año, por toda la familia') })],
    [W('heading', { eyebrow: t('Quiénes somos'), eyebrow_color: 'main', text: t('Un barrio mejor, entre todos'), level: 'h2', size: 'sec' }),
      W('text', { html: `<p>${t('Somos una asociación de vecinos enfocada en invertir recursos para organizar actividades para todas las edades.')}</p>`, style: 'lead' }),
      W('text', { html: `<p>${t('Nuestro local social es un lugar de encuentro para todos nuestros socios, donde se puede pasar un buen rato entre vecinos y amigos. Y una de las tareas más importantes, y que menos se ven, es nuestra representación activa frente a entidades como el Ayuntamiento de Piera, buscando siempre mejorar nuestro barrio.')}</p>` }),
      W('list', { style: 'checks', icon: '✔', items: [t('Actividades gratuitas para los más pequeños'), t('Fiesta Mayor, verbenas, música y espectáculos'), t('Alumbrado, calles e instalaciones: velamos por todo')].map((text) => ({ text })) }),
      W('button', { text: t('Más sobre nosotros'), href: '/web/la-asociacion', style: 'outline', size: 'm' })],
  ], { gap: 'l', valign: 'center', space: 'wide' }));
  // 4) Hazte socio/a (quien no es socio) y agradecimiento (socios)
  out.push(Row('3-1', [
    [W('heading', { eyebrow: t('Hazte socio/a'), eyebrow_color: 'gold', text: t('Asociarte implica solidaridad'), level: 'h2', size: 'sec' }),
      W('text', { html: `<p>${t('SOCIO_TXT').replace('{fee}', '{cuota}')}</p>` }),
      W('list', { style: 'checks', icon: '✔', items: [strip(t('SOCIO_LOCAL')), t('Votas en las consultas de la asociación y decides con nosotros.'), site.whatsapp_socios_url ? t('Acceso al grupo de WhatsApp exclusivo de socios.') : ''].filter(Boolean).map((text) => ({ text })) })],
    [W('button', { text: t('Quiero ser socio/a'), href: 'socios', style: 'gold', size: 'l', align: 'center' }),
      W('text', { html: `<p>${t('Alta en 2 minutos · renovación automática')}</p>`, style: 'small', align: 'center' })],
  ], { bg: 'red', valign: 'center', gap: 'l', audience: 'nonmembers' }));
  out.push(Row('3-1', [
    [W('heading', { eyebrow: '✓ ' + t('Ya eres socio/a'), eyebrow_color: 'gold', text: t('Gracias por formar parte de la asociación'), level: 'h2', size: 'sec' }),
      W('text', { html: `<p>${t('Tu cuota hace posibles las fiestas, las actividades y la defensa del barrio. Únete al grupo de WhatsApp de socios para enterarte de todo antes que nadie.')}</p>` })],
    [W('button', { text: t('Unirme al WhatsApp de socios'), href: 'wa-socios', style: 'wa', size: 'l', align: 'center' }),
      W('button', { text: t('Mi cuenta'), href: '/cuenta', style: 'ghost-light', size: 'm', align: 'center' })],
  ], { bg: 'red', valign: 'center', gap: 'l', audience: 'members' }));
  // 5) Qué hacemos
  out.push(Row('1', [[W('heading', { eyebrow: t('Qué hacemos'), eyebrow_color: 'main', text: t('Vida de barrio todo el año'), level: 'h2', size: 'sec' })]], { space: 'top' }));
  const feat4 = [
    ['star', t('Actividades'), t('Organizamos todo tipo de actividades gratuitas para los más pequeños.'), t('Ver la agenda →'), '/web/agenda'],
    ['music', t('Eventos'), t('Fiesta Mayor, verbenas, música, espectáculos… para disfrutar en familia.'), t('Próximos eventos →'), '/web/agenda'],
    ['home', t('Local social'), t('Punto de encuentro de los socios y espacio para tus celebraciones particulares.'), t('Reservar el local →'), '/web/local-social'],
    ['shield', t('Representación'), t('Velamos por el bienestar de los vecinos y las instalaciones allá donde sea necesario.'), t('Síguenos en Facebook →'), site.facebook_url || '/web/la-asociacion'],
  ];
  out.push(Row('1-1-1-1', feat4.map(([icon, title, text, more, href]) => [W('iconbox', { icon, title, text, more, href, style: 'feature', boxed: false, hover: 'lift' })]), { space: 'bottom' }));
  // 6) Destacado
  if (feat) {
    out.push(Row('1-2', [
      [W('image', { image: feat.image, alt: t('Cartel') + ': ' + L(feat, 'title'), shape: 'rounded', ratio: 'auto', shadow: true })],
      [W('heading', { eyebrow: t('Destacado'), eyebrow_color: 'gold', text: L(feat, 'title'), level: 'h2', size: 'sec' }),
        W('text', { html: `<p>${L(feat, 'text')}</p>`, style: 'lead' }),
        feat.href ? W('button', { text: t('Ver todas las actividades'), href: feat.href, style: 'gold', size: 'l' }) : null],
    ], { bg: 'dark', valign: 'center', gap: 'l', space: 'wide' }));
  }
  // 7) Agenda, 8) Decide con nosotros, 9) Entidades (se rellenan solos)
  out.push(Row('1', [[W('events', { eyebrow: t('Agenda'), title: t('Próximos eventos'), button: t('Toda la agenda'), href: '/agenda', count: 3 })]], { space: 'wide' }));
  out.push(Row('1', [[W('items', { eyebrow: t('Portal vecinal'), title: t('Decide con nosotros'), intro: t('Las decisiones del barrio se toman mejor entre todos. Vota, firma y propone desde casa.'), button: t('Ir al portal vecinal'), href: '/participa', count: 6, stats: true })]], { bg: 'light', space: 'wide' }));
  out.push(Row('1', [[W('pages', { eyebrow: t('Entidades'), title: t('El barrio, en movimiento'), button: t('Todas las entidades'), href: '/web/entidades', parent: 'entidades', count: 6 })]], { space: 'wide' }));
  // 10) Contacto
  const btns = [];
  if (site.contact_phone) btns.push(W('button', { text: site.contact_phone, href: 'tel:+34' + String(site.contact_phone).replace(/\D/g, ''), style: 'light', size: 'l', inline: true, align: 'right' }));
  if (site.contact_email) btns.push(W('button', { text: site.contact_email, href: 'mailto:' + site.contact_email, style: 'glass', size: 'l', inline: true, align: 'right' }));
  if (site.whatsapp_url) btns.push(W('button', { text: t('Únete al grupo de WhatsApp'), href: site.whatsapp_url, style: 'wa', size: 'l', inline: true, align: 'right' }));
  out.push(Row('1-1', [
    [W('heading', { text: t('¿Hablamos?'), level: 'h2', size: 'sec' }), W('text', { html: `<p>${t("Estamos en el local social, C/ de l'Associació, 12. Escríbenos o llámanos para lo que necesites.")}</p>` })],
    btns,
  ], { bg: 'brand', valign: 'center', space: 'compact', layout: '1-2' }));
  return blocks.parse(JSON.stringify(out), { home: true });
}

module.exports = { homeBlocks, htmlToWidgets, contentToBlocks, legacyToRows, topNodes };
