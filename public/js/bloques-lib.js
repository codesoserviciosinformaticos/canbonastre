// Piezas comunes de los editores de bloques (formulario clásico y editor visual).
// Expone window.CBB. Los campos modifican el objeto del bloque y avisan con onChange().
window.CBB = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const opts = (obj, cur) => Object.keys(obj).map((k) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(obj[k])}</option>`).join('');
  let CSRF = '';

  const DEFAULTS = {
    row: { layout: '1-1', title: '', width: 'boxed', gap: 'm', valign: 'top', tablet: 'auto', reverse: false, hide: 'none', anchor: '', bg_image: '', overlay: 40, bg_color: '', text_color: 'auto', effect: 'none', cols: [] },
    hero: { title: 'Título de la portada', text: 'Un texto breve que invite a seguir leyendo.', image: '', button: '', href: '', height: 'm' },
    text: { html: '<h2>Título</h2><p>Escribe aquí tu texto. Haz doble clic sobre él en la página para editarlo directamente.</p>', width: 'narrow' },
    image_text: { image: '', alt: '', html: '<h2>Título</h2><p>Texto que acompaña a la imagen.</p>', side: 'left', button: '', href: '' },
    columns: { title: '', cols: [{ html: '<h3>Primera columna</h3><p>Texto…</p>' }, { html: '<h3>Segunda columna</h3><p>Texto…</p>' }, { html: '<h3>Tercera columna</h3><p>Texto…</p>' }] },
    cards: { title: '', items: [{ image: '', title: 'Tarjeta 1', text: 'Descripción breve.', href: '' }, { image: '', title: 'Tarjeta 2', text: 'Descripción breve.', href: '' }, { image: '', title: 'Tarjeta 3', text: 'Descripción breve.', href: '' }] },
    gallery: { title: '', items: [] },
    stats: { title: 'En cifras', items: [{ number: '50', label: 'años de asociación' }, { number: '25 €', label: 'cuota anual por familia' }, { number: '+300', label: 'familias socias' }], bg: 'dark' },
    quote: { text: 'La unión hace la fuerza.', author: '' },
    cta: { title: 'Hazte socio/a', text: 'Por solo 25 € al año, toda tu familia forma parte de la asociación.', button: 'Quiero ser socio/a', href: 'socios', bg: 'red' },
    button: { text: 'Más información', href: '', style: 'primary', size: 'l' },
    spacer: { size: 'm', line: false, effect: 'none' },
  };
  const ICONS = { row: '▥', hero: '▭', text: '¶', image_text: '◧', columns: '▥', cards: '▤', gallery: '▦', stats: '#', quote: '❝', cta: '★', button: '⬭', spacer: '↕' };
  const newBlock = (type) => {
    const b = { type, effect: 'fade-up', bg: 'none', align: 'left', space: 'normal', ...JSON.parse(JSON.stringify(DEFAULTS[type])) };
    if (type === 'row') b.cols = b.layout.split('-').map(() => ({ widgets: [], boxed: false }));
    return b;
  };

  // ---------- Elementos de las columnas ----------
  const WDEFAULTS = {
    heading: { text: 'Título de la sección', level: 'h2', size: 'm', color: '' },
    text: { html: '<p>Escribe aquí tu texto. Haz doble clic sobre él en la página para escribir directamente.</p>' },
    image: { image: '', alt: '', caption: '', href: '', shape: 'rounded', ratio: 'auto', shadow: false },
    button: { text: 'Más información', href: '', style: 'primary', size: 'm', full: false },
    iconbox: { icon: '🏡', title: 'Título', text: 'Una frase que lo explique.', href: '', boxed: true },
    number: { number: '+300', label: 'familias socias', count: true },
    list: { icon: '✔', items: [{ text: 'Primer punto' }, { text: 'Segundo punto' }, { text: 'Tercer punto' }] },
    quote: { text: 'La unión hace la fuerza.', author: '' },
    video: { url: '' },
    divider: { style: 'solid', width: '100', color: '' },
    spacer: { size: 32 },
    slider: { eyebrow: '', height: 'l', socio: true, items: [{ image: '', title: 'Título de la diapositiva', text: '', button: '', href: '' }] },
    card: { image: '', title: 'Título de la tarjeta', text: 'Una frase que la explique.', href: '' },
    participa: {},
    donar: {},
    events: { eyebrow: 'Agenda', title: 'Próximos eventos', intro: '', button: 'Toda la agenda', href: '/agenda', count: 3 },
    items: { eyebrow: 'Portal vecinal', title: 'Decide con nosotros', intro: '', button: 'Ir al portal vecinal', href: '/participa', count: 6, stats: true },
    pages: { eyebrow: '', title: '', intro: '', button: '', href: '', count: 6, parent: '' },
    aside: { part: 'socio' },
  };
  const WICONS = { heading: 'H', text: '¶', image: '🖼', button: '⬭', iconbox: '✪', number: '#', list: '☰', quote: '❝', video: '▶', divider: '―', spacer: '↕', slider: '⧉', card: '▣', participa: '🗳', events: '📅', items: '✍', pages: '▦', aside: '▯', donar: '💳' };
  // Iconos dibujados disponibles (además de cualquier emoji)
  const SVG_ICONS = (window.CBS && window.CBS.ICONS) ? Object.fromEntries(Object.entries(window.CBS.ICONS).map(([k, v]) => [k, v[0]])) : { star: '★ Estrella', music: '♫ Música', home: '⌂ Casa', shield: '⛨ Escudo', heart: '♥ Corazón', calendar: '📅 Calendario', users: '👥 Personas', chat: '💬 Mensaje', phone: '📞 Teléfono', mail: '✉ Correo', pin: '📍 Lugar', leaf: '🍃 Hoja' };
  const newWidget = (type) => ({ type, align: 'left', effect: 'fade-up', delay: 0, hover: 'none', hide: 'none', ...JSON.parse(JSON.stringify(WDEFAULTS[type])) });
  const newRow = (layout, widgetsByCol) => {
    const b = newBlock('row');
    b.layout = layout; b.effect = 'none';
    b.cols = layout.split('-').map((_, i) => ({ widgets: (widgetsByCol && widgetsByCol[i]) || [], boxed: false }));
    return b;
  };
  // Cambiar la distribución sin perder elementos: los de columnas que sobran pasan a la última que queda
  const setLayout = (b, layout) => {
    const n = layout.split('-').length;
    const cols = b.cols || [];
    while (cols.length < n) cols.push({ widgets: [], boxed: false });
    if (cols.length > n) { const extra = cols.splice(n); extra.forEach((c) => cols[n - 1].widgets.push(...c.widgets)); }
    b.cols = cols; b.layout = layout;
  };
  // Dibujo de una distribución (para los botones)
  const layoutSvg = (layout, w = 54, h = 26) => {
    const parts = layout.split('-').map(Number); const tot = parts.reduce((a, b) => a + b, 0); const gap = 3;
    let x = 0; const inner = w - gap * (parts.length - 1);
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">` + parts.map((p) => { const ww = inner * p / tot; const r = `<rect x="${x.toFixed(1)}" y="0" width="${ww.toFixed(1)}" height="${h}" rx="3"/>`; x += ww + gap; return r; }).join('') + '</svg>';
  };

  // ---------- Imágenes ----------
  const upload = async (file, statusEl) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) { alert('Solo imágenes PNG, JPG, WebP o GIF.'); return null; }
    if (file.size > 6 * 1024 * 1024) { alert('La imagen pesa más de 6 MB. Redúcela antes de subirla.'); return null; }
    if (statusEl) statusEl.textContent = 'Subiendo…';
    try {
      const r = await fetch('/admin/web/imagen', { method: 'POST', body: file, credentials: 'same-origin', headers: { 'Content-Type': file.type, 'X-CSRF-Token': CSRF, 'X-File-Name': encodeURIComponent(file.name || '') } });
      const d = await r.json().catch(() => ({ error: 'No se ha podido subir la imagen.' }));
      if (statusEl) statusEl.textContent = '';
      if (d.error) { alert(d.error); return null; }
      return d.url;
    } catch { if (statusEl) statusEl.textContent = ''; alert('No se ha podido subir la imagen.'); return null; }
  };
  const pickFiles = (multiple) => new Promise((resolve) => {
    const p = document.createElement('input');
    p.type = 'file'; p.accept = 'image/png,image/jpeg,image/webp,image/gif'; p.multiple = !!multiple;
    p.addEventListener('change', () => resolve([...p.files]));
    p.click();
  });

  // ---------- Selector de la biblioteca de medios ----------
  const pickMedia = () => new Promise(async (resolve) => {
    let list = [];
    try { list = await (await fetch('/admin/medios/lista.json', { credentials: 'same-origin' })).json(); } catch { list = []; }
    const dlg = document.createElement('dialog');
    dlg.className = 'media-picker';
    dlg.innerHTML = `<div class="media-picker-head"><strong>Biblioteca de medios</strong><input type="search" placeholder="Buscar…" data-q><button type="button" class="cat-close" data-x aria-label="Cerrar">×</button></div>
      <div class="media-picker-grid" data-grid></div>`;
    const grid = dlg.querySelector('[data-grid]');
    const draw = (q) => {
      const items = list.filter((m) => !q || (m.title || m.url).toLowerCase().includes(q.toLowerCase()));
      grid.innerHTML = items.length ? items.map((m) => `<button type="button" data-url="${esc(m.url)}" title="${esc(m.title || '')}"><img src="${esc(m.url)}" alt="" loading="lazy"><span>${esc(m.title || '')}</span></button>`).join('')
        : '<p class="vx-help">No hay imágenes. Súbelas en «Biblioteca de medios» o impórtalas desde canbonastre.org.</p>';
    };
    draw('');
    dlg.querySelector('[data-q]').addEventListener('input', (e) => draw(e.target.value));
    const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
    dlg.querySelector('[data-x]').addEventListener('click', () => done(null));
    dlg.addEventListener('cancel', () => done(null));
    grid.addEventListener('click', (e) => { const b = e.target.closest('[data-url]'); if (b) done(b.dataset.url); });
    document.body.appendChild(dlg);
    dlg.showModal();
  });

  // ---------- Limpieza de lo que se pega (Word, webs…) ----------
  const KEEP = { P: 1, H2: 1, H3: 1, H4: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, STRONG: 1, B: 1, EM: 1, I: 1, U: 1, A: 1, IMG: 1, BR: 1, HR: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1 };
  const RENAME = { H1: 'h2', H5: 'h4', H6: 'h4', DIV: 'p' };
  const cleanHtml = (dirty, doc = document) => {
    const tpl = doc.createElement('template');
    tpl.innerHTML = dirty;
    const walk = (node) => [...node.childNodes].forEach((n) => {
      if (n.nodeType === 8) { n.remove(); return; }
      if (n.nodeType !== 1) return;
      if (/^(SCRIPT|STYLE|META|LINK|TITLE|IFRAME|OBJECT|SVG|XML)$/.test(n.tagName) || n.tagName.includes(':')) { n.remove(); return; }
      walk(n);
      let el = n;
      if (RENAME[n.tagName]) { el = doc.createElement(RENAME[n.tagName]); while (n.firstChild) el.appendChild(n.firstChild); n.replaceWith(el); }
      else if (!KEEP[n.tagName]) { n.replaceWith(...n.childNodes); return; }
      [...el.attributes].forEach((a) => {
        const keep = (el.tagName === 'A' && a.name === 'href' && /^(https?:|mailto:|tel:|\/)/i.test(a.value)) ||
          (el.tagName === 'IMG' && (a.name === 'alt' || (a.name === 'src' && /^(https:|\/media\/|\/static\/)/i.test(a.value))));
        if (!keep) el.removeAttribute(a.name);
      });
    });
    walk(tpl.content);
    return tpl.innerHTML.replace(/<p>\s*<\/p>/g, '');
  };

  // ---------- Editor de texto enriquecido (dentro de un panel) ----------
  const richField = (obj, key, onChange, label, full = false) => {
    const wrap = document.createElement('div');
    wrap.className = 'bb-rich';
    wrap.innerHTML = (label ? `<label class="bb-rich-label">${esc(label)}</label>` : '') + `<div class="ve-bar" role="toolbar" aria-label="Formato">
        <select data-r-block aria-label="Tipo de texto"><option value="p">Texto normal</option><option value="h2">Título</option><option value="h3">Subtítulo</option><option value="h4">Apartado</option><option value="blockquote">Cita</option></select>
        <button type="button" data-r="bold" title="Negrita"><b>N</b></button><button type="button" data-r="italic" title="Cursiva"><i>K</i></button><button type="button" data-r="underline" title="Subrayado"><u>S</u></button>
        <button type="button" data-r="insertUnorderedList" title="Lista">•</button><button type="button" data-r="insertOrderedList" title="Lista numerada">1.</button>
        <button type="button" data-r-link title="Enlace">🔗</button><button type="button" data-r-img title="Imagen">🖼</button><button type="button" data-r="removeFormat" title="Quitar formato">Tx</button>
        ${full ? `<span class="sep"></span><button type="button" data-r="strikeThrough" title="Tachado"><s>T</s></button><button type="button" data-r="insertHorizontalRule" title="Línea separadora">―</button>
        <button type="button" data-r-table title="Tabla">▦</button><button type="button" data-r="undo" title="Deshacer (Ctrl+Z)">↶</button><button type="button" data-r="redo" title="Rehacer (Ctrl+Y)">↷</button>
        <button type="button" data-r-full title="Pantalla completa" aria-pressed="false">⛶</button>` : ''}
        <span class="bb-up" data-up></span>
      </div>
      <div class="ve-area theme-web w-prose" contenteditable="true" spellcheck="true"></div>${full ? '<div class="bb-count" data-count></div>' : ''}`;
    const area = wrap.querySelector('.ve-area');
    const up = wrap.querySelector('[data-up]');
    area.innerHTML = obj[key] || '<p><br></p>';
    let saved = null;
    const keep = () => { const s = getSelection(); if (s.rangeCount && area.contains(s.getRangeAt(0).commonAncestorContainer)) saved = s.getRangeAt(0).cloneRange(); };
    const restore = () => { area.focus(); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
    const count = wrap.querySelector('[data-count]');
    const recount = () => { if (count) { const w = (area.innerText || '').trim().split(/\s+/).filter(Boolean).length; count.textContent = `${w} palabra${w === 1 ? '' : 's'}`; } };
    const sync = () => { obj[key] = area.innerHTML; onChange('text'); recount(); };
    recount();
    const tb = wrap.querySelector('[data-r-table]');
    if (tb) {
      tb.addEventListener('mousedown', (e) => e.preventDefault());
      tb.addEventListener('click', () => {
        keep();
        const spec = prompt('Columnas x filas de la tabla (por ejemplo 3x4):', '2x3');
        const m = /^(\d{1,2})\s*[x×*]\s*(\d{1,2})$/i.exec(String(spec || '').trim());
        if (!m) return;
        const c = Math.min(8, Math.max(1, +m[1])); const r = Math.min(30, Math.max(2, +m[2]));
        const row = (tag) => '<tr>' + Array.from({ length: c }, () => `<${tag}>&nbsp;</${tag}>`).join('') + '</tr>';
        restore();
        document.execCommand('insertHTML', false, `<table><thead>${row('th')}</thead><tbody>${Array.from({ length: r - 1 }, () => row('td')).join('')}</tbody></table><p><br></p>`);
        sync();
      });
    }
    const fs = wrap.querySelector('[data-r-full]');
    if (fs) {
      fs.addEventListener('click', () => {
        const on = wrap.classList.toggle('is-full');
        fs.setAttribute('aria-pressed', String(on));
        document.body.classList.toggle('rich-full-open', on);
        area.focus();
      });
      wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape' && wrap.classList.contains('is-full')) fs.click(); });
    }
    ['keyup', 'mouseup', 'input', 'focus'].forEach((e) => area.addEventListener(e, keep));
    area.addEventListener('input', sync);
    wrap.querySelectorAll('[data-r]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => { restore(); document.execCommand(btn.dataset.r, false, null); sync(); });
    });
    const sel = wrap.querySelector('[data-r-block]');
    sel.addEventListener('change', () => { restore(); document.execCommand('formatBlock', false, sel.value); sync(); });
    const lk = wrap.querySelector('[data-r-link]');
    lk.addEventListener('mousedown', (e) => e.preventDefault());
    lk.addEventListener('click', () => {
      keep();
      const url = prompt('Dirección del enlace (https://…, mailto:…, tel:… o /web/…):', 'https://');
      if (!url || url === 'https://' || !/^(https?:\/\/|mailto:|tel:|\/)/i.test(url.trim())) return;
      restore();
      if (getSelection().isCollapsed) document.execCommand('insertHTML', false, `<a href="${esc(url.trim())}">${esc(url.trim())}</a>`);
      else document.execCommand('createLink', false, url.trim());
      sync();
    });
    const insertFiles = async (files, range) => {
      for (const f of files) {
        const url = await upload(f, up);
        if (!url) continue;
        if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); } else restore();
        document.execCommand('insertHTML', false, `<img src="${url}" alt="">`);
      }
      sync();
    };
    const im = wrap.querySelector('[data-r-img]');
    im.addEventListener('mousedown', (e) => e.preventDefault());
    im.addEventListener('click', async () => { keep(); const r = saved; insertFiles(await pickFiles(true), r); });
    area.addEventListener('paste', (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const imgs = [...cd.files].filter((f) => f.type.startsWith('image/'));
      if (imgs.length) { e.preventDefault(); keep(); insertFiles(imgs, saved); return; }
      const h = cd.getData('text/html');
      if (h) { e.preventDefault(); document.execCommand('insertHTML', false, cleanHtml(h)); sync(); }
    });
    area.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); area.classList.add('is-drag'); } });
    area.addEventListener('dragleave', () => area.classList.remove('is-drag'));
    area.addEventListener('drop', (e) => {
      area.classList.remove('is-drag');
      const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      let range = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
      if (range && !area.contains(range.startContainer)) range = null;
      insertFiles(files, range);
    });
    wrap.setValue = (html) => { if (document.activeElement !== area) area.innerHTML = html || '<p><br></p>'; };
    return wrap;
  };

  // ---------- Campos sencillos ----------
  const field = (label, html) => { const f = document.createElement('div'); f.className = 'field'; f.innerHTML = `<label>${esc(label)}</label>${html}`; return f; };
  const input = (obj, key, label, onChange, extra = '') => {
    const f = field(label, `<input value="${esc(obj[key] || '')}" ${extra}>`);
    f.querySelector('input').addEventListener('input', (e) => { obj[key] = e.target.value; onChange('text'); });
    return f;
  };
  const textarea = (obj, key, label, onChange) => {
    const f = field(label, `<textarea rows="3">${esc(obj[key] || '')}</textarea>`);
    f.querySelector('textarea').addEventListener('input', (e) => { obj[key] = e.target.value; onChange('text'); });
    return f;
  };
  const select = (obj, key, label, options, onChange) => {
    const f = field(label, `<select>${opts(options, obj[key])}</select>`);
    f.querySelector('select').addEventListener('change', (e) => { obj[key] = e.target.value; onChange('struct'); });
    return f;
  };
  const check = (obj, key, label, onChange) => {
    const f = document.createElement('label');
    f.className = 'check';
    f.innerHTML = `<input type="checkbox" ${obj[key] ? 'checked' : ''}> <span>${esc(label)}</span>`;
    f.querySelector('input').addEventListener('change', (e) => { obj[key] = e.target.checked; onChange('struct'); });
    return f;
  };
  // Selector de enlaces: páginas de la web, acciones del portal, contacto o una dirección propia (con buscador)
  let LINKS = { pages: [], actions: [], contact: [] };
  const linkLabel = (v) => {
    if (!v) return { ico: '∅', t: 'Sin enlace' };
    const all = [...LINKS.pages.map((x) => ({ ...x, ico: '📄' })), ...LINKS.actions.map((x) => ({ ...x, ico: '⭐' })), ...LINKS.contact.map((x) => ({ ...x, ico: '☎' }))];
    const f = all.find((x) => x.v === v);
    if (f) return { ico: f.ico, t: f.t };
    if (/^#/.test(v)) return { ico: '⚓', t: 'Ancla ' + v };
    if (/^tel:/.test(v)) return { ico: '☎', t: v.slice(4) };
    if (/^mailto:/.test(v)) return { ico: '✉', t: v.slice(7) };
    if (/^https?:/.test(v)) return { ico: '🌐', t: v.replace(/^https?:\/\/(www\.)?/, '') };
    return { ico: '🔗', t: v };
  };
  const linkInput = (obj, key, label, onChange) => {
    const f = document.createElement('div'); f.className = 'field bb-link';
    f.innerHTML = `<label>${esc(label)}</label><button type="button" class="bb-link-btn"><span class="bb-link-ico"></span><span class="bb-link-t"></span><span class="bb-link-car">▾</span></button>`;
    const btn = f.querySelector('.bb-link-btn');
    const paint = () => { const l = linkLabel(obj[key]); btn.querySelector('.bb-link-ico').textContent = l.ico; btn.querySelector('.bb-link-t').textContent = l.t; btn.title = obj[key] || ''; };
    paint();
    let pop = null;
    const close = () => { if (pop) { pop.remove(); pop = null; document.removeEventListener('mousedown', outside, true); } };
    const outside = (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(); };
    const set = (v) => { obj[key] = v; paint(); close(); onChange('struct'); };
    btn.addEventListener('click', () => {
      if (pop) return close();
      pop = document.createElement('div'); pop.className = 'bb-link-pop';
      const group = (title, list, ico) => list.length ? `<p class="bb-link-g">${esc(title)}</p>` + list.map((x) => `<button type="button" data-v="${esc(x.v)}" style="padding-left:${10 + (x.d || 0) * 16}px" class="${x.v === obj[key] ? 'on' : ''}"><span>${ico}</span>${esc(x.t)}</button>`).join('') : '';
      pop.innerHTML = `<input class="bb-link-q" placeholder="Buscar página o escribir una dirección…">
        <div class="bb-link-list">${group('Páginas de la web', LINKS.pages, '📄')}${group('Acciones del portal', LINKS.actions, '⭐')}${group('Contacto', LINKS.contact, '☎')}</div>
        <div class="bb-link-own"><input placeholder="https://…, /ruta, #ancla, tel:…, mailto:…" value="${esc(obj[key] && !linkLabel(obj[key]).ico.match(/📄|⭐/) ? obj[key] : '')}"><button type="button" class="btn btn-sm">Usar</button></div>
        <div class="bb-link-foot"><button type="button" data-clear class="btn btn-sm btn-ghost">Quitar enlace</button></div>`;
      f.appendChild(pop);
      const q = pop.querySelector('.bb-link-q');
      q.addEventListener('input', () => { const v = q.value.toLowerCase(); pop.querySelectorAll('.bb-link-list [data-v]').forEach((b) => { b.hidden = !!v && !b.textContent.toLowerCase().includes(v); }); });
      pop.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => set(b.dataset.v)));
      const own = pop.querySelector('.bb-link-own input');
      const useOwn = () => { let v = own.value.trim(); if (/^www\./i.test(v)) v = 'https://' + v; if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) v = 'mailto:' + v; if (/^\+?[\d\s]{9,15}$/.test(v)) v = 'tel:' + v.replace(/\s/g, ''); set(v); };
      pop.querySelector('.bb-link-own button').addEventListener('click', useOwn);
      own.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); useOwn(); } });
      pop.querySelector('[data-clear]').addEventListener('click', () => set(''));
      document.addEventListener('mousedown', outside, true);
      q.focus();
    });
    return f;
  };
  // Número opcional (vacío = automático)
  const numField = (obj, key, label, unit, min, max) => {
    const f = field(label, `<span class="bb-num"><input type="number" inputmode="numeric" ${min != null ? 'min="' + min + '"' : ''} ${max != null ? 'max="' + max + '"' : ''} placeholder="auto" value="${obj[key] != null && obj[key] !== '' && obj[key] !== 0 ? esc(obj[key]) : ''}"><em>${esc(unit || '')}</em></span>`);
    return f;
  };
  const numInput = (obj, key, label, unit, onChange, min, max) => {
    const f = numField(obj, key, label, unit, min, max);
    const i = f.querySelector('input');
    i.addEventListener('input', () => { obj[key] = i.value === '' ? null : Number(i.value); onChange('text'); });
    i.addEventListener('change', () => onChange('struct'));
    return f;
  };
  // Botones de alineación (izquierda, centro, derecha) en vez de un desplegable
  const AL_ICONS = { left: '<svg viewBox="0 0 16 16"><path d="M2 3h12M2 6.5h8M2 10h12M2 13.5h8"/></svg>', center: '<svg viewBox="0 0 16 16"><path d="M2 3h12M4 6.5h8M2 10h12M4 13.5h8"/></svg>', right: '<svg viewBox="0 0 16 16"><path d="M2 3h12M6 6.5h8M2 10h12M6 13.5h8"/></svg>',
    top: '<svg viewBox="0 0 16 16"><path d="M2 2h12M5 5v9M11 5v5"/></svg>', middle: '<svg viewBox="0 0 16 16"><path d="M2 8h12M5 3v10M11 5v6"/></svg>', bottom: '<svg viewBox="0 0 16 16"><path d="M2 14h12M5 2v9M11 6v5"/></svg>' };
  const seg = (obj, key, label, options, onChange, icons) => {
    const f = field(label, '<span class="bb-seg">' + Object.keys(options).map((k) => `<button type="button" data-v="${k}" title="${esc(options[k])}" class="${obj[key] === k ? 'on' : ''}">${icons && icons[k] ? icons[k] : esc(options[k])}</button>`).join('') + '</span>');
    f.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { obj[key] = b.dataset.v; f.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b)); onChange('struct'); }));
    return f;
  };
  const alignSeg = (obj, key, label, onChange) => seg(obj, key, label, { left: 'Izquierda', center: 'Centro', right: 'Derecha' }, onChange, AL_ICONS);
  // Subgrupo con título dentro de una pestaña
  const sub = (title, ...els) => { const d = document.createElement('div'); d.className = 'bb-sub'; d.innerHTML = `<p class="bb-sub-t">${esc(title)}</p>`; els.forEach((e) => e && d.appendChild(e)); return d; };
  const imageField = (obj, key, label, onChange) => {
    const f = document.createElement('div');
    f.className = 'field bb-img';
    f.innerHTML = `<label>${esc(label)}</label><div class="bb-img-box"><img alt="" ${obj[key] ? `src="${esc(obj[key])}"` : 'hidden'}><span class="bb-img-empty" ${obj[key] ? 'hidden' : ''}>Sin imagen · arrastra una aquí</span></div>
      <div class="bb-img-actions"><button type="button" class="btn btn-sm btn-ghost" data-up>Subir imagen</button><button type="button" class="btn btn-sm btn-ghost" data-lib>Biblioteca</button><button type="button" class="btn btn-sm btn-ghost" data-clear ${obj[key] ? '' : 'hidden'}>Quitar</button><span class="hint" data-st></span></div>`;
    const img = f.querySelector('img'); const empty = f.querySelector('.bb-img-empty'); const clear = f.querySelector('[data-clear]'); const st = f.querySelector('[data-st]');
    const set = (url) => { obj[key] = url || ''; img.hidden = !url; empty.hidden = !!url; clear.hidden = !url; if (url) img.src = url; onChange('struct'); };
    f.querySelector('[data-up]').addEventListener('click', async () => { const [file] = await pickFiles(false); if (file) { const u = await upload(file, st); if (u) set(u); } });
    clear.addEventListener('click', () => set(''));
    f.querySelector('[data-lib]').addEventListener('click', async () => { const u = await pickMedia(); if (u) set(u); });
    const box = f.querySelector('.bb-img-box');
    box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('is-drag'); });
    box.addEventListener('dragleave', () => box.classList.remove('is-drag'));
    box.addEventListener('drop', async (e) => {
      e.preventDefault(); box.classList.remove('is-drag');
      const file = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
      if (file) { const u = await upload(file, st); if (u) set(u); }
    });
    return f;
  };
  const colorField = (obj, key, label, onChange) => {
    const f = field(label, `<span class="bb-color"><input type="color" value="${esc(obj[key] || '#a3141b')}"><label class="check"><input type="checkbox" ${obj[key] ? '' : 'checked'}> <span>Automático</span></label></span>`);
    const c = f.querySelector('input[type=color]'); const auto = f.querySelector('input[type=checkbox]');
    c.disabled = auto.checked;
    c.addEventListener('input', () => { obj[key] = c.value; onChange('text'); });
    auto.addEventListener('change', () => { c.disabled = auto.checked; obj[key] = auto.checked ? '' : c.value; onChange('struct'); });
    return f;
  };
  const rangeField = (obj, key, label, min, max, step, unit, onChange) => {
    const f = field(label, `<span class="bb-range"><input type="range" min="${min}" max="${max}" step="${step}" value="${esc(obj[key] != null ? obj[key] : min)}"><output>${esc(obj[key] != null ? obj[key] : min)}${unit}</output></span>`);
    const r = f.querySelector('input'); const o = f.querySelector('output');
    r.addEventListener('input', () => { obj[key] = Number(r.value); o.textContent = r.value + unit; onChange('text'); });
    r.addEventListener('change', () => onChange('struct'));
    return f;
  };
  const row = (...els) => { const d = document.createElement('div'); d.className = 'form-grid'; els.forEach((e) => e && d.appendChild(e)); return d; };
  const CB = () => window.CBS || { FONTS: { '': ['Automática', ''] }, LOOPS: { '': 'Ninguno' }, EASES: { '': 'Suave' }, DIVIDERS: { '': 'Ninguna' }, TSHADOWS: {}, fontStack: () => '' };
  // Deslizador con su valor por defecto (↺ vuelve a él)
  const rangeDef = (obj, key, label, min, max, step, unit, def, onChange) => {
    const cur = () => (obj[key] != null && obj[key] !== '' ? obj[key] : def);
    const f = field(label, `<span class="bb-range"><input type="range" min="${min}" max="${max}" step="${step}" value="${esc(cur())}"><output>${esc(cur())}${unit}</output><button type="button" class="bb-reset" title="Volver al valor por defecto">↺</button></span>`);
    const r = f.querySelector('input'); const o = f.querySelector('output'); const rs = f.querySelector('.bb-reset');
    const paint = () => { r.value = cur(); o.textContent = cur() + unit; rs.hidden = obj[key] == null || obj[key] === '' || Number(obj[key]) === def; };
    r.addEventListener('input', () => { obj[key] = Number(r.value); paint(); onChange('text'); });
    r.addEventListener('change', () => onChange('struct'));
    rs.addEventListener('click', () => { delete obj[key]; paint(); onChange('struct'); });
    paint();
    return f;
  };
  // Tipografía: desplegable con una muestra del texto en la letra elegida
  const fontSelect = (obj, key, label, onChange) => {
    const F = CB().FONTS;
    const f = field(label, `<select class="bb-font">${Object.keys(F).map((k) => `<option value="${k}" ${(obj[key] || '') === k ? 'selected' : ''} style="font-family:${esc(F[k][1])}">${esc(F[k][0])}</option>`).join('')}</select><span class="bb-font-demo">Aa Bb Cc · Can Bonastre 2026</span>`);
    const s = f.querySelector('select'); const demo = f.querySelector('.bb-font-demo');
    const paint = () => { demo.style.fontFamily = F[s.value] && F[s.value][1] ? F[s.value][1] : ''; demo.hidden = !s.value; };
    s.addEventListener('change', () => { obj[key] = s.value; paint(); onChange('struct'); });
    paint();
    return f;
  };
  const TT = { '': 'Normal', upper: 'MAYÚSCULAS', lower: 'minúsculas', cap: 'Primera En Mayúscula' };
  const TSH = { '': 'Sin sombra', s: 'Suave', m: 'Media', l: 'Fuerte' };

  // Listas (tarjetas, fotos, cifras)
  const itemsEditor = (b, fields, addLabel, newItem, max, onChange) => {
    const box = document.createElement('div');
    box.className = 'bb-items';
    const draw = () => {
      box.innerHTML = '';
      b.items.forEach((it, i) => {
        const card = document.createElement('div');
        card.className = 'bb-item';
        const head = document.createElement('div');
        head.className = 'bb-item-head';
        head.innerHTML = `<strong>${i + 1}</strong><span><button type="button" class="icon-btn" data-l title="Antes" ${i ? '' : 'disabled'}>‹</button><button type="button" class="icon-btn" data-r title="Después" ${i < b.items.length - 1 ? '' : 'disabled'}>›</button><button type="button" class="icon-btn" data-x title="Quitar">×</button></span>`;
        head.querySelector('[data-l]').addEventListener('click', () => { [b.items[i - 1], b.items[i]] = [b.items[i], b.items[i - 1]]; onChange('struct'); draw(); });
        head.querySelector('[data-r]').addEventListener('click', () => { [b.items[i + 1], b.items[i]] = [b.items[i], b.items[i + 1]]; onChange('struct'); draw(); });
        head.querySelector('[data-x]').addEventListener('click', () => { b.items.splice(i, 1); onChange('struct'); draw(); });
        card.appendChild(head);
        fields.forEach(([k, label, kind, extra]) => card.appendChild(kind === 'image' ? imageField(it, k, label, onChange) : kind === 'text' ? textarea(it, k, label, onChange) : kind === 'link' ? linkInput(it, k, label, onChange)
          : kind === 'num' ? numInput(it, k, label, extra || '', onChange, 0, 60) : kind === 'sel' ? select(it, k, label, extra, onChange) : input(it, k, label, onChange)));
        box.appendChild(card);
      });
      if (b.items.length < max) {
        const add = document.createElement('div');
        add.className = 'bb-items-add';
        add.innerHTML = `<button type="button" class="btn btn-sm btn-ghost">+ ${esc(addLabel)}</button>`;
        add.querySelector('button').addEventListener('click', async () => {
          if (b.type === 'gallery') {
            const files = await pickFiles(true);
            for (const f of files.slice(0, max - b.items.length)) { const url = await upload(f); if (url) b.items.push({ image: url, caption: '' }); }
          } else b.items.push(newItem());
          onChange('struct'); draw();
        });
        box.appendChild(add);
      }
    };
    draw();
    return box;
  };

  /**
   * Pinta en `body` los campos de un bloque. meta = { effects, bgs, aligns, spaces }.
   * onChange(kind): 'text' (escritura) o 'struct' (cambio que conviene repintar enseguida).
   */
  function fieldsFor(b, body, meta, onChange) {
    const contenido = document.createElement('div');
    contenido.className = 'bb-group';
    const estilo = document.createElement('div');
    estilo.className = 'bb-group';
    estilo.innerHTML = '<p class="bb-group-title">Estilo y efecto</p>';
    switch (b.type) {
      case 'row': {
        b.cols = b.cols || [];
        const lay = document.createElement('div');
        lay.className = 'field';
        lay.innerHTML = '<label>Columnas</label><div class="bb-layouts">' + Object.keys(meta.layouts).map((k) => `<button type="button" data-l="${k}" class="${k === b.layout ? 'on' : ''}" title="${esc(meta.layouts[k])}">${layoutSvg(k)}<small>${esc(meta.layouts[k])}</small></button>`).join('') + '</div>';
        lay.querySelectorAll('[data-l]').forEach((x) => x.addEventListener('click', () => { setLayout(b, x.dataset.l); onChange('rebuild'); }));
        contenido.append(lay, input(b, 'title', 'Título de la sección (opcional)', onChange));
        const cl = document.createElement('div');
        cl.className = 'bb-cols-list';
        cl.innerHTML = '<p class="bb-group-title">Contenido de las columnas</p>' + b.cols.map((c, ci) => `<div class="bb-col-row"><span>Columna ${ci + 1} · ${c.widgets.length} elemento${c.widgets.length === 1 ? '' : 's'}</span><label class="check"><input type="checkbox" data-boxed="${ci}" ${c.boxed ? 'checked' : ''}> <span>En tarjeta</span></label></div>`).join('') +
          '<p class="vx-help">Para añadir elementos, arrástralos desde «＋ Elementos» a la columna, o selecciona la columna en la página y haz clic en el elemento.</p>';
        cl.querySelectorAll('[data-boxed]').forEach((x) => x.addEventListener('change', () => { b.cols[+x.dataset.boxed].boxed = x.checked; onChange('struct'); }));
        contenido.append(cl);
        estilo.append(select(b, 'bg', 'Fondo', meta.bgs, () => onChange('rebuild')));
        if (b.bg === 'image') estilo.append(imageField(b, 'bg_image', 'Imagen de fondo', onChange),
          sub('Capa sobre la imagen', row(colorField(b, 'ov_color', 'Color de la capa', onChange), rangeField(b, 'overlay', 'Opacidad de la capa', 0, 90, 5, ' %', onChange))),
          sub('Imagen', select(b, 'bg_pos', 'Encuadre', { center: 'Centro', top: 'Arriba', bottom: 'Abajo' }, onChange),
            check(b, 'bg_fixed', 'Fondo fijo al desplazar (efecto parallax)', onChange), check(b, 'bg_zoom', 'Zoom lento y continuo (efecto Ken Burns)', onChange)));
        if (b.bg === 'none') estilo.append(colorField(b, 'bg_color', 'Color de fondo propio', onChange));
        if (b.bg === 'gradient') estilo.append(sub('Degradado', row(colorField(b, 'bg_color', 'Color inicial', onChange), colorField(b, 'bg_color2', 'Color final', onChange)), rangeDef(b, 'bg_angle', 'Dirección', 0, 360, 5, '°', 135, onChange)));
        estilo.append(
          row(select(b, 'width', 'Ancho', { boxed: 'Normal (centrado)', narrow: 'Estrecho', full: 'Todo el ancho' }, onChange), select(b, 'gap', 'Separación entre columnas', { none: 'Sin separación', s: 'Poca', m: 'Normal', l: 'Mucha' }, onChange)),
          row(select(b, 'valign', 'Alinear columnas', { top: 'Arriba', center: 'Al centro', bottom: 'Abajo' }, onChange), select(b, 'text_color', 'Color del texto', { auto: 'Automático', light: 'Claro', dark: 'Oscuro' }, onChange)),
          select(b, 'align', 'Alineación del título', meta.aligns, onChange), select(b, 'space', 'Espacio arriba y abajo', meta.spaces, onChange));
        const resp = document.createElement('div');
        resp.className = 'bb-group';
        resp.innerHTML = '<p class="bb-group-title">📱 Responsive</p>';
        resp.append(select(b, 'tablet', 'En tableta', { auto: 'Automático (3-4 columnas pasan a 2)', stack: 'Una debajo de otra', keep: 'Mantener las columnas' }, onChange),
          check(b, 'reverse', 'En el móvil, invertir el orden de las columnas', onChange),
          select(b, 'hide', 'Mostrar en', { none: 'Todos los dispositivos', mobile: 'Solo ordenador y tableta', desktop: 'Solo móvil' }, onChange),
          input(b, 'anchor', 'Ancla para enlazar (opcional, p. ej. «horarios» → #horarios)', onChange),
          select(b, 'audience', '👁 Quién ve esta sección', { all: 'Todo el mundo', members: 'Solo los socios/as', nonmembers: 'Solo quienes no son socios/as', guests: 'Solo quienes no han entrado', users: 'Solo quienes han entrado con su cuenta' }, onChange),
          check(b, 'overlap', 'Subir sobre la sección de arriba (como las tarjetas bajo el carrusel)', onChange));
        estilo.append(select(b, 'effect', 'Efecto del título al aparecer', meta.effects, onChange));
        estilo.append(sub('Tipografía y color', row(fontSelect(b, 'r_hfont', 'Letra de los títulos', onChange), fontSelect(b, 'r_font', 'Letra del texto', onChange)), colorField(b, 'r_color', 'Color de todo el texto', onChange)));
        estilo.append(sub('Formas separadoras (arriba y abajo)', row(select(b, 'div_top', 'Forma arriba', CB().DIVIDERS, onChange), colorField(b, 'div_tc', 'Color', onChange)),
          row(select(b, 'div_bot', 'Forma abajo', CB().DIVIDERS, onChange), colorField(b, 'div_bc', 'Color', onChange)),
          row(rangeDef(b, 'div_h', 'Alto de la forma', 20, 200, 5, ' px', 70, onChange)), check(b, 'div_flip', 'Voltear la forma', onChange),
          (() => { const p = document.createElement('p'); p.className = 'vx-help'; p.textContent = 'Pon el color de la sección vecina para que encajen (automático: el fondo de la página).'; return p; })()));
        estilo.append(sub('Caja de la sección', row(numInput(b, 'r_mx', 'Margen a los lados', 'px', onChange, 0, 200), numInput(b, 'r_rad', 'Redondeo', 'px', onChange, 0, 80)),
          select(b, 'r_shadow', 'Sombra', { '': 'Sin sombra', s: 'Suave', m: 'Media', l: 'Fuerte' }, onChange)));
        resp.append(select(b, 'r_anim', 'Animación de toda la sección al aparecer', meta.effects, onChange));
        estilo.append(sub('Espaciado y tamaño', row(numInput(b, 'pt', 'Espacio arriba', 'px', onChange, 0, 400), numInput(b, 'pb', 'Espacio abajo', 'px', onChange, 0, 400)),
          row(numInput(b, 'minh', 'Alto mínimo', 'px', onChange, 0, 1200), numInput(b, 'cw', 'Ancho del contenido', 'px', onChange, 0, 1800))));
        contenido.dataset.tab = 'content'; estilo.dataset.tab = 'style'; resp.dataset.tab = 'adv';
        body.append(contenido, estilo, resp);
        return;
      }
      case 'hero':
        contenido.append(input(b, 'title', 'Título', onChange), textarea(b, 'text', 'Texto', onChange), imageField(b, 'image', 'Imagen de fondo', onChange),
          row(input(b, 'button', 'Texto del botón', onChange), linkInput(b, 'href', 'Enlace del botón', onChange)));
        estilo.append(select(b, 'height', 'Altura', { s: 'Baja', m: 'Media', l: 'Alta' }, onChange));
        break;
      case 'text':
        contenido.append(richField(b, 'html', onChange));
        estilo.append(select(b, 'width', 'Ancho del texto', { narrow: 'Columna de lectura', wide: 'Todo el ancho' }, onChange));
        break;
      case 'image_text':
        contenido.append(imageField(b, 'image', 'Imagen', onChange), input(b, 'alt', 'Descripción de la imagen (accesibilidad)', onChange), richField(b, 'html', onChange, 'Texto'),
          row(input(b, 'button', 'Texto del botón (opcional)', onChange), linkInput(b, 'href', 'Enlace del botón', onChange)));
        estilo.append(select(b, 'side', 'Imagen a la', { left: 'Izquierda', right: 'Derecha' }, onChange));
        break;
      case 'columns': {
        b.cols = b.cols || [];
        contenido.append(input(b, 'title', 'Título (opcional)', onChange));
        b.cols.forEach((c, ci) => contenido.append(richField(c, 'html', onChange, `Columna ${ci + 1}`)));
        const n = document.createElement('div');
        n.className = 'field';
        n.innerHTML = `<label>Número de columnas</label><select>${[2, 3, 4].map((k) => `<option ${k === b.cols.length ? 'selected' : ''}>${k}</option>`).join('')}</select>`;
        n.querySelector('select').addEventListener('change', (e) => {
          const k = parseInt(e.target.value, 10);
          while (b.cols.length < k) b.cols.push({ html: '<p>Nueva columna</p>' });
          b.cols.length = k;
          onChange('rebuild');
        });
        estilo.append(n);
        break;
      }
      case 'cards':
        b.items = b.items || [];
        contenido.append(input(b, 'title', 'Título (opcional)', onChange), itemsEditor(b, [['image', 'Imagen', 'image'], ['title', 'Título'], ['text', 'Texto', 'text'], ['href', 'Enlace (opcional)', 'link']], 'Añadir tarjeta', () => ({ image: '', title: '', text: '', href: '' }), 12, onChange));
        break;
      case 'gallery':
        b.items = b.items || [];
        contenido.append(input(b, 'title', 'Título (opcional)', onChange), itemsEditor(b, [['image', 'Foto', 'image'], ['caption', 'Pie de foto']], 'Añadir fotos (puedes elegir varias)', () => ({ image: '', caption: '' }), 24, onChange));
        break;
      case 'stats':
        b.items = b.items || [];
        contenido.append(input(b, 'title', 'Título (opcional)', onChange), itemsEditor(b, [['number', 'Cifra'], ['label', 'Texto']], 'Añadir cifra', () => ({ number: '', label: '' }), 6, onChange));
        break;
      case 'quote':
        contenido.append(textarea(b, 'text', 'Cita', onChange), input(b, 'author', 'Autor/a', onChange));
        break;
      case 'cta':
        contenido.append(input(b, 'title', 'Título', onChange), textarea(b, 'text', 'Texto', onChange), row(input(b, 'button', 'Texto del botón', onChange), linkInput(b, 'href', 'Enlace del botón', onChange)));
        break;
      case 'button':
        contenido.append(input(b, 'text', 'Texto del botón', onChange), linkInput(b, 'href', 'Enlace', onChange));
        estilo.append(row(select(b, 'style', 'Color', { primary: 'Rojo', gold: 'Dorado', outline: 'Solo borde' }, onChange), select(b, 'size', 'Tamaño', { m: 'Normal', l: 'Grande' }, onChange)));
        break;
      case 'spacer':
        contenido.append(select(b, 'size', 'Alto del espacio', { s: 'Pequeño', m: 'Mediano', l: 'Grande' }, onChange), check(b, 'line', 'Mostrar una línea separadora', onChange));
        break;
      default: break;
    }
    if (b.type !== 'spacer') {
      estilo.append(row(select(b, 'align', 'Alineación', meta.aligns, onChange), select(b, 'space', 'Espaciado', meta.spaces, onChange)));
      if (b.type !== 'hero') estilo.append(select(b, 'bg', 'Fondo', meta.bgs, onChange));
    }
    estilo.append(select(b, 'effect', 'Efecto al aparecer', meta.effects, onChange));
    contenido.dataset.tab = 'content'; estilo.dataset.tab = 'style';
    body.append(contenido, estilo);
  }

  // ---------- Selector de iconos: dibujados y emojis, con buscador ----------
  const EMOJI_SETS = {
    'Marcas y flechas': '✔️ ✅ ☑️ ✓ ✗ ❌ ⭐ ★ • ➜ → ▶️ 👉 📌 💡 ❗ ❓ 🔥 ❤️ 💯',
    'Barrio y naturaleza': '🏡 🏠 🏘️ 🌳 🌸 🌻 🐱 🐶 🐾 ☀️ 🌙 🚗 🚲 🅿️ 🚌 🔧 🧹 ♻️ 🗑️ 💧',
    'Fiestas y ocio': '🎉 🎊 🎈 🎶 🎵 🎤 🍽️ 🍷 🥘 🎂 ⚽ 🏀 🎨 📚 🎭 🎁 🧒 🏊 🎄 🎃',
    'Personas y contacto': '👥 👨‍👩‍👧 👵 🤝 🙋 📅 🕒 📍 📞 ✉️ 💬 📱 💶 💳 📄 📝 🔒 🛡️ ℹ️ 🔔',
  };
  const iconHtml = (k) => {
    if (!k) return '';
    if (SVG_ICONS[k]) return (CB().iconSvg && CB().iconSvg(k, 18)) || esc(String(SVG_ICONS[k]).slice(0, 2));
    return esc(k);
  };
  let ipop = null;
  const ipOut = (e) => { if (ipop && !ipop.contains(e.target)) closeIconPicker(); };
  const ipKey = (e) => { if (e.key === 'Escape' && ipop) { e.stopPropagation(); closeIconPicker(); } };
  function closeIconPicker() {
    if (!ipop) return;
    ipop.remove(); ipop = null;
    document.removeEventListener('mousedown', ipOut, true); document.removeEventListener('keydown', ipKey, true);
  }
  // opts.none: texto del botón para quitar el icono (o usar el general). cb(valor) con '' = sin icono propio.
  const openIconPicker = (anchor, cur, opts, cb) => {
    closeIconPicker();
    const p = document.createElement('div');
    p.className = 'bb-ipop'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Elegir icono');
    const btn = (v, html, title) => `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}" title="${esc(title)}">${html}</button>`;
    p.innerHTML = `<div class="bb-ipop-head"><input type="search" placeholder="Buscar: casa, flecha, corazón…" data-q aria-label="Buscar icono"><button type="button" class="icon-btn" data-close aria-label="Cerrar">×</button></div>` +
      (opts.none ? `<button type="button" class="bb-ipop-none ${!cur ? 'on' : ''}" data-v="">${esc(opts.none)}</button>` : '') +
      '<div class="bb-ipop-body"><p class="bb-ipop-t">Dibujados (toman el color del diseño)</p><div class="bb-ipop-grid">' + Object.keys(SVG_ICONS).map((k) => btn(k, iconHtml(k), SVG_ICONS[k])).join('') + '</div>' +
      Object.keys(EMOJI_SETS).map((g) => `<p class="bb-ipop-t">${esc(g)}</p><div class="bb-ipop-grid bb-ipop-emo">${EMOJI_SETS[g].split(' ').map((e) => btn(e, esc(e), g)).join('')}</div>`).join('') +
      '</div><div class="bb-ipop-foot"><input maxlength="8" placeholder="O pega aquí otro emoji o símbolo" data-own aria-label="Otro icono"><button type="button" class="btn btn-sm" data-own-ok>Usar</button></div>';
    document.body.appendChild(p); ipop = p;
    const r = anchor.getBoundingClientRect(); const W = Math.min(320, window.innerWidth - 16); const H = Math.min(440, window.innerHeight - 16);
    p.style.width = W + 'px'; p.style.maxHeight = H + 'px';
    p.style.left = Math.max(8, Math.min(window.innerWidth - W - 8, r.left)) + 'px';
    p.style.top = (r.bottom + 6 + H > window.innerHeight ? Math.max(8, r.top - H - 6) : r.bottom + 6) + 'px';
    const pickV = (v) => { closeIconPicker(); cb(v); };
    p.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) return closeIconPicker();
      const b = e.target.closest('[data-v]'); if (b) pickV(b.dataset.v);
    });
    const own = p.querySelector('[data-own]');
    const useOwn = () => { const v = own.value.trim(); if (v) pickV(v); };
    p.querySelector('[data-own-ok]').addEventListener('click', useOwn);
    own.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); useOwn(); } });
    const q = p.querySelector('[data-q]');
    q.addEventListener('input', () => {
      const t = q.value.trim().toLowerCase();
      p.querySelectorAll('.bb-ipop-grid').forEach((g) => {
        let any = false;
        g.querySelectorAll('button').forEach((b) => { const ok = !t || (b.title + ' ' + b.dataset.v).toLowerCase().includes(t); b.hidden = !ok; any = any || ok; });
        g.hidden = !any; if (g.previousElementSibling) g.previousElementSibling.hidden = !any;
      });
    });
    setTimeout(() => { document.addEventListener('mousedown', ipOut, true); document.addEventListener('keydown', ipKey, true); q.focus(); });
  };
  // Botón que muestra el icono elegido y abre el selector
  const iconField = (obj, key, label, onChange, opts = {}, after) => {
    const f = field(label, '<button type="button" class="bb-icon-btn"><span class="bb-icon-cur"></span><span class="bb-icon-name"></span><span class="bb-icon-chg">Cambiar ▾</span></button>');
    const b = f.querySelector('button');
    const paint = () => {
      const v = obj[key] || '';
      b.querySelector('.bb-icon-cur').innerHTML = v ? iconHtml(v) : '∅';
      b.querySelector('.bb-icon-name').textContent = v ? (SVG_ICONS[v] ? String(SVG_ICONS[v]) : 'Emoji ' + v) : (opts.none || 'Sin icono');
    };
    b.addEventListener('click', () => openIconPicker(b, obj[key] || '', opts, (v) => { if (v) obj[key] = v; else obj[key] = opts.empty != null ? opts.empty : ''; paint(); onChange('struct'); if (after) after(); }));
    paint();
    return f;
  };

  // ---------- Lista con iconos: un punto por fila (icono + texto), Intro para añadir, arrastrar para ordenar ----------
  const LIST_MAX = 40;
  const listEditor = (w, onChange) => {
    const box = document.createElement('div');
    box.className = 'bb-list';
    let dragFrom = -1;
    const grow = (ta) => { ta.style.height = 'auto'; ta.style.height = Math.max(34, ta.scrollHeight) + 'px'; };
    const move = (from, to, focus) => {
      if (to < 0 || to >= w.items.length || from === to) return;
      const [it] = w.items.splice(from, 1); w.items.splice(to, 0, it);
      onChange('struct'); draw(focus ? to : null);
    };
    const draw = (focus, caret) => {
      box.innerHTML = '';
      const list = document.createElement('div');
      list.className = 'bb-list-items';
      w.items.forEach((it, i) => {
        const r = document.createElement('div');
        r.className = 'bb-li';
        const num = w.style === 'numbers';
        r.innerHTML = `<span class="bb-li-drag" draggable="true" title="Arrastra para cambiar el orden (o Alt + ↑ / ↓)">⠿</span>
          <button type="button" class="bb-li-ico${it.icon ? ' own' : ''}" ${num ? 'disabled' : ''} title="${num ? 'Lista numerada' : it.icon ? 'Icono propio de este punto · pulsa para cambiarlo' : 'Icono general de la lista · pulsa para poner otro solo a este punto'}">${num ? i + 1 : iconHtml(it.icon || (w.style === 'checks' ? 'check' : w.icon))}</button>
          <textarea rows="1" maxlength="300" placeholder="Escribe el punto ${i + 1}…" data-li-key="items.${i}.text" aria-label="Punto ${i + 1}">${esc(it.text || '')}</textarea>
          <span class="bb-li-act"><button type="button" class="icon-btn${it.title || it.href ? ' on' : ''}" data-more title="Título en negrita y enlace" aria-expanded="false">⋯</button><button type="button" class="icon-btn" data-dup title="Duplicar">⧉</button><button type="button" class="icon-btn" data-x title="Quitar este punto">×</button></span>`;
        const more = document.createElement('div');
        more.className = 'bb-li-more';
        more.hidden = true;
        more.append(input(it, 'title', 'Título en negrita (va delante del texto)', onChange), linkInput(it, 'href', 'Enlace al pulsar el punto', onChange));
        const ti = more.querySelector('input'); if (ti) ti.dataset.liKey = `items.${i}.title`;
        r.appendChild(more);
        const ta = r.querySelector('textarea');
        ta.addEventListener('input', () => { it.text = ta.value.replace(/\s*\n\s*/g, ' '); grow(ta); onChange('text'); });
        ta.addEventListener('keydown', (e) => {
          const s = ta.selectionStart; const en = ta.selectionEnd;
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (w.items.length >= LIST_MAX) return;
            const rest = ta.value.slice(en);
            it.text = ta.value.slice(0, s).trimEnd();
            w.items.splice(i + 1, 0, { text: rest.trimStart() });
            onChange('struct'); draw(i + 1, 0);
          } else if (e.key === 'Backspace' && s === 0 && en === 0 && i > 0) {
            e.preventDefault();
            const prev = w.items[i - 1]; const at = (prev.text || '').length;
            prev.text = (prev.text || '') + (prev.text && it.text ? ' ' : '') + (it.text || '');
            w.items.splice(i, 1);
            onChange('struct'); draw(i - 1, at + (at && it.text ? 1 : 0));
          } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault(); move(i, i + (e.key === 'ArrowUp' ? -1 : 1), true);
          } else if (e.key === 'ArrowUp' && s === 0 && i > 0) {
            e.preventDefault(); focusAt(i - 1);
          } else if (e.key === 'ArrowDown' && en === ta.value.length && i < w.items.length - 1) {
            e.preventDefault(); focusAt(i + 1, 0);
          }
        });
        ta.addEventListener('paste', (e) => {
          const t = e.clipboardData && e.clipboardData.getData('text/plain');
          if (!t || !/\n/.test(t.trim())) return;
          e.preventDefault();
          const lines = t.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•·✔✓✅▪►→]|\d+[.)])\s*/, '').trim()).filter(Boolean);
          if (!lines.length) return;
          // Punto vacío: la primera línea lo rellena. Con texto: cada línea pegada es un punto nuevo debajo.
          const rest = ta.value.trim() ? lines : lines.slice(1);
          if (!ta.value.trim()) it.text = lines[0];
          const extra = rest.slice(0, LIST_MAX - w.items.length).map((text) => ({ text }));
          w.items.splice(i + 1, 0, ...extra);
          onChange('struct'); draw(i + extra.length);
        });
        r.querySelector('.bb-li-ico').addEventListener('click', (e) => openIconPicker(e.currentTarget, it.icon || '', { none: '↺ Usar el icono general de la lista' }, (v) => { if (v) it.icon = v; else delete it.icon; onChange('struct'); draw(); }));
        const mb = r.querySelector('[data-more]');
        mb.addEventListener('click', () => { more.hidden = !more.hidden; mb.setAttribute('aria-expanded', String(!more.hidden)); r.classList.toggle('is-open', !more.hidden); if (!more.hidden && ti) ti.focus(); });
        r.querySelector('[data-dup]').addEventListener('click', () => { if (w.items.length >= LIST_MAX) return; w.items.splice(i + 1, 0, JSON.parse(JSON.stringify(it))); onChange('struct'); draw(i + 1); });
        r.querySelector('[data-x]').addEventListener('click', () => { w.items.splice(i, 1); onChange('struct'); draw(w.items.length ? Math.min(i, w.items.length - 1) : null); });
        // Arrastrar para ordenar
        const h = r.querySelector('.bb-li-drag');
        h.addEventListener('dragstart', (e) => { dragFrom = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'bb-li'); try { e.dataTransfer.setDragImage(r, 20, 18); } catch { /* */ } r.classList.add('is-drag'); e.stopPropagation(); });
        h.addEventListener('dragend', () => { dragFrom = -1; list.querySelectorAll('.bb-li').forEach((x) => x.classList.remove('is-drag', 'drop-before', 'drop-after')); });
        r.addEventListener('dragover', (e) => {
          if (dragFrom < 0) return;
          e.preventDefault(); e.stopPropagation();
          const rc = r.getBoundingClientRect(); const before = e.clientY < rc.top + rc.height / 2;
          r.classList.toggle('drop-before', before); r.classList.toggle('drop-after', !before);
        });
        r.addEventListener('dragleave', () => r.classList.remove('drop-before', 'drop-after'));
        r.addEventListener('drop', (e) => {
          if (dragFrom < 0) return;
          e.preventDefault(); e.stopPropagation();
          const rc = r.getBoundingClientRect(); let to = e.clientY < rc.top + rc.height / 2 ? i : i + 1;
          const from = dragFrom; dragFrom = -1;
          if (from < to) to -= 1;
          if (from !== to) move(from, to, false); else draw();
        });
        list.appendChild(r);
      });
      box.appendChild(list);
      if (!w.items.length) box.insertAdjacentHTML('beforeend', '<p class="bb-list-empty">La lista está vacía. Añade el primer punto.</p>');
      const foot = document.createElement('div');
      foot.className = 'bb-list-foot';
      foot.innerHTML = `<button type="button" class="btn btn-sm" data-add ${w.items.length >= LIST_MAX ? 'disabled' : ''}>＋ Añadir punto</button><span class="bb-list-n">${w.items.length} punto${w.items.length === 1 ? '' : 's'}</span>`;
      foot.querySelector('[data-add]').addEventListener('click', () => { w.items.push({ text: '' }); onChange('struct'); draw(w.items.length - 1); });
      box.appendChild(foot);
      const growAll = () => box.querySelectorAll('.bb-li textarea').forEach(grow);
      requestAnimationFrame(growAll); setTimeout(growAll, 120);
      if (focus != null) focusAt(focus, caret);
    };
    const focusAt = (i, caret) => setTimeout(() => {
      const t = box.querySelectorAll('.bb-li textarea')[i]; if (!t) return;
      t.focus(); const c = caret == null ? t.value.length : caret; t.setSelectionRange(c, c);
    });
    box.redraw = () => draw();
    draw();
    return box;
  };
  const LIST_STYLES = { icons: ['✔', 'Icono'], circle: ['◉', 'En círculo'], checks: ['✓', 'Visto bueno'], numbers: ['1·2·3', 'Números'], cards: ['▭', 'Tarjetas'] };

  function iconPicker(w, onChange) {
    return iconField(w, 'icon', 'Icono', onChange, { none: '∅ Sin icono' });
  }
  function widgetFields(w, body, meta, onChange) {
    const contenido = document.createElement('div'); contenido.className = 'bb-group';
    const estilo = document.createElement('div'); estilo.className = 'bb-group'; estilo.innerHTML = '<p class="bb-group-title">Estilo</p>';
    const fx = document.createElement('div'); fx.className = 'bb-group'; fx.innerHTML = '<p class="bb-group-title">✨ Efectos y responsive</p>';
    switch (w.type) {
      case 'heading':
        contenido.append(input(w, 'eyebrow', 'Antetítulo (texto pequeño encima, opcional)', onChange), input(w, 'text', 'Texto del título', onChange));
        estilo.append(select(w, 'eyebrow_color', 'Color del antetítulo', { main: 'Color principal', gold: 'Dorado', light: 'Blanco' }, onChange));
        estilo.append(row(select(w, 'size', 'Tamaño', { s: 'Pequeño', m: 'Mediano', sec: 'Título de sección', l: 'Grande', xl: 'Enorme' }, onChange), select(w, 'level', 'Nivel (para buscadores)', { h2: 'Título (H2)', h3: 'Subtítulo (H3)', h4: 'Apartado (H4)' }, onChange)), colorField(w, 'color', 'Color', onChange));
        break;
      case 'text':
        contenido.append(richField(w, 'html', onChange));
        estilo.append(select(w, 'style', 'Tipo de texto', { normal: 'Normal', lead: 'Destacado (más grande)', muted: 'Suave (gris)', small: 'Pequeño' }, onChange));
        contenido.append(imageField(w, 'image', 'Foto al lado del texto (opcional)', onChange), select(w, 'image_side', 'La foto va a la', { right: 'Derecha', left: 'Izquierda' }, onChange));
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">Escribe <strong>{cuota}</strong> y en la web saldrá el importe de la cuota anual.</p>');
        break;
      case 'image':
        contenido.append(imageField(w, 'image', 'Imagen', onChange), input(w, 'alt', 'Descripción (accesibilidad)', onChange), input(w, 'caption', 'Pie de foto (opcional)', onChange), linkInput(w, 'href', 'Enlace al pulsar (opcional)', onChange),
          row(input(w, 'badge', 'Etiqueta sobre la foto (p. ej. {cuota})', onChange), input(w, 'badge_text', 'Texto de la etiqueta', onChange)),
          rangeField(w, 'maxw', 'Ancho máximo (0 = todo el ancho de la columna)', 0, 1200, 20, ' px', onChange));
        estilo.append(row(select(w, 'shape', 'Forma', { square: 'Esquinas rectas', rounded: 'Redondeada', circle: 'Círculo' }, onChange), select(w, 'ratio', 'Proporción', { auto: 'Original', '1-1': 'Cuadrada', '4-3': '4:3', '16-9': '16:9 panorámica', '3-4': 'Vertical 3:4' }, onChange)), check(w, 'shadow', 'Con sombra', onChange));
        break;
      case 'button':
        contenido.append(input(w, 'text', 'Texto del botón', onChange), linkInput(w, 'href', 'Enlace', onChange));
        estilo.append(row(select(w, 'style', 'Color', { primary: 'Color principal', gold: 'Dorado', dark: 'Oscuro', outline: 'Solo borde', light: 'Blanco', glass: 'Transparente (sobre fondos)', 'ghost-light': 'Borde blanco', wa: 'WhatsApp (verde)' }, onChange), select(w, 'size', 'Tamaño', { s: 'Pequeño', m: 'Normal', l: 'Grande' }, onChange)),
          check(w, 'inline', 'En línea: al lado de otros botones', onChange), check(w, 'full', 'Ocupar todo el ancho de la columna', onChange));
        break;
      case 'iconbox':
        contenido.append(iconPicker(w, onChange), input(w, 'title', 'Título', onChange), textarea(w, 'text', 'Texto', onChange), linkInput(w, 'href', 'Enlace (opcional)', onChange), input(w, 'more', 'Texto del enlace (p. ej. «Ver la agenda →»)', onChange));
        if (!w.style) w.style = w.boxed ? 'boxed' : 'plain';
        estilo.append(select(w, 'style', 'Diseño', { plain: 'Sencillo', boxed: 'En tarjeta blanca', feature: 'Tarjeta con borde (como «Qué hacemos»)' }, (k) => { w.boxed = w.style === 'boxed'; onChange(k); }));
        break;
      case 'number':
        contenido.append(row(input(w, 'number', 'Cifra (p. ej. +300, 25 €, 50)', onChange), input(w, 'label', 'Texto', onChange)), check(w, 'count', 'Contar desde 0 al aparecer', onChange));
        break;
      case 'list': {
        w.items = (w.items || []).map((i) => (i && typeof i === 'object' ? i : { text: String(i || '') }));
        if (!w.style) w.style = 'icons';
        const le = listEditor(w, onChange);
        const st = field('Diseño de la lista', '<div class="bb-lstyles">' + Object.keys(LIST_STYLES).map((k) => `<button type="button" data-s="${k}" class="${w.style === k ? 'on' : ''}"><span>${esc(LIST_STYLES[k][0])}</span><small>${esc(LIST_STYLES[k][1])}</small></button>`).join('') + '</div>');
        const icoF = iconField(w, 'icon', 'Icono para todos los puntos', onChange, { empty: '✔' }, () => le.redraw());
        const paintSt = () => { st.querySelectorAll('[data-s]').forEach((x) => x.classList.toggle('on', x.dataset.s === w.style)); icoF.hidden = w.style === 'numbers' || w.style === 'checks'; };
        st.querySelectorAll('[data-s]').forEach((x) => x.addEventListener('click', () => { w.style = x.dataset.s; paintSt(); onChange('struct'); le.redraw(); }));
        paintSt();
        contenido.append(st, icoF, le);
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help"><strong>Intro</strong> crea un punto nuevo · pega varias líneas y se crea un punto por línea · arrastra <strong>⠿</strong> para ordenar · pulsa el icono de un punto para cambiar solo ese · <strong>⋯</strong> añade título en negrita o enlace. También puedes hacer doble clic en el texto de la página.</p>');
        estilo.append(sub('Iconos', row(colorField(w, 'icon_color', 'Color del icono', onChange), colorField(w, 'icon_bg', 'Fondo (círculo, números)', onChange)),
            rangeDef(w, 'icon_size', 'Tamaño del icono', 12, 40, 1, ' px', 16, onChange)),
          sub('Puntos', row(select(w, 'gap', 'Separación', { s: 'Juntos', m: 'Normal', l: 'Separados' }, onChange), select(w, 'cols', 'Columnas', { 1: 'Una', 2: 'Dos', 3: 'Tres' }, onChange)),
            check(w, 'sep', 'Línea entre los puntos', onChange), check(w, 'bold', 'Texto en negrita', onChange)));
        break;
      }
      case 'quote':
        contenido.append(textarea(w, 'text', 'Cita', onChange), input(w, 'author', 'Autor/a', onChange));
        break;
      case 'video':
        contenido.append(input(w, 'url', 'Dirección del vídeo de YouTube o Vimeo', onChange, 'placeholder="https://www.youtube.com/watch?v=…"'));
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">Se reproduce sin cookies de seguimiento (youtube-nocookie). En el editor se muestra un marcador; en la web, el vídeo.</p>');
        break;
      case 'divider':
        estilo.append(row(select(w, 'style', 'Tipo de línea', { solid: 'Continua', dashed: 'Discontinua', dotted: 'De puntos' }, onChange), select(w, 'width', 'Largo', { '25': 'Corta', '50': 'Media', '100': 'Todo el ancho' }, onChange)), colorField(w, 'color', 'Color', onChange));
        break;
      case 'spacer':
        contenido.append(rangeField(w, 'size', 'Alto del espacio', 8, 200, 4, ' px', onChange));
        break;
      case 'slider':
        w.items = w.items || [];
        contenido.append(input(w, 'eyebrow', 'Texto pequeño encima del título (opcional)', onChange),
          itemsEditor(w, [['image', 'Foto', 'image'], ['pos', 'Encuadre de la foto', 'sel', { center: 'Centro', top: 'Arriba', bottom: 'Abajo', left: 'Izquierda', right: 'Derecha' }], ['title', 'Título'], ['text', 'Texto', 'text'], ['button', 'Texto del botón'], ['href', 'Enlace del botón', 'link'],
            ['dur', 'Segundos en pantalla (vacío: los del carrusel)', 'num', 's']], 'Añadir diapositiva', () => ({ image: '', title: '', text: '', button: '', href: '' }), 12, onChange),
          check(w, 'socio', 'Añadir el botón «Hazte socio/a» (a los socios les sale el de WhatsApp de socios)', onChange));
        {
          ['auto', 'hover_pause', 'dots', 'swipe'].forEach((k) => { if (w[k] === undefined) w[k] = true; });
          const tiempo = (k, label, min, max, step, def) => {
            const proxy = { v: w[k] != null ? w[k] / 1000 : def };
            return rangeDef(proxy, 'v', label, min, max, step, ' s', def, (kind) => { if (proxy.v == null) delete w[k]; else w[k] = Math.round(proxy.v * 1000); onChange(kind); });
          };
          const play = document.createElement('div'); play.className = 'bb-group'; play.dataset.tab = 'content';
          play.append(sub('⏱ Tiempos', tiempo('interval', 'Tiempo de cada foto en pantalla', 1.5, 30, 0.5, 6.5), tiempo('speed', 'Duración del cambio de foto', 0, 4, 0.1, 0.9),
              check(w, 'auto', 'Pasar solo (reproducción automática)', onChange), check(w, 'hover_pause', 'Pausar al pasar el ratón por encima', onChange)),
            sub('🎞 Transición entre fotos', select(w, 'trans', 'Cómo cambia de foto', { fade: 'Fundido', slide: 'Deslizar de lado', 'slide-up': 'Deslizar hacia arriba', zoom: 'Acercar', 'zoom-out': 'Alejar', blur: 'Desenfoque', none: 'Corte directo' }, onChange),
              select(w, 'img_fx', 'Movimiento de la foto mientras se ve', { zoomout: 'Alejarse despacio (por defecto)', zoomin: 'Acercarse despacio (Ken Burns)', panl: 'Desplazarse a la izquierda', panr: 'Desplazarse a la derecha', none: 'Quieta' }, onChange)),
            sub('🔘 Navegación', check(w, 'dots', 'Puntos para elegir foto', onChange), check(w, 'arrows', 'Flechas ‹ ›', onChange), check(w, 'progress', 'Barra de tiempo (cuánto falta para la siguiente)', onChange), check(w, 'swipe', 'Deslizar con el dedo en el móvil', onChange)));
          body.__slPlay = play;
          estilo.append(select(w, 'height', 'Altura', { s: 'Baja', m: 'Media', l: 'Alta', xl: 'Muy alta', full: 'Pantalla completa' }, onChange),
            sub('Capa de color sobre las fotos', select(w, 'ov', 'Tipo', { grad: 'Degradado lateral', solid: 'Color liso', bottom: 'Degradado desde abajo', none: 'Sin capa' }, onChange),
              row(colorField(w, 'ov_color', 'Color', onChange), rangeDef(w, 'ov_op', 'Opacidad', 0, 100, 5, ' %', 100, onChange))),
            sub('Posición del texto', alignSeg(w, 't_align', 'Alineación', onChange), seg(w, 't_valign', 'Altura del texto', { top: 'Arriba', center: 'Centro', bottom: 'Abajo' }, onChange)));
          const efx = document.createElement('div'); efx.className = 'bb-group'; efx.dataset.tab = 'adv';
          efx.append(sub('✨ Cómo entran los textos en cada foto', select(w, 'fx_title', 'Título (y texto pequeño de encima)', meta.effects, onChange), select(w, 'fx_text', 'Texto', meta.effects, onChange), select(w, 'fx_btn', 'Botones', meta.effects, onChange),
            row(rangeDef(w, 'fx_speed', 'Velocidad', 150, 4000, 50, ' ms', 800, onChange), rangeDef(w, 'fx_step', 'Escalonado entre partes', 0, 2000, 50, ' ms', 200, onChange)),
            select(w, 'fx_ease', 'Curva del movimiento', CB().EASES, onChange)));
          body.__slFx = efx;
        }
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">Consejo: pon el carrusel en una sección de «Todo el ancho» y «Sin espacio» arriba y abajo.</p>');
        break;
      case 'card':
        contenido.append(imageField(w, 'image', 'Foto', onChange), input(w, 'title', 'Título', onChange), textarea(w, 'text', 'Texto', onChange), linkInput(w, 'href', 'Enlace al pulsar', onChange));
        break;
      case 'aside':
        contenido.append(select(w, 'part', 'Qué tarjeta', { nav: 'Menú de la sección (páginas del mismo apartado)', socio: '«Hazte socio/a» (a los socios les da las gracias)', contact: 'Contacto (dirección, teléfono y correo de Ajustes)' }, onChange));
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">Tarjetas como las de la columna derecha de las páginas. Se rellenan solas con los datos de Ajustes.</p>');
        break;
      case 'donar':
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">El formulario para donar con tarjeta. Colócalo donde quieras dentro de la página Donaciones (en otras páginas no se muestra). Los destinos y las donaciones recibidas se gestionan en Contabilidad → Donaciones.</p>');
        break;
      case 'participa':
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">Tarjetas de Votaciones, Firmas y Sugerencias con lo que hay abierto ahora mismo. Se rellenan solas con los espacios del portal vecinal.</p>');
        break;
      case 'events': case 'items': case 'pages':
        contenido.append(input(w, 'eyebrow', 'Antetítulo (opcional)', onChange), input(w, 'title', 'Título', onChange), input(w, 'intro', 'Entradilla (opcional)', onChange),
          row(input(w, 'button', 'Botón de la derecha (opcional)', onChange), linkInput(w, 'href', 'Enlace del botón', onChange)),
          rangeField(w, 'count', 'Cuántos mostrar', 1, 12, 1, '', onChange));
        if (w.type === 'pages') contenido.append(select(w, 'parent', 'Subpáginas de', { '': 'Esta misma página', ...(meta.pages || {}) }, onChange));
        if (w.type === 'items') contenido.append(check(w, 'stats', 'Mostrar las cifras (vecinos, socios, firmas) cuando haya más de 25 vecinos', onChange));
        contenido.insertAdjacentHTML('beforeend', '<p class="vx-help">' + ({ events: 'Los eventos salen solos de la Agenda: si no hay próximos, se muestran los últimos.', items: 'Salen solas las votaciones, firmas y sugerencias abiertas en el portal vecinal.', pages: 'Salen solas las páginas que están dentro de la que elijas, con su foto y su resumen.' })[w.type] + '</p>');
        break;
      default: break;
    }
    if (!['spacer', 'divider'].includes(w.type) || w.type === 'divider') estilo.prepend(alignSeg(w, 'align', 'Alineación', onChange));
    if (w.type === 'button') estilo.append(sub('Colores propios del botón', row(colorField(w, 'btn_bg', 'Fondo', onChange), colorField(w, 'btn_fg', 'Texto', onChange)), numInput(w, 'btn_rad', 'Redondeo de las esquinas', 'px', onChange, 0, 60)));
    if (!['spacer', 'divider', 'slider', 'video'].includes(w.type)) estilo.append(sub('Texto', row(colorField(w, 's_color', 'Color', onChange), numInput(w, 's_fs', 'Tamaño de letra', 'px', onChange, 10, 120)),
      select(w, 's_weight', 'Grosor de letra', { '': 'Automático', 300: 'Fina', 400: 'Normal', 600: 'Seminegrita', 700: 'Negrita', 800: 'Extra negrita', 900: 'Negra' }, onChange)));
    if (!['spacer', 'divider', 'slider', 'video'].includes(w.type)) estilo.append(sub('Tipografía', fontSelect(w, 's_font', 'Tipo de letra', onChange),
      row(rangeDef(w, 's_lh', 'Interlineado', 80, 300, 5, ' %', 150, onChange), rangeDef(w, 's_ls', 'Espacio entre letras', -10, 60, 1, '', 0, onChange)),
      row(select(w, 's_tt', 'Mayúsculas', TT, onChange), select(w, 's_ts', 'Sombra del texto', TSH, onChange)), check(w, 's_it', 'Cursiva', onChange)));
    if (!['spacer', 'divider'].includes(w.type)) estilo.append(sub('Caja', row(colorField(w, 's_bg', 'Fondo', onChange), numInput(w, 's_pad', 'Relleno interior', 'px', onChange, 0, 120)),
      row(numInput(w, 's_rad', 'Redondeo', 'px', onChange, 0, 80), select(w, 's_shadow', 'Sombra', { '': 'Sin sombra', s: 'Suave', m: 'Media', l: 'Fuerte' }, onChange)),
      row(numInput(w, 's_bw', 'Borde', 'px', onChange, 0, 12), colorField(w, 's_bc', 'Color del borde', onChange)),
      row(select(w, 's_bs', 'Tipo de borde', { '': 'Continuo', dashed: 'Discontinuo', dotted: 'Puntos', double: 'Doble' }, onChange)),
      row(colorField(w, 's_bg2', 'Segundo color (degradado)', onChange), rangeDef(w, 's_ga', 'Dirección', 0, 360, 5, '°', 135, onChange))));
    if (!['spacer'].includes(w.type)) estilo.append(sub('Opacidad y filtros', rangeDef(w, 's_op', 'Opacidad', 5, 100, 5, ' %', 100, onChange),
      row(rangeDef(w, 's_bri', 'Brillo', 20, 200, 5, ' %', 100, onChange), rangeDef(w, 's_sat', 'Saturación', 0, 300, 10, ' %', 100, onChange)),
      row(rangeDef(w, 's_gray', 'Blanco y negro', 0, 100, 5, ' %', 0, onChange), rangeDef(w, 's_sepia', 'Sepia', 0, 100, 5, ' %', 0, onChange)),
      row(rangeDef(w, 's_blur', 'Desenfoque', 0, 20, 1, ' px', 0, onChange), rangeDef(w, 's_rot', 'Girar', -180, 180, 1, '°', 0, onChange))));
    fx.append(sub('Espaciado', row(numInput(w, 's_mt', 'Margen arriba', 'px', onChange, -200, 300), numInput(w, 's_mb', 'Margen abajo', 'px', onChange, -200, 300)), numInput(w, 's_maxw', 'Ancho máximo', 'px', onChange, 0, 1600)));
    fx.append(sub('Animación al aparecer', select(w, 'effect', 'Efecto', meta.effects, onChange),
      row(rangeDef(w, 's_dur', 'Duración', 150, 4000, 50, ' ms', 800, onChange), rangeField(w, 'delay', 'Retraso', 0, 1500, 50, ' ms', onChange)),
      select(w, 's_ease', 'Curva del movimiento', CB().EASES, onChange)),
      sub('Al pasar el ratón', row(select(w, 'hover', 'Efecto', meta.hovers, onChange), rangeDef(w, 's_hdur', 'Velocidad', 100, 2000, 50, ' ms', 350, onChange))),
      sub('Animación continua', select(w, 's_loop', 'En bucle', CB().LOOPS, onChange)),
      select(w, 'hide', 'Mostrar en', { none: 'Todos los dispositivos', mobile: 'Solo ordenador y tableta', desktop: 'Solo móvil' }, onChange),
      input(w, 'anchor', 'Ancla (id) para enlazar a este elemento', onChange));
    contenido.dataset.tab = 'content'; estilo.dataset.tab = 'style'; fx.dataset.tab = 'adv';
    body.append(contenido);
    if (body.__slPlay) { body.append(body.__slPlay); delete body.__slPlay; }
    if (body.__slFx) { body.append(body.__slFx); delete body.__slFx; }
    if (estilo.childElementCount > 1) body.append(estilo);
    body.append(fx);
  }

  const wsummaryOf = (w) => (w.type === 'aside' ? ({ nav: 'Menú de la sección', socio: 'Hazte socio/a', contact: 'Contacto' })[w.part] || '' : w.type === 'slider' ? (w.items || []).length + ' diapositivas' : '') || String(w.text || w.title || w.number || w.url || w.caption || (w.html ? w.html.replace(/<[^>]*>/g, ' ') : '') || (w.items ? w.items.length + ' puntos' : '')).replace(/\s+/g, ' ').trim().slice(0, 50);
  const summaryOf = (b) => {
    if (b.type === 'row') return (b.title ? b.title + ' · ' : '') + (b.cols || []).length + ' columna' + ((b.cols || []).length === 1 ? '' : 's') + ' · ' + (b.cols || []).reduce((a, c) => a + c.widgets.length, 0) + ' elementos';
    const t = b.title || b.text || (b.html ? b.html.replace(/<[^>]*>/g, ' ') : '') || (b.items ? b.items.length + ' elementos' : '') || (b.cols ? b.cols.length + ' columnas' : '');
    return String(t).replace(/\s+/g, ' ').trim().slice(0, 70);
  };

  return { ui: { field, input, textarea, select, check, seg, alignSeg, sub, row, colorField, rangeField, rangeDef, numInput, imageField, fontSelect, TT, TSH }, setLinks: (l) => { LINKS = { pages: [], actions: [], contact: [], ...(l || {}) }; }, esc, DEFAULTS, ICONS, WICONS, WDEFAULTS, newWidget, newRow, setLayout, layoutSvg, widgetFields, wsummaryOf, newBlock, upload, pickFiles, pickMedia, cleanHtml, richField, fieldsFor, summaryOf, setCsrf: (t) => { CSRF = t; } };
})();
