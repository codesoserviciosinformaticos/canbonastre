// Lienzo del editor visual: corre dentro del iframe, sobre la página real.
// Marca secciones, columnas y elementos; deja seleccionarlos, arrastrarlos y escribir sobre los textos.
// Habla con visual.js por postMessage.
(() => {
  if (window.parent === window) return; // solo dentro del editor
  const canvas = document.querySelector('[data-canvas]');
  if (!canvas) return;
  document.documentElement.classList.add('cb-editing');
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/static/lienzo.css?v=' + Date.now().toString(36).slice(0, 6);
  document.head.appendChild(link);

  const send = (m) => window.parent.postMessage(m, location.origin);
  let sel = { i: -1 };
  let editingEl = null;

  const LABELS = { home: 'Parte de la portada', row: 'Sección con columnas', hero: 'Portada', text: 'Texto', image_text: 'Imagen y texto', columns: 'Columnas de texto', cards: 'Tarjetas', gallery: 'Galería', stats: 'Cifras', quote: 'Cita', cta: 'Llamada a la acción', button: 'Botón', spacer: 'Separador' };
  const WLABELS = { heading: 'Título', text: 'Texto', image: 'Imagen', button: 'Botón', iconbox: 'Icono con texto', number: 'Cifra', list: 'Lista', quote: 'Cita', video: 'Vídeo', divider: 'Línea', spacer: 'Espacio', slider: 'Carrusel', card: 'Tarjeta', participa: 'Accesos a Participa', events: 'Próximos eventos', items: 'Votaciones y firmas', pages: 'Subpáginas', aside: 'Barra lateral', donar: 'Formulario de donación' };
  const labelOf = (t) => LABELS[t] || t;
  const pathOf = (el) => {
    const blk = el.closest('[data-bi]');
    if (!blk) return null;
    const p = { i: +blk.dataset.bi };
    const col = el.closest('[data-ci]');
    if (col && blk.contains(col)) p.c = +col.dataset.ci;
    const w = el.closest('[data-wi]');
    if (w && col && col.contains(w)) p.w = +w.dataset.wi;
    return p;
  };

  // No se navega desde el lienzo; un clic selecciona lo que hay debajo (elemento > columna > sección)
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (a) e.preventDefault();
    if (e.target.closest('.cb-pop')) return;
    closePop();
    if (e.target.closest('.cb-tools, .cb-wtools, .cb-addsec, .cb-addw') || (editingEl && editingEl.contains(e.target))) return;
    const p = pathOf(e.target);
    if (p && canvas.contains(e.target)) send({ type: 'select', ...p });
  }, true);
  document.addEventListener('submit', (e) => e.preventDefault(), true);

  const paint = () => {
    canvas.querySelectorAll('[data-bi]').forEach((b) => b.classList.toggle('cb-selected', +b.dataset.bi === sel.i && sel.w == null));
    canvas.querySelectorAll('[data-wi]').forEach((w) => { const p = pathOf(w); w.classList.toggle('cb-wsel', !!p && p.i === sel.i && p.c === sel.c && p.w === sel.w); });
    canvas.querySelectorAll('[data-ci]').forEach((c) => { const p = pathOf(c); c.classList.toggle('cb-col-sel', !!p && p.i === sel.i && p.c === sel.c && sel.w == null); });
  };

  const decorate = () => {
    canvas.querySelectorAll('[data-bi]').forEach((blk) => {
      const i = +blk.dataset.bi;
      const bar = document.createElement('div');
      bar.className = 'cb-tools';
      bar.innerHTML = `<span class="cb-handle" draggable="true" title="Arrastra para mover">⠿</span><span class="cb-label">${blk.dataset.type ? labelOf(blk.dataset.type) : ''}</span>
        <button type="button" data-a="up" title="Subir">↑</button><button type="button" data-a="down" title="Bajar">↓</button><button type="button" data-a="edit" title="Editar">✎</button>${blk.dataset.type === 'home' ? '' : '<button type="button" data-a="dup" title="Duplicar">⧉</button>'}<button type="button" data-a="del" title="Eliminar">🗑</button>`;
      bar.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); send({ type: 'action', i, action: b.dataset.a }); }));
      const h = bar.querySelector('.cb-handle');
      h.addEventListener('dragstart', (e) => {
        localDrag = 'cbmove:' + i; dragEl = blk;
        e.dataTransfer.setData('text/plain', localDrag); e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setDragImage(bar, 12, 10); } catch { /* */ }
        setTimeout(() => { blk.classList.add('cb-dragging'); document.documentElement.classList.add('cb-dragmode'); }, 0);
      });
      h.addEventListener('dragend', endDrag);
      blk.appendChild(bar);
    });
    // Barra pequeña de cada elemento dentro de las columnas
    canvas.querySelectorAll('[data-wi]').forEach((wel) => {
      const p = pathOf(wel);
      const bar = document.createElement('div');
      bar.className = 'cb-wtools';
      bar.innerHTML = `<span class="cb-whandle" draggable="true" title="Arrastra para moverlo">⠿</span><span class="cb-wlabel" draggable="true" title="Arrastra para moverlo">${WLABELS[wel.dataset.wtype] || ''}</span><button type="button" data-a="dup" title="Duplicar">⧉</button><button type="button" data-a="del" title="Eliminar">🗑</button>`;
      bar.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); send({ type: 'waction', ...p, action: b.dataset.a }); }));
      bar.querySelectorAll('[draggable]').forEach((h) => {
        h.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          const d = `cbwmove:${p.i}:${p.c}:${p.w}`;
          localDrag = d; dragEl = wel;
          e.dataTransfer.setData('text/plain', d); e.dataTransfer.setData('text/x-cbw', d);
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setDragImage(bar, 12, 10); } catch { /* navegador sin setDragImage */ }
          setTimeout(() => { wel.classList.add('cb-dragging'); document.documentElement.classList.add('cb-dragmode'); }, 0);
        });
        h.addEventListener('dragend', endDrag);
      });
      wel.appendChild(bar);
    });
    canvas.querySelectorAll('[data-bi]').forEach((blk) => {
      const i = +blk.dataset.bi;
      const add = document.createElement('button');
      add.type = 'button'; add.className = 'cb-addsec'; add.title = 'Añadir una sección aquí debajo'; add.textContent = '+';
      add.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openLayouts(add, i + 1); });
      blk.appendChild(add);
    });
    canvas.querySelectorAll('[data-ci]').forEach((col) => {
      const empty = col.querySelector(':scope > .r-col-empty');
      const p = pathOf(col);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'cb-addw' + (empty ? ' cb-addw-big' : ''); b.title = 'Añadir un elemento en esta columna'; b.textContent = '+';
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openWidgets(b, p.i, p.c, col.querySelectorAll(':scope > [data-wi]').length); });
      if (empty) { empty.textContent = ''; empty.appendChild(b); empty.insertAdjacentHTML('beforeend', '<span>Arrastra aquí un elemento o pulsa +</span>'); } else col.appendChild(b);
    });
    canvas.querySelectorAll('[data-edit]').forEach((el) => { el.title = 'Doble clic para escribir'; });
    // Efectos de entrada: se reproducen al pintar para verlos
    canvas.querySelectorAll('[data-anim-ed]').forEach((el) => {
      el.setAttribute('data-anim', el.getAttribute('data-anim-ed'));
      el.classList.remove('is-in');
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    });
    paint();
  };

  // ---------- Menús emergentes del lienzo ----------
  let pop = null;
  const closePop = () => { if (pop) { pop.remove(); pop = null; } };
  const meta = () => { try { return window.parent.__cbMeta || null; } catch { return null; } };
  const place = (el, x, y) => {
    document.body.appendChild(el);
    const r = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
    pop = el;
  };
  const openLayouts = (anchor, at) => {
    closePop();
    const m = meta(); const L = window.CBB;
    const el = document.createElement('div'); el.className = 'cb-pop cb-pop-lay';
    el.innerHTML = '<p class="cb-pop-t">Elige la estructura de la nueva sección</p><div class="cb-pop-grid">' +
      Object.keys((m && m.layouts) || { 1: 1 }).map((k) => `<button type="button" data-k="${k}" title="${(m && m.layouts[k]) || k}">${L ? L.layoutSvg(k) : k}</button>`).join('') + '</div>';
    el.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); closePop(); send({ type: 'insert', kind: 'row:' + b.dataset.k, at }); }));
    const r = anchor.getBoundingClientRect(); place(el, r.left + r.width / 2 - 170, r.bottom + 8);
  };
  const openWidgets = (anchor, i, c, at) => {
    closePop();
    const m = meta(); const L = window.CBB;
    const W = (m && m.widgets) || WLABELS;
    const el = document.createElement('div'); el.className = 'cb-pop cb-pop-w';
    el.innerHTML = '<input class="cb-pop-q" placeholder="Buscar elemento…"><div class="cb-pop-grid">' +
      Object.keys(W).map((k) => `<button type="button" data-k="${k}"><span>${(L && L.WICONS[k]) || '▭'}</span><small>${WLABELS[k] || W[k]}</small></button>`).join('') + '</div>';
    el.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); closePop(); send({ type: 'winsert', kind: b.dataset.k, i, c, at }); }));
    const q = el.querySelector('.cb-pop-q');
    q.addEventListener('input', () => { const v = q.value.toLowerCase(); el.querySelectorAll('[data-k]').forEach((b) => { b.hidden = !!v && !b.textContent.toLowerCase().includes(v); }); });
    q.addEventListener('click', (e) => e.stopPropagation());
    const r = anchor.getBoundingClientRect(); place(el, r.left - 120, r.bottom + 6);
    q.focus();
  };
  // Menú del botón derecho: lo que se puede hacer con un elemento o una sección
  document.addEventListener('contextmenu', (e) => {
    const p = pathOf(e.target);
    if (!p || !canvas.contains(e.target) || editingEl) return;
    e.preventDefault();
    closePop();
    send({ type: 'select', ...p });
    const isW = p.w != null;
    const items = [['edit', '✎', 'Editar'], ['dup', '⧉', 'Duplicar'], ['copy', '⎘', 'Copiar'], ['paste', '📋', 'Pegar debajo'], ['-'],
      ['copystyle', '🖌', 'Copiar estilo'], ['pastestyle', '🎨', 'Pegar estilo'], ['-'], ['up', '↑', 'Subir'], ['down', '↓', 'Bajar'], ['-'], ['del', '🗑', 'Eliminar']];
    const el = document.createElement('div'); el.className = 'cb-pop cb-ctx';
    el.innerHTML = `<p class="cb-pop-t">${isW ? (WLABELS[(e.target.closest('[data-wi]') || {}).dataset.wtype] || 'Elemento') : 'Sección'}</p>` +
      items.map((it) => (it[0] === '-' ? '<hr>' : `<button type="button" data-a="${it[0]}"${it[0] === 'del' ? ' class="is-del"' : ''}><span>${it[1]}</span>${it[2]}</button>`)).join('');
    el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); closePop(); send({ type: 'ctx', action: b.dataset.a, ...p }); }));
    place(el, e.clientX, e.clientY);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
  window.addEventListener('scroll', closePop, true);

  // ---------- Escribir directamente sobre los textos ----------
  let inlineTimer = null;
  const inlineSend = (el, final) => {
    const p = pathOf(el);
    if (!p) return;
    const plain = el.hasAttribute('data-plain');
    const msg = { type: 'inline', ...p, col: el.dataset.col !== undefined ? +el.dataset.col : undefined, key: el.dataset.edit, plain };
    if (plain) msg.text = el.innerText.replace(/\s+/g, ' ').trim(); else msg.html = el.innerHTML.replace(/<span[^>]*data-tok="(\w+)"[^>]*>[\s\S]*?<\/span>/g, '{$1}');
    send(msg);
    if (final) send({ type: 'inline-end' });
  };
  document.addEventListener('dblclick', (e) => {
    const el = e.target.closest('[data-edit]');
    if (!el || editingEl === el) return;
    editingEl = el;
    el.contentEditable = el.hasAttribute('data-plain') ? 'plaintext-only' : 'true';
    if (el.contentEditable !== 'plaintext-only' && el.hasAttribute('data-plain')) el.contentEditable = 'true';
    el.classList.add('cb-inline');
    el.focus();
    document.execCommand('defaultParagraphSeparator', false, 'p');
  });
  document.addEventListener('input', (e) => {
    if (!editingEl || !editingEl.contains(e.target)) return;
    clearTimeout(inlineTimer);
    inlineTimer = setTimeout(() => inlineSend(editingEl, false), 250);
  });
  document.addEventListener('focusout', (e) => {
    if (!editingEl || e.target !== editingEl) return;
    const el = editingEl;
    editingEl = null;
    el.contentEditable = 'false';
    el.classList.remove('cb-inline');
    clearTimeout(inlineTimer);
    inlineSend(el, true);
  });
  document.addEventListener('paste', (e) => {
    if (!editingEl) return;
    if (editingEl.hasAttribute('data-plain')) { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData && e.clipboardData.getData('text/plain')) || ''); return; }
    if (!window.CBB) return;
    const h = e.clipboardData && e.clipboardData.getData('text/html');
    if (h) { e.preventDefault(); document.execCommand('insertHTML', false, window.CBB.cleanHtml(h)); }
  });
  document.addEventListener('keydown', (e) => {
    if (!editingEl) return;
    if (e.key === 'Escape') editingEl.blur();
    if (e.key === 'Enter' && editingEl.hasAttribute('data-plain')) { e.preventDefault(); editingEl.blur(); }
  });

  // ---------- Arrastrar ----------
  // Secciones: entre secciones. Elementos (nuevos o movidos): dentro de la columna más cercana de la sección que
  // hay bajo el puntero; solo se crea una sección nueva si se suelta en el hueco entre secciones (franja azul).
  const marker = document.createElement('div'); marker.className = 'cb-drop';
  const wmarker = document.createElement('div'); wmarker.className = 'cb-wdrop';
  let dragEl = null;      // lo que se está moviendo (para no contarlo al calcular la posición)
  let target = null;      // destino actual { kind: 'w'|'row', col, at, ref, before, key }
  const clearMarks = () => {
    marker.remove(); wmarker.remove(); target = null;
    canvas.querySelectorAll('.cb-col-over').forEach((c) => c.classList.remove('cb-col-over'));
  };
  const endDrag = () => {
    if (dragEl) dragEl.classList.remove('cb-dragging');
    dragEl = null; localDrag = ''; stopScroll(); clearMarks();
    document.documentElement.classList.remove('cb-dragmode');
  };
  const rowsList = () => [...canvas.querySelectorAll(':scope [data-bi]')].filter((b) => !b.parentElement.closest('[data-bi]'));
  // Posición entre secciones (por la mitad de cada sección, sin contar la que se mueve)
  const rowIndexAt = (y) => {
    const list = rowsList();
    for (const b of list) {
      if (b === dragEl) continue;
      const r = b.getBoundingClientRect();
      if (y < r.top + r.height / 2) return { at: +b.dataset.bi, ref: b, before: true };
    }
    const last = list.filter((b) => b !== dragEl).pop();
    return { at: list.length, ref: last || null, before: false };
  };
  // Posición dentro de una columna (por la mitad de cada elemento, sin contar el que se mueve)
  const wIndexAt = (col, y) => {
    const ws = [...col.children].filter((x) => x.hasAttribute('data-wi'));
    const others = ws.filter((w) => w !== dragEl);
    for (const w of others) { const r = w.getBoundingClientRect(); if (y < r.top + r.height / 2) return { at: +w.dataset.wi, ref: w, before: true }; }
    const last = others[others.length - 1];
    return { at: last ? +last.dataset.wi + 1 : (ws.length && dragEl && ws[0] === dragEl ? 1 : 0), ref: last || null, before: false };
  };
  const EDGE = 16; // px junto al borde de arriba/abajo de una sección: ahí se suelta «entre secciones»
  const resolve = (x, y, widget) => {
    if (widget) {
      // Sección bajo el puntero
      const row = rowsList().find((b) => { const r = b.getBoundingClientRect(); return y >= r.top && y <= r.bottom; });
      const cols = row ? [...row.querySelectorAll('[data-ci]')].filter((c) => c.closest('[data-bi]') === row) : [];
      if (row && cols.length) {
        const rr = row.getBoundingClientRect();
        const nearEdge = (y - rr.top < EDGE && +row.dataset.bi > 0) || rr.bottom - y < EDGE;
        if (!nearEdge) {
          // Columna que contiene el punto o, si no, la más cercana en horizontal
          let col = cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right; });
          if (!col) col = cols.reduce((best, c) => { const r = c.getBoundingClientRect(); const d = Math.min(Math.abs(x - r.left), Math.abs(x - r.right)); return !best || d < best.d ? { c, d } : best; }, null).c;
          const w = wIndexAt(col, y);
          return { kind: 'w', col, ...w, key: 'w' + col.closest('[data-bi]').dataset.bi + ':' + col.dataset.ci + ':' + w.at };
        }
      }
    }
    const r = rowIndexAt(y);
    return { kind: 'row', ...r, key: 'r' + r.at };
  };
  const show = (t) => {
    if (target && target.key === t.key) return; // mismo sitio: no se toca nada (sin parpadeo)
    canvas.querySelectorAll('.cb-col-over').forEach((c) => c.classList.remove('cb-col-over'));
    marker.remove(); wmarker.remove();
    target = t;
    if (t.kind === 'w') {
      t.col.classList.add('cb-col-over');
      const empty = t.col.querySelector(':scope > .r-col-empty');
      if (empty) empty.before(wmarker);
      else if (!t.ref) { const add = t.col.querySelector(':scope > .cb-addw'); if (add) add.before(wmarker); else t.col.appendChild(wmarker); }
      else if (t.before) t.ref.before(wmarker); else t.ref.after(wmarker);
    } else if (!t.ref) canvas.appendChild(marker);
    else if (t.before) t.ref.before(marker); else t.ref.after(marker);
  };
  // Desplazamiento automático cerca del borde de arriba o de abajo
  let scrollV = 0; let scrollTimer = 0;
  const autoScroll = (y) => {
    const h = window.innerHeight; const zone = Math.min(90, h / 5);
    scrollV = y < zone ? -Math.ceil((zone - y) / 4) : y > h - zone ? Math.ceil((y - (h - zone)) / 4) : 0;
    if (scrollV && !scrollTimer) scrollTimer = setInterval(() => { if (scrollV) window.scrollBy(0, scrollV); else stopScroll(); }, 16);
  };
  const stopScroll = () => { scrollV = 0; if (scrollTimer) clearInterval(scrollTimer); scrollTimer = 0; };

  // Qué se arrastra: lo que dejó el panel (window.parent.__cbDrag) o este lienzo (localDrag); si no, lo que diga el navegador
  let localDrag = '';
  const current = () => { let v = localDrag; try { v = v || window.parent.__cbDrag || ''; } catch { /* sin acceso */ } return v; };
  const types = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])];
  const dragging = (e) => !!current() || types(e).includes('text/plain');
  const isWidgetDrag = (e) => /^cbw(move)?:/.test(current()) || types(e).includes('text/x-cbw');
  let lastXY = '';
  document.addEventListener('dragover', (e) => {
    if (!dragging(e) || editingEl) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = /^cb(w)?move:/.test(current()) ? 'move' : 'copy';
    autoScroll(e.clientY);
    const xy = e.clientX + ',' + e.clientY + ',' + window.scrollY;
    if (xy === lastXY) return; // el navegador repite dragover sin moverse
    lastXY = xy;
    show(resolve(e.clientX, e.clientY, isWidgetDrag(e)));
  });
  // Al salir del lienzo (al panel o fuera de la ventana) se quitan las marcas
  document.addEventListener('dragleave', (e) => {
    const out = e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight;
    if (out) { stopScroll(); clearMarks(); lastXY = ''; }
  });
  document.addEventListener('drop', (e) => {
    if (!dragging(e) || editingEl) return;
    e.preventDefault();
    const data = current() || e.dataTransfer.getData('text/plain');
    const isW = isWidgetDrag(e) || /^cbw(move)?:/.test(data); // antes de vaciar lo que se arrastra
    const t = target || resolve(e.clientX, e.clientY, isW);
    try { window.parent.__cbDrag = ''; } catch { /* */ }
    endDrag(); lastXY = '';
    if (isW && t.kind === 'w') {
      const p = pathOf(t.col);
      if (data.startsWith('cbw:')) send({ type: 'winsert', kind: data.slice(4), i: p.i, c: p.c, at: t.at });
      else if (data.startsWith('cbwmove:')) {
        const [, fi, fc, fw] = data.split(':').map(Number);
        if (!(fi === p.i && fc === p.c && (t.at === fw || t.at === fw + 1))) send({ type: 'wmove', from: { i: fi, c: fc, w: fw }, to: { i: p.i, c: p.c, at: t.at } });
      }
      return;
    }
    const at = t.at;
    if (data.startsWith('cbmove:')) { const from = +data.slice(7); if (at !== from && at !== from + 1) send({ type: 'move', from, to: at }); }
    else if (data.startsWith('cbwmove:')) { const [, fi, fc, fw] = data.split(':').map(Number); send({ type: 'wmove-row', from: { i: fi, c: fc, w: fw }, at }); }
    else if (data.startsWith('cbw:')) send({ type: 'insert', kind: 'w:' + data.slice(4), at });
    else if (data.startsWith('cbrow:')) send({ type: 'insert', kind: 'row:' + data.slice(6), at });
    else if (data.startsWith('cb:')) send({ type: 'insert', kind: data.slice(3), at });
  });
  // Arrastres que empiezan en el panel (elementos nuevos): al terminar fuera del lienzo también se limpia
  window.addEventListener('dragend', endDrag);

  // ---------- Mensajes del editor ----------
  const scrollToPath = (p) => {
    const b = canvas.querySelector(`[data-bi="${p.i}"]`);
    if (!b) return;
    let target = b;
    if (p.w != null) { const c = b.querySelector(`[data-ci="${p.c}"]`); const w = c && c.querySelector(`:scope > [data-wi="${p.w}"]`); if (w) target = w; }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    const m = e.data || {};
    if (m.type === 'html') {
      if (editingEl) return; // no se repinta mientras se escribe sobre la página
      const y = window.scrollY;
      sel = m.sel || { i: -1 };
      canvas.innerHTML = m.html;
      decorate();
      if (window.cbInitCarousels) window.cbInitCarousels(canvas);
      window.scrollTo(0, y);
      if (m.flash !== undefined && m.flash !== null) {
        const b = canvas.querySelector(`[data-bi="${m.flash}"]`);
        if (b) { b.classList.add('cb-flash'); setTimeout(() => b.classList.remove('cb-flash'), 1200); if (sel.w == null) b.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      }
    } else if (m.type === 'select') {
      sel = m.sel || { i: -1 };
      paint();
      if (m.scroll) scrollToPath(sel);
    } else if (m.type === 'head') {
      const h = m.head || {};
      const hero = document.querySelector('[data-vx-head]');
      if (hero) {
        const h1 = hero.querySelector('h1'); if (h1) h1.textContent = h.title || '';
        const crumb = hero.querySelector('[aria-current]'); if (crumb) crumb.textContent = h.title || '';
        const lead = hero.querySelector('.w-page-lead'); if (lead) { lead.textContent = h.lead || ''; lead.hidden = !h.lead; }
        const img = hero.querySelector('.w-page-hero-bg'); if (img) { img.src = h.hero_image || ''; img.hidden = !h.hero_image; }
        hero.classList.toggle('has-img', !!h.hero_image);
        if (window.CBS) {
          const A = window.CBS.headAttrs(window.CBS.cleanHead(h.style || {}));
          [...hero.classList].filter((c) => /^ph-/.test(c)).forEach((c) => hero.classList.remove(c));
          A.cls.split(' ').filter(Boolean).forEach((c) => hero.classList.add(c));
          hero.setAttribute('style', A.style);
          const dv = hero.querySelector('[data-ph-div]'); if (dv) dv.innerHTML = A.div;
        }
      }
      const kids = document.querySelector('[data-vx-auto="children"]'); if (kids) kids.toggleAttribute('data-vx-off', h.show_children === false);
      const aside = document.querySelector('[data-vx-auto="aside"]'); if (aside) aside.toggleAttribute('data-vx-off', h.show_aside === false);
    } else if (m.type === 'scrollTo') scrollToPath({ i: m.i });
  });

  // Cabecera: clic para editarla en el panel. Partes automáticas: no navegan.
  const hero = document.querySelector('[data-vx-head]');
  if (hero) hero.addEventListener('click', (e) => { e.preventDefault(); send({ type: 'head-select' }); });
  document.querySelectorAll('[data-vx-auto]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); send({ type: 'head-select' }); }));

  decorate();
  send({ type: 'ready' });
})();
