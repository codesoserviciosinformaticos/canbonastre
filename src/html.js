'use strict';
/*
 * Saneador de HTML por lista blanca para el contenido de las secciones de la web.
 * Solo deja etiquetas de texto, listas, enlaces, imágenes y tablas, sin estilos ni scripts.
 * Se aplica al guardar (panel) y al importar desde la web antigua; la salida se puede pintar tal cual.
 */

const ALLOWED = {
  p: [], h2: [], h3: [], h4: [], ul: [], ol: [], li: [], blockquote: [], figure: [], figcaption: [],
  strong: [], em: [], u: [], s: [], small: [], br: [], hr: [],
  a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [],
};
const RENAME = { h1: 'h2', h5: 'h4', h6: 'h4', b: 'strong', i: 'em', strike: 's', del: 's' };
const VOID = new Set(['br', 'hr', 'img']);
const BLOCK = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'figure', 'figcaption', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);
// Contenedores donde el texto ya está "dentro de un bloque"
const TEXT_HOST = new Set(['p', 'h2', 'h3', 'h4', 'li', 'blockquote', 'figcaption', 'th', 'td']);
// Se descartan con todo su contenido
const DROP = new Set(['script', 'style', 'svg', 'noscript', 'iframe', 'template', 'form', 'button', 'select', 'textarea', 'object', 'embed', 'head', 'title', 'video', 'audio', 'canvas', 'math']);

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decode = (s) => String(s)
  .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function safeUrl(raw, kind) {
  const u = decode(raw).trim().replace(/[\u0000-\u001f\s]/g, (c) => (c === ' ' ? '%20' : ''));
  if (kind === 'src') return /^(https:\/\/|\/static\/|\/media\/)/i.test(u) ? u : null;
  return /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(u) ? u : null;
}

function parseAttrs(str) {
  const out = {};
  const re = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(str))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/**
 * @param {string} html
 * @param {{ mapImage?: (src:string, attrs:object)=>string|null, mapLink?: (href:string)=>string|null }} [opts]
 */
function sanitize(html, opts = {}) {
  const tokens = String(html || '').match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/?[a-zA-Z][^>]*>|[^<]+|</g) || [];
  const out = [];
  const stack = [];
  let dropDepth = 0;
  let dropTag = '';
  let autoP = false;

  const inTextHost = () => stack.some((t) => TEXT_HOST.has(t));
  const closeAutoP = () => {
    if (!autoP) return;
    // cerrar inline abiertos dentro del párrafo automático
    while (stack.length && stack[stack.length - 1] !== 'p') out.push(`</${stack.pop()}>`);
    if (stack.length) { stack.pop(); out.push('</p>'); }
    autoP = false;
  };
  const ensureP = () => {
    if (inTextHost() || stack.some((t) => t === 'ul' || t === 'ol' || t === 'table' || t === 'tr')) return;
    if (!autoP) { out.push('<p>'); stack.push('p'); autoP = true; }
  };

  for (const tok of tokens) {
    if (dropDepth) {
      const m = tok.match(/^<(\/?)([a-zA-Z][\w-]*)/);
      if (m && m[2].toLowerCase() === dropTag) dropDepth += m[1] ? -1 : (/\/>$/.test(tok) ? 0 : 1);
      continue;
    }
    if (tok.startsWith('<!')) continue;
    const m = tok.match(/^<(\/?)([a-zA-Z][\w-]*)([^>]*)>$/);
    if (!m) {
      // texto
      const text = tok === '<' ? '&lt;' : tok.replace(/>/g, '&gt;');
      if (!text.trim()) { if (out.length) out.push(' '); continue; }
      ensureP();
      out.push(text.replace(/\s+/g, ' '));
      continue;
    }
    const closing = !!m[1];
    let tag = m[2].toLowerCase();
    if (DROP.has(tag)) {
      if (!closing && !/\/\s*>$/.test(tok)) { dropDepth = 1; dropTag = tag; }
      continue;
    }
    tag = RENAME[tag] || tag;
    if (!ALLOWED[tag]) {
      // div, section, span…: se descartan; los contenedores de bloque cortan el párrafo automático
      if (/^(div|section|article|header|footer|main|aside|nav|center|address|dl|dt|dd)$/.test(tag)) closeAutoP();
      continue;
    }
    if (closing) {
      if (VOID.has(tag)) continue;
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) continue;
      while (stack.length > idx) {
        const t = stack.pop();
        out.push(`</${t}>`);
        if (t === 'p') autoP = false;
      }
      continue;
    }
    // apertura
    if (BLOCK.has(tag)) {
      if (autoP || (tag === 'p' && stack.includes('p'))) {
        if (autoP) closeAutoP();
        else { while (stack.length && stack[stack.length - 1] !== 'p') out.push(`</${stack.pop()}>`); stack.pop(); out.push('</p>'); }
      }
      if (tag === 'li' && stack[stack.length - 1] === 'li') { stack.pop(); out.push('</li>'); }
    } else if (tag !== 'img' && tag !== 'br') {
      ensureP();
    }
    const attrs = parseAttrs(m[3]);
    let a = '';
    if (tag === 'a') {
      let href = attrs.href != null ? safeUrl(attrs.href, 'href') : null;
      if (href && opts.mapLink) href = opts.mapLink(href);
      if (href) {
        a += ` href="${escAttr(href)}"`;
        if (/^https?:\/\//i.test(href)) a += ' target="_blank" rel="noopener noreferrer"';
      }
      if (attrs.title) a += ` title="${escAttr(decode(attrs.title))}"`;
    } else if (tag === 'img') {
      let src = attrs.src != null ? safeUrl(attrs.src, 'src') : null;
      if (opts.mapImage) src = opts.mapImage(src, attrs);
      if (!src) continue;
      a += ` src="${escAttr(src)}" alt="${escAttr(decode(attrs.alt || ''))}" loading="lazy"`;
      for (const k of ['width', 'height']) if (/^\d{1,4}$/.test(attrs[k] || '')) a += ` ${k}="${attrs[k]}"`;
    }
    out.push(`<${tag}${a}>`);
    if (!VOID.has(tag)) stack.push(tag);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);

  let s = out.join('');
  // limpieza: espacios, párrafos y enlaces vacíos
  for (let i = 0; i < 4; i++) {
    s = s.replace(/<(p|h2|h3|h4|li|strong|em|a|figcaption|blockquote|ul|ol|figure)\b[^>]*>(\s|&nbsp;|&#160;|<br>)*<\/\1>/gi, '');
  }
  s = s.replace(/\s{2,}/g, ' ').replace(/\s*(<\/?(p|h2|h3|h4|ul|ol|li|figure|blockquote|table|tr|hr)\b[^>]*>)\s*/g, '$1');
  s = s.replace(/(<br>\s*){3,}/g, '<br><br>').replace(/<p><br>/g, '<p>').replace(/<br><\/p>/g, '</p>');
  return s.trim();
}

/** Texto plano (para resúmenes) */
function toText(html, max = 0) {
  const t = decode(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return max && t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

module.exports = { sanitize, toText, decode };
