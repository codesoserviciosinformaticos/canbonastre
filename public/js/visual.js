// Editor visual de secciones (tipo Elementor). La página real se muestra en un iframe (lienzo.js)
// y se comunica con este panel por postMessage. El estado es la lista de bloques; el servidor la valida al guardar.
// Las «Secciones con columnas» (tipo row) llevan elementos dentro de cada columna: la selección es una ruta {i, c, w}.
(() => {
  const root = document.querySelector('[data-vx]');
  if (!root || !window.CBB) return;
  const { page, blocks: initial, meta } = JSON.parse(document.getElementById('vx-data').textContent);
  const head = { ...(page.head || {}) };
  const L = window.CBB;
  const { esc, newBlock, fieldsFor, summaryOf, ICONS, WICONS } = L;
  const csrf = root.dataset.csrf;
  L.setCsrf(csrf);
  if (L.setLinks) L.setLinks(meta.links || {});
  window.__cbMeta = meta; // el lienzo lo usa para sus menús «+»
  const frame = root.querySelector('[data-frame]');
  const statusEl = root.querySelector('[data-vx-status]');
  const pubBox = root.querySelector('[data-published]');

  let blocks = JSON.parse(JSON.stringify(initial || []));
  // Selección: i = bloque; c = columna; w = elemento (c y w solo en secciones con columnas)
  let sel = { i: -1 };
  let dirty = false;
  let canvasReady = false;
  const past = []; const future = [];
  let lastSnap = JSON.stringify(blocks);

  const HOMEP = meta.homeParts || null;
  const typeLabel = (b) => (b.type === 'home' ? (HOMEP && HOMEP[b.part]) || 'Parte de la portada' : meta.types[b.type]);
  const iconOf = (b) => (b.type === 'home' ? '⚙' : ICONS[b.type] || '▭');
  const setStatus = (t, cls) => { statusEl.textContent = t; statusEl.className = cls || ''; };
  const markDirty = () => { dirty = true; setStatus('Cambios sin guardar', 'is-dirty'); };
  const snapshot = () => {
    const now = JSON.stringify(blocks);
    if (now === lastSnap) return;
    past.push(lastSnap); if (past.length > 80) past.shift();
    future.length = 0; lastSnap = now; updateHistoryButtons();
  };
  const updateHistoryButtons = () => {
    root.querySelector('[data-undo]').disabled = !past.length;
    root.querySelector('[data-redo]').disabled = !future.length;
  };
  const post = (msg) => { if (canvasReady) frame.contentWindow.postMessage(msg, location.origin); };
  const blockAt = (i) => blocks[i];
  const colAt = (p) => { const b = blocks[p.i]; return b && b.type === 'row' && b.cols ? b.cols[p.c] : null; };
  const widgetAt = (p) => { const c = colAt(p); return c && p.w != null ? c.widgets[p.w] : null; };
  const validSel = () => {
    if (!blocks[sel.i]) sel = { i: -1 };
    else if (sel.c != null && !colAt(sel)) sel = { i: sel.i };
    else if (sel.w != null && !widgetAt(sel)) sel = { i: sel.i, c: sel.c };
  };

  // ---------- Pintar el lienzo ----------
  let renderTimer = null; let renderSeq = 0;
  const renderCanvas = (delay = 0, opts = {}) => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(async () => {
      const seq = ++renderSeq;
      const body = new URLSearchParams({ _csrf: csrf, blocks: JSON.stringify(blocks) });
      try {
        const r = await fetch(`/admin/web/${page.id}/lienzo/render?lang=${page.lang || 'es'}`, { method: 'POST', body, credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        const d = await r.json();
        if (seq !== renderSeq) return;
        post({ type: 'html', html: d.html, sel, flash: opts.flash });
      } catch { setStatus('No se ha podido actualizar la vista', 'is-error'); }
    }, delay);
  };

  // Cambios desde los campos del panel
  let textSnapTimer = null;
  const onFieldChange = (kind) => {
    markDirty();
    if (kind === 'text') {
      renderCanvas(350);
      clearTimeout(textSnapTimer); textSnapTimer = setTimeout(snapshot, 800);
    } else {
      snapshot(); renderCanvas(0);
      if (kind === 'rebuild') showEdit();
    }
    drawTree();
  };
  // Cambio estructural hecho desde aquí (añadir, mover, borrar…)
  const changed = (flash) => { validSel(); markDirty(); snapshot(); renderCanvas(0, { flash }); showEdit(); drawTree(); };

  // ---------- Panel: elementos ----------
  const widgets = root.querySelector('[data-widgets]');
  const group = (title, help) => { const g = document.createElement('div'); g.className = 'vx-wgroup'; g.innerHTML = `<p class="vx-wgroup-title">${esc(title)}</p>${help ? `<p class="vx-help">${esc(help)}</p>` : ''}`; widgets.appendChild(g); return g; };
  // Lo que se arrastra también queda en window.__cbDrag: el lienzo (mismo origen) lo lee aunque el navegador no pase tipos propios entre marcos
  window.addEventListener('dragend', () => { window.__cbDrag = ''; }, true);
  window.addEventListener('drop', () => { window.__cbDrag = ''; }, true);
  const dragData = (e, data, isWidget) => {
    window.__cbDrag = data;
    e.dataTransfer.setData('text/plain', data);
    if (isWidget) e.dataTransfer.setData('text/x-cbw', data);
    e.dataTransfer.effectAllowed = 'copy';
    root.classList.add('is-dragging');
  };
  // 1) Estructura: secciones con columnas
  const gLay = group('Estructura · columnas', 'Arrastra una distribución a la página. En el móvil las columnas se ponen una debajo de otra.');
  const lays = document.createElement('div'); lays.className = 'vx-layouts'; gLay.appendChild(lays);
  Object.keys(meta.layouts).forEach((k) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'vx-layout'; b.draggable = true; b.title = meta.layouts[k];
    b.innerHTML = `${L.layoutSvg(k)}<small>${esc(meta.layouts[k])}</small>`;
    b.addEventListener('dragstart', (e) => dragData(e, 'cbrow:' + k, false));
    b.addEventListener('dragend', () => { root.classList.remove('is-dragging'); window.__cbDrag = ''; });
    b.addEventListener('click', () => insertBlock(L.newRow(k), sel.i >= 0 ? sel.i + 1 : blocks.length));
    lays.appendChild(b);
  });
  // 2) Elementos sueltos (van dentro de una columna)
  const gW = group('Elementos', 'Arrástralos a una columna. Si haces clic, se añaden a la columna seleccionada (o en una sección nueva).');
  const wbox = document.createElement('div'); wbox.className = 'vx-widgets-grid'; gW.appendChild(wbox);
  Object.keys(meta.widgets).forEach((t) => {
    const w = document.createElement('button');
    w.type = 'button'; w.className = 'vx-widget'; w.draggable = true;
    w.innerHTML = `<span class="vx-widget-ico">${esc(WICONS[t] || '▭')}</span><span>${esc(meta.widgets[t])}</span>`;
    w.addEventListener('dragstart', (e) => dragData(e, 'cbw:' + t, true));
    w.addEventListener('dragend', () => { root.classList.remove('is-dragging'); window.__cbDrag = ''; });
    w.addEventListener('click', () => addWidgetByClick(t));
    wbox.appendChild(w);
  });
  // 3) Bloques prediseñados (franjas completas)
  const gB = group('Bloques prediseñados', 'Franjas ya montadas: portada, tarjetas, galería, cifras…');
  const bbox = document.createElement('div'); bbox.className = 'vx-widgets-grid'; gB.appendChild(bbox);
  Object.keys(meta.types).filter((t) => t !== 'row').forEach((t) => {
    const w = document.createElement('button');
    w.type = 'button'; w.className = 'vx-widget'; w.draggable = true;
    w.innerHTML = `<span class="vx-widget-ico">${esc(ICONS[t] || '▭')}</span><span>${esc(meta.types[t])}</span>`;
    w.addEventListener('dragstart', (e) => dragData(e, 'cb:' + t, false));
    w.addEventListener('dragend', () => { root.classList.remove('is-dragging'); window.__cbDrag = ''; });
    w.addEventListener('click', () => insertBlock(newBlock(t), sel.i >= 0 ? sel.i + 1 : blocks.length));
    bbox.appendChild(w);
  });

  // 4) Solo en la portada: sus partes fijas (cada una, una vez)
  const partBtns = {};
  if (HOMEP) {
    const gH = group('Partes de la portada', 'Franjas automáticas (carrusel, agenda, entidades…). Cada una puede estar una sola vez: si ya está en la página aparece apagada.');
    const hbox = document.createElement('div'); hbox.className = 'vx-widgets-grid'; gH.appendChild(hbox);
    Object.keys(HOMEP).forEach((p) => {
      const w = document.createElement('button');
      w.type = 'button'; w.className = 'vx-widget'; w.draggable = true;
      w.innerHTML = `<span class="vx-widget-ico">⚙</span><span>${esc(HOMEP[p])}</span>`;
      w.addEventListener('dragstart', (e) => { if (w.disabled) { e.preventDefault(); return; } dragData(e, 'cb:home:' + p, false); });
      w.addEventListener('dragend', () => { root.classList.remove('is-dragging'); window.__cbDrag = ''; });
      w.addEventListener('click', () => insertBlock({ type: 'home', part: p }, sel.i >= 0 ? sel.i + 1 : blocks.length));
      hbox.appendChild(w); partBtns[p] = w;
    });
  }
  const refreshParts = () => Object.keys(partBtns).forEach((p) => { const on = blocks.some((b) => b.type === 'home' && b.part === p); partBtns[p].disabled = on; partBtns[p].draggable = !on; partBtns[p].title = on ? 'Ya está en la portada' : 'Arrástrala a la portada o haz clic para añadirla'; });

  const insertBlock = (b, at) => {
    if (b.type === 'home' && blocks.some((x) => x.type === 'home' && x.part === b.part)) return;
    at = Math.max(0, Math.min(blocks.length, at));
    blocks.splice(at, 0, b);
    sel = { i: at };
    changed(at); showTab('edit');
    post({ type: 'scrollTo', i: at });
  };
  // Elemento en una columna concreta
  const insertWidget = (type, p, at) => {
    const c = colAt(p);
    if (!c) return;
    at = at == null ? c.widgets.length : Math.max(0, Math.min(c.widgets.length, at));
    c.widgets.splice(at, 0, L.newWidget(type));
    sel = { i: p.i, c: p.c, w: at };
    changed(p.i); showTab('edit');
  };
  // Elemento suelto fuera de columnas: se crea una sección de 1 columna con él
  const insertWidgetAsRow = (type, at) => insertBlock(L.newRow('1', [[L.newWidget(type)]]), at);
  const addWidgetByClick = (type) => {
    const b = blockAt(sel.i);
    if (b && b.type === 'row') {
      const c = sel.c != null ? sel.c : 0;
      const at = sel.w != null ? sel.w + 1 : null;
      insertWidget(type, { i: sel.i, c }, at);
    } else insertWidgetAsRow(type, sel.i >= 0 ? sel.i + 1 : blocks.length);
  };

  // ---------- Panel: editar lo seleccionado ----------
  const editHead = root.querySelector('[data-edit-head]');
  const editBody = root.querySelector('[data-edit-body]');
  const editEmpty = root.querySelector('[data-edit-empty]');
  const tools = (kind) => `<span class="vx-edit-tools"><button type="button" class="vx-icon" data-a="up" title="${kind === 'w' ? 'Subir' : 'Subir'}">↑</button><button type="button" class="vx-icon" data-a="down" title="Bajar">↓</button><button type="button" class="vx-icon" data-a="dup" title="Duplicar">⧉</button><button type="button" class="vx-icon" data-a="del" title="Eliminar">🗑</button></span>`;
  const showEdit = () => {
    editBody.innerHTML = '';
    editBody.classList.remove('vx-tabbed');
    validSel();
    const b = blockAt(sel.i);
    editEmpty.hidden = !!b; editHead.hidden = !b;
    if (!b) return;
    const w = widgetAt(sel);
    if (w) {
      editHead.innerHTML = `<span class="vx-widget-ico">${esc(WICONS[w.type] || '▭')}</span><strong>${esc(meta.widgets[w.type])}</strong>${tools('w')}`;
      editHead.querySelectorAll('[data-a]').forEach((x) => x.addEventListener('click', () => waction(sel, x.dataset.a)));
      const crumb = document.createElement('div');
      crumb.className = 'vx-crumb';
      crumb.innerHTML = `<button type="button" data-up-row>▥ Sección${b.title ? ' «' + esc(b.title.slice(0, 24)) + '»' : ''}</button><span>›</span><span>Columna ${sel.c + 1}</span><span>›</span><span>${esc(meta.widgets[w.type])}</span>`;
      crumb.querySelector('[data-up-row]').addEventListener('click', () => select({ i: sel.i }));
      editBody.appendChild(crumb);
      L.widgetFields(w, editBody, meta, onFieldChange);
      tabify();
      return;
    }
    editHead.innerHTML = `<span class="vx-widget-ico">${esc(iconOf(b))}</span><strong>${esc(typeLabel(b))}</strong>${tools('b')}`;
    if (b.type === 'home') editHead.querySelector('[data-a="dup"]').hidden = true;
    editHead.querySelectorAll('[data-a]').forEach((x) => x.addEventListener('click', () => action(sel.i, x.dataset.a)));
    if (b.type === 'home') { homeFields(b); return; }
    fieldsFor(b, editBody, meta, onFieldChange);
    tabify();
  };
  // Parte fija de la portada: se mueve o se quita aquí; su contenido se cambia en su apartado del panel
  const HOME_WHERE = { carrusel: ['/admin/web/portada', 'Portada y opciones (diapositivas del carrusel)'], destacado: ['/admin/web/portada', 'Portada y opciones (bloque destacado)'],
    intro: ['/admin/web', 'la página «La asociación» en Menú y páginas'], entidades: ['/admin/web', 'las páginas dentro de «Entidades» en Menú y páginas'], agenda: ['/admin/agenda', 'la Agenda'],
    decide: ['/admin', 'los espacios de Participa'], participa: ['/admin', 'los espacios de Participa'], socio: ['/admin/ajustes', 'Ajustes (cuota y WhatsApp de socios)'], contacto: ['/admin/ajustes', 'Ajustes (teléfono, correo y WhatsApp)'],
    servicios: ['/admin/ajustes', 'Ajustes'] };
  const homeFields = (b) => {
    const w = HOME_WHERE[b.part];
    editBody.innerHTML = `<div class="bb-group"><p class="vx-help">Esta franja se rellena sola con los datos del portal. Aquí puedes <strong>moverla</strong> (flechas o arrastrándola en la página) o <strong>quitarla</strong> de la portada (🗑). Si la quitas, puedes volver a ponerla desde «＋ Elementos › Partes de la portada».</p>
      ${w ? `<p class="vx-help">Su contenido se cambia en <a href="${w[0]}" target="_blank" rel="noopener">${esc(w[1])} ↗</a>.</p>` : ''}</div>`;
  };
  // Reparte los grupos del panel en pestañas, como en los editores profesionales; recuerda la última abierta
  let editTab = 'content';
  const tabify = () => {
    const groups = [...editBody.children].filter((g) => g.dataset && g.dataset.tab);
    groups.filter((g) => g.children.length <= (g.querySelector(':scope > .bb-group-title') ? 1 : 0)).forEach((g) => { g.remove(); });
    groups.splice(0, groups.length, ...groups.filter((g) => g.isConnected));
    if (groups.length < 2) return;
    const tabs = [['content', '✎ Contenido'], ['style', '🎨 Estilo'], ['adv', '⚙ Avanzado']].filter(([k]) => groups.some((g) => g.dataset.tab === k));
    if (!tabs.some(([k]) => k === editTab)) editTab = tabs[0][0];
    const bar = document.createElement('div'); bar.className = 'vx-etabs';
    bar.innerHTML = tabs.map(([k, t]) => `<button type="button" data-et="${k}" class="${k === editTab ? 'on' : ''}">${t}</button>`).join('');
    const show = () => { groups.forEach((g) => { g.hidden = g.dataset.tab !== editTab; }); bar.querySelectorAll('[data-et]').forEach((b) => b.classList.toggle('on', b.dataset.et === editTab)); };
    bar.querySelectorAll('[data-et]').forEach((b) => b.addEventListener('click', () => { editTab = b.dataset.et; show(); }));
    const first = editBody.querySelector('.vx-crumb'); (first ? first.after(bar) : editBody.prepend(bar));
    editBody.classList.add('vx-tabbed');
    show();
  };
  const select = (p, fromCanvas) => {
    sel = { i: p.i, c: p.c, w: p.w };
    validSel();
    showTab('edit'); showEdit(); drawTree();
    post({ type: 'select', sel, scroll: !fromCanvas });
  };

  // ---------- Panel: la página (cabecera y partes automáticas) ----------
  const showHead = () => {
    sel = { i: -1 }; showTab('edit'); drawTree(); post({ type: 'select', sel });
    editEmpty.hidden = true; editHead.hidden = false;
    editHead.innerHTML = '<span class="vx-widget-ico">▤</span><strong>Página: cabecera y partes</strong>';
    editBody.innerHTML = `<div class="bb-group" data-tab="content">
      <div class="field"><label>Título de la página</label><input data-h="title" maxlength="120"></div>
      <div class="field"><label>Subtítulo <span class="opt">(debajo del título)</span></label><input data-h="lead" maxlength="200"></div>
      <div class="field"><label>Foto de la cabecera</label>
        <div class="vx-headimg"><img data-h-prev alt=""><div class="actions"><button type="button" class="btn btn-sm btn-ghost" data-h-up>Subir</button><button type="button" class="btn btn-sm btn-ghost" data-h-lib>Biblioteca</button><button type="button" class="btn btn-sm btn-ghost" data-h-del>Quitar</button></div><span class="small muted" data-h-st></span></div></div>
      <fieldset class="field"><legend>Partes automáticas</legend>
        <label class="check" ${head.has_children ? '' : 'hidden'}><input type="checkbox" data-h="show_children"> <span>Mostrar las tarjetas de las subsecciones</span></label>
        <label class="check"><input type="checkbox" data-h="show_aside"> <span>Mostrar «Hazte socio/a» y contacto</span></label>
        <p class="vx-help">Las tarjetas de las subsecciones se rellenan solas: su foto y su texto se cambian en la ficha de cada subsección. El precio de la cuota y los datos de contacto, en Ajustes.</p>
      </fieldset></div>`;
    editBody.querySelectorAll('[data-h]').forEach((el) => {
      const k = el.dataset.h;
      if (el.type === 'checkbox') el.checked = head[k] !== false; else el.value = head[k] || '';
      el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => { head[k] = el.type === 'checkbox' ? el.checked : el.value; changedHead(); });
    });
    const prev = editBody.querySelector('[data-h-prev]'); const st = editBody.querySelector('[data-h-st]');
    const setImg = (u) => { head.hero_image = u || ''; prev.src = u || ''; prev.hidden = !u; changedHead(); };
    prev.src = head.hero_image || ''; prev.hidden = !head.hero_image;
    editBody.querySelector('[data-h-up]').addEventListener('click', async () => { const [f] = await L.pickFiles(false); if (f) { const u = await L.upload(f, st); if (u) setImg(u); } });
    editBody.querySelector('[data-h-lib]').addEventListener('click', async () => { const u = await L.pickMedia(); if (u) setImg(u); });
    editBody.querySelector('[data-h-del]').addEventListener('click', () => setImg(''));
    headDesign();
    tabify();
  };
  // Diseño de la cabecera: disposición, capa sobre la foto, tipografías, colores, animación y forma inferior
  const headDesign = () => {
    if (!L.ui || !window.CBS) return;
    head.style = head.style && typeof head.style === 'object' ? head.style : {};
    const S = head.style; const U = L.ui; const C = window.CBS;
    const ch = () => changedHead();
    const grp = (tab) => { const g = document.createElement('div'); g.className = 'bb-group'; g.dataset.tab = tab; return g; };
    const est = grp('style');
    est.append(
      U.sub('Disposición', U.alignSeg(S, 'al', 'Alineación del título y el subtítulo', ch),
        U.seg(S, 'h', 'Alto de la cabecera', { s: 'Bajo', m: 'Normal', l: 'Alto', xl: 'Muy alto', full: 'Pantalla' }, ch),
        U.seg(S, 'va', 'Posición vertical del texto', { top: 'Arriba', center: 'Centro', bottom: 'Abajo' }, ch),
        U.numInput(S, 'mw', 'Ancho máximo del texto', 'px', ch, 300, 1400)),
      U.sub('Capa de color sobre la foto', U.select(S, 'ov', 'Tipo de capa', { '': 'Degradado lateral (por defecto)', solid: 'Color liso', bottom: 'Degradado desde abajo', radial: 'Viñeta (bordes más oscuros)', none: 'Sin capa' }, ch),
        U.row(U.colorField(S, 'ovc', 'Color', ch), U.colorField(S, 'ovc2', 'Segundo color', ch)),
        U.rangeDef(S, 'ovo', 'Opacidad de la capa', 0, 100, 5, ' %', 100, ch)),
      U.sub('Foto de fondo', U.rangeDef(S, 'iop', 'Opacidad de la foto', 0, 100, 5, ' %', 100, ch),
        U.row(U.select(S, 'ip', 'Encuadre', { '': 'Centro', top: 'Arriba', bottom: 'Abajo', left: 'Izquierda', right: 'Derecha' }, ch),
          U.select(S, 'ifx', 'Efecto', { '': 'Ninguno', zoom: 'Zoom lento (Ken Burns)', parallax: 'Parallax al desplazar', gray: 'Blanco y negro', sepia: 'Sepia', blur: 'Desenfocada' }, ch))),
      U.sub('Fondo cuando no hay foto', U.row(U.colorField(S, 'bg1', 'Color inicial', ch), U.colorField(S, 'bg2', 'Color final', ch)), U.rangeDef(S, 'ga', 'Dirección del degradado', 0, 360, 5, '°', 120, ch)),
      U.sub('Título', U.fontSelect(S, 'tf', 'Tipo de letra', ch),
        U.row(U.numInput(S, 'ts', 'Tamaño', 'px', ch, 18, 120), U.colorField(S, 'tc', 'Color', ch)),
        U.row(U.select(S, 'tw', 'Grosor', { '': 'Automático', 400: 'Normal', 600: 'Seminegrita', 700: 'Negrita', 800: 'Extra negrita', 900: 'Negra' }, ch), U.select(S, 'tt', 'Mayúsculas', U.TT, ch)),
        U.row(U.rangeDef(S, 'tls', 'Espacio entre letras', -10, 40, 1, '', -1, ch), U.select(S, 'tsh', 'Sombra del texto', U.TSH, ch)),
        U.check(S, 'ti', 'Cursiva', ch)),
      U.sub('Subtítulo', U.fontSelect(S, 'lf', 'Tipo de letra', ch),
        U.row(U.numInput(S, 'ls', 'Tamaño', 'px', ch, 12, 48), U.colorField(S, 'lc', 'Color', ch)),
        U.check(S, 'li', 'Cursiva', ch)));
    const adv = grp('adv');
    const crumbs = { v: S.crumbs !== false };
    adv.append(
      U.sub('Animación al cargar', U.select(S, 'anim', 'Efecto del título y el subtítulo', C.EFFECTS, ch)),
      U.sub('Ruta de navegación', U.check(crumbs, 'v', 'Mostrar «Inicio / …» encima del título', () => { if (crumbs.v) delete S.crumbs; else S.crumbs = false; ch(); })),
      U.sub('Forma en el borde inferior', U.select(S, 'div', 'Forma', C.DIVIDERS, ch),
        U.row(U.colorField(S, 'divc', 'Color (automático: fondo de la página)', ch), U.rangeDef(S, 'divh', 'Alto', 20, 200, 5, ' px', 70, ch))));
    const reset = document.createElement('button');
    reset.type = 'button'; reset.className = 'btn btn-sm btn-ghost'; reset.textContent = '↺ Volver al diseño de la web';
    reset.addEventListener('click', () => { Object.keys(S).forEach((k) => delete S[k]); ch(); showHead(); });
    adv.append(reset);
    editBody.append(est, adv);
  };
  const changedHead = () => { markDirty(); post({ type: 'head', head }); };
  root.querySelectorAll('[data-page-head]').forEach((b) => b.addEventListener('click', showHead));

  // ---------- Panel: estructura (con los elementos de cada columna) ----------
  const tree = root.querySelector('[data-tree]');
  const drawTree = () => {
    refreshParts();
    tree.innerHTML = '';
    if (!blocks.length) { tree.innerHTML = '<li class="vx-help">La página está vacía.</li>'; return; }
    blocks.forEach((b, i) => {
      const li = document.createElement('li');
      li.className = i === sel.i && sel.w == null ? 'on' : '';
      li.innerHTML = `<div class="vx-tree-line"><button type="button" class="vx-tree-item"><span class="vx-widget-ico">${esc(iconOf(b))}</span><span><strong>${esc(typeLabel(b))}</strong><small>${esc(b.type === 'home' ? 'parte automática' : summaryOf(b))}</small></span></button>
        <span><button type="button" class="vx-icon" data-a="up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="vx-icon" data-a="down" ${i < blocks.length - 1 ? '' : 'disabled'}>↓</button></span></div>`;
      li.querySelector('.vx-tree-item').addEventListener('click', () => select({ i }));
      li.querySelectorAll('[data-a]').forEach((x) => x.addEventListener('click', () => action(i, x.dataset.a)));
      if (b.type === 'row') {
        const ol = document.createElement('ol');
        b.cols.forEach((c, ci) => {
          if (b.cols.length > 1) { const h = document.createElement('li'); h.className = 'vx-tree-col'; h.textContent = 'Columna ' + (ci + 1); ol.appendChild(h); }
          c.widgets.forEach((w, wi) => {
            const wl = document.createElement('li');
            const on = sel.i === i && sel.c === ci && sel.w === wi;
            wl.innerHTML = `<button type="button" class="vx-tree-w${on ? ' on' : ''}"><span>${esc(WICONS[w.type] || '▭')}</span><span>${esc(meta.widgets[w.type])}</span><small>${esc(L.wsummaryOf(w))}</small></button>`;
            wl.querySelector('button').addEventListener('click', () => select({ i, c: ci, w: wi }));
            ol.appendChild(wl);
          });
        });
        li.appendChild(ol);
      }
      tree.appendChild(li);
    });
  };

  // ---------- Acciones sobre bloques ----------
  const action = (i, a) => {
    if (i < 0 || i >= blocks.length) return;
    if (a === 'up' && i > 0) { [blocks[i - 1], blocks[i]] = [blocks[i], blocks[i - 1]]; sel = { i: i - 1 }; }
    else if (a === 'down' && i < blocks.length - 1) { [blocks[i + 1], blocks[i]] = [blocks[i], blocks[i + 1]]; sel = { i: i + 1 }; }
    else if (a === 'dup' && blocks[i].type !== 'home') { blocks.splice(i + 1, 0, JSON.parse(JSON.stringify(blocks[i]))); sel = { i: i + 1 }; }
    else if (a === 'del') { if (!confirm('¿Eliminar esta sección entera' + (blocks[i].type === 'row' ? ' con todo lo que tiene dentro' : '') + '?')) return; blocks.splice(i, 1); sel = { i: Math.min(i, blocks.length - 1) }; }
    else if (a === 'edit') { select({ i }, true); return; }
    else return;
    changed(sel.i);
    post({ type: 'scrollTo', i: sel.i });
  };
  const move = (from, to) => {
    if (from === to || from < 0 || from >= blocks.length) return;
    const [b] = blocks.splice(from, 1);
    const at = to > from ? to - 1 : to;
    blocks.splice(at, 0, b);
    sel = { i: at }; changed(at);
  };
  // ---------- Acciones sobre elementos ----------
  const waction = (p, a) => {
    const c = colAt(p);
    if (!c || !c.widgets[p.w]) return;
    const n = c.widgets.length; const w = p.w;
    if (a === 'up') {
      if (w > 0) { [c.widgets[w - 1], c.widgets[w]] = [c.widgets[w], c.widgets[w - 1]]; sel = { i: p.i, c: p.c, w: w - 1 }; }
      else if (p.c > 0) { const [x] = c.widgets.splice(w, 1); const prev = blocks[p.i].cols[p.c - 1]; prev.widgets.push(x); sel = { i: p.i, c: p.c - 1, w: prev.widgets.length - 1 }; }
      else return;
    } else if (a === 'down') {
      if (w < n - 1) { [c.widgets[w + 1], c.widgets[w]] = [c.widgets[w], c.widgets[w + 1]]; sel = { i: p.i, c: p.c, w: w + 1 }; }
      else if (p.c < blocks[p.i].cols.length - 1) { const [x] = c.widgets.splice(w, 1); blocks[p.i].cols[p.c + 1].widgets.unshift(x); sel = { i: p.i, c: p.c + 1, w: 0 }; }
      else return;
    } else if (a === 'dup') { c.widgets.splice(w + 1, 0, JSON.parse(JSON.stringify(c.widgets[w]))); sel = { i: p.i, c: p.c, w: w + 1 }; }
    else if (a === 'del') { c.widgets.splice(w, 1); sel = c.widgets.length ? { i: p.i, c: p.c, w: Math.min(w, c.widgets.length - 1) } : { i: p.i, c: p.c }; }
    else if (a === 'edit') { select(p, true); return; }
    else return;
    changed(p.i);
  };
  const wmove = (from, to) => {
    const src = colAt(from); const dst = colAt(to);
    if (!src || !dst || !src.widgets[from.w]) return;
    let at = to.at == null ? dst.widgets.length : to.at;
    if (src === dst && from.w < at) at -= 1;
    const [x] = src.widgets.splice(from.w, 1);
    dst.widgets.splice(Math.max(0, Math.min(dst.widgets.length, at)), 0, x);
    sel = { i: to.i, c: to.c, w: dst.widgets.indexOf(x) };
    changed(to.i);
  };
  // Elemento sacado de su columna y soltado entre secciones: sección nueva de 1 columna
  const wmoveToRow = (from, at) => {
    const src = colAt(from);
    if (!src || !src.widgets[from.w]) return;
    const [x] = src.widgets.splice(from.w, 1);
    blocks.splice(Math.max(0, Math.min(blocks.length, at)), 0, L.newRow('1', [[x]]));
    sel = { i: at, c: 0, w: 0 };
    changed(at);
  };

  // ---------- Copiar, pegar y copiar estilo (menú del botón derecho y Ctrl+C / Ctrl+V / Ctrl+D) ----------
  const CONTENT = new Set(['type', 'text', 'html', 'image', 'items', 'href', 'title', 'eyebrow', 'number', 'label', 'url', 'vid', 'provider', 'alt', 'caption', 'badge', 'badge_text', 'icon', 'more', 'intro', 'button', 'parent', 'part', 'count', 'anchor', 'author', 'cols', 'layout', 'bg_image']);
  let clip = null;
  try { clip = JSON.parse(localStorage.getItem('cb-clip') || 'null'); } catch { clip = null; }
  const setClip = (c) => { clip = c; try { localStorage.setItem('cb-clip', JSON.stringify(c)); } catch { /* sin almacenamiento */ } };
  const styleOf = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !CONTENT.has(k)));
  const ctx = (p, a) => {
    const isW = p.w != null && widgetAt(p);
    const target = isW ? widgetAt(p) : blockAt(p.i);
    if (!target) return;
    if (a === 'edit') return select(p, true);
    if (['dup', 'del', 'up', 'down'].includes(a)) return isW ? waction(p, a) : action(p.i, a);
    if (a === 'copy') { setClip({ kind: isW ? 'widget' : 'block', data: JSON.parse(JSON.stringify(target)) }); return setStatus(isW ? 'Elemento copiado' : 'Sección copiada', 'is-ok'); }
    if (a === 'copystyle') { setClip({ kind: 'style', of: isW ? 'widget' : 'block', type: target.type, data: styleOf(target) }); return setStatus('Estilo copiado', 'is-ok'); }
    if (a === 'paste') {
      if (!clip || clip.kind === 'style') return setStatus('No hay nada copiado para pegar', 'is-error');
      const d = JSON.parse(JSON.stringify(clip.data));
      if (clip.kind === 'widget') {
        if (isW) { const c = colAt(p); c.widgets.splice(p.w + 1, 0, d); sel = { i: p.i, c: p.c, w: p.w + 1 }; return changed(p.i); }
        if (target.type === 'row') { const c = target.cols[p.c != null ? p.c : 0]; c.widgets.push(d); sel = { i: p.i, c: p.c || 0, w: c.widgets.length - 1 }; return changed(p.i); }
        return insertBlock(L.newRow('1', [[d]]), p.i + 1);
      }
      return insertBlock(d, p.i + 1);
    }
    if (a === 'pastestyle') {
      if (!clip || clip.kind !== 'style') return setStatus('Primero copia el estilo de otro elemento', 'is-error');
      const st = clip.type === target.type ? clip.data : Object.fromEntries(Object.entries(clip.data).filter(([k]) => /^(s_|btn_)/.test(k) || ['align', 'effect', 'hover', 'delay', 'hide', 'bg', 'bg_color', 'text_color', 'space', 'gap', 'valign', 'width', 'pt', 'pb', 'minh', 'cw'].includes(k)));
      if ((clip.of === 'widget') !== !!isW) return setStatus('El estilo de una sección solo se pega en otra sección (y el de un elemento, en un elemento)', 'is-error');
      Object.assign(target, JSON.parse(JSON.stringify(st)));
      return changed(p.i);
    }
  };

  // ---------- Mensajes del lienzo ----------
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    const m = e.data || {};
    if (m.type === 'ready') { canvasReady = true; renderCanvas(0); post({ type: 'head', head }); }
    else if (m.type === 'head-select') showHead();
    else if (m.type === 'select') select({ i: m.i, c: m.c, w: m.w }, true);
    else if (m.type === 'action') action(m.i, m.action);
    else if (m.type === 'waction') waction({ i: m.i, c: m.c, w: m.w }, m.action);
    else if (m.type === 'ctx') ctx({ i: m.i, c: m.c, w: m.w }, m.action);
    else if (m.type === 'move') move(m.from, m.to);
    else if (m.type === 'wmove') wmove(m.from, m.to);
    else if (m.type === 'wmove-row') wmoveToRow(m.from, m.at);
    else if (m.type === 'insert') {
      const k = String(m.kind || '');
      if (k.startsWith('row:') && meta.layouts[k.slice(4)]) insertBlock(L.newRow(k.slice(4)), m.at);
      else if (k.startsWith('w:') && meta.widgets[k.slice(2)]) insertWidgetAsRow(k.slice(2), m.at);
      else if (k.startsWith('home:') && HOMEP && HOMEP[k.slice(5)]) insertBlock({ type: 'home', part: k.slice(5) }, m.at);
      else if (meta.types[k]) insertBlock(newBlock(k), m.at);
    } else if (m.type === 'winsert' && meta.widgets[m.kind]) insertWidget(m.kind, { i: m.i, c: m.c }, m.at);
    else if (m.type === 'inline') {
      const b = blocks[m.i];
      if (!b) return;
      if (m.w != null) {
        const w = widgetAt({ i: m.i, c: m.c, w: m.w });
        if (!w) return;
        if (m.plain) { const mi = /^items\.(\d+)\.(text|title)$/.exec(m.key || ''); if (mi) { if (w.items && w.items[+mi[1]]) w.items[+mi[1]][mi[2]] = m.text; } else w[m.key || 'text'] = m.text; } else w.html = m.html;
      } else if (b.type === 'columns' && b.cols && b.cols[m.col]) b.cols[m.col].html = m.html; else b.html = m.html;
      markDirty();
      clearTimeout(textSnapTimer); textSnapTimer = setTimeout(snapshot, 800);
      if (sel.i === m.i && (m.w == null || (sel.c === m.c && sel.w === m.w))) {
        const r = editBody.querySelectorAll('.bb-rich'); const target = b.type === 'columns' ? r[m.col] : r[0];
        if (!m.plain && target && target.setValue) target.setValue(m.html);
        if (m.plain) { const inp = editBody.querySelector('[data-li-key="' + m.key + '"]') || (/^items\./.test(m.key || '') ? null : editBody.querySelector('.bb-group input:not([type])')); if (inp && document.activeElement !== inp) inp.value = m.text; }
      }
    } else if (m.type === 'inline-end') { snapshot(); renderCanvas(0); drawTree(); }
  });

  // ---------- Pestañas, dispositivos, historial y guardado ----------
  const showTab = (t) => {
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    root.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== t; });
  };
  root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  root.querySelectorAll('[data-device]').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('[data-device]').forEach((x) => x.classList.toggle('on', x === b));
    root.querySelector('[data-frame-wrap]').dataset.device = b.dataset.device;
  }));
  const restore = (snap) => { blocks = JSON.parse(snap); validSel(); markDirty(); renderCanvas(0); showEdit(); drawTree(); updateHistoryButtons(); };
  const undo = () => { if (!past.length) return; future.push(JSON.stringify(blocks)); lastSnap = past.pop(); restore(lastSnap); };
  const redo = () => { if (!future.length) return; past.push(JSON.stringify(blocks)); lastSnap = future.pop(); restore(lastSnap); };
  root.querySelector('[data-undo]').addEventListener('click', undo);
  root.querySelector('[data-redo]').addEventListener('click', redo);

  const save = async () => {
    setStatus('Guardando…');
    const body = new URLSearchParams({ _csrf: csrf, blocks: JSON.stringify(blocks), published: pubBox.checked ? '1' : '0', lang: page.lang || 'es', head: JSON.stringify(head) });
    try {
      const r = await fetch(`/admin/web/${page.id}/bloques`, { method: 'POST', body, credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'error');
      dirty = false;
      setStatus('Guardado a las ' + new Date(d.savedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) + (d.published ? '' : ' · oculta'), 'is-ok');
    } catch { setStatus('No se ha podido guardar. Inténtalo de nuevo.', 'is-error'); }
  };
  root.querySelector('[data-save]').addEventListener('click', save);
  pubBox.addEventListener('change', markDirty);

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    else if (!typing && (e.ctrlKey || e.metaKey) && ['c', 'v', 'd'].includes(e.key.toLowerCase()) && sel.i >= 0) { e.preventDefault(); ctx(sel, { c: 'copy', v: 'paste', d: 'dup' }[e.key.toLowerCase()]); }
    else if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (!typing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (!typing && e.key === 'Delete' && sel.i >= 0) { e.preventDefault(); if (sel.w != null) waction(sel, 'del'); else action(sel.i, 'del'); }
    else if (!typing && e.key === 'Escape' && sel.w != null) select({ i: sel.i });
  });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  drawTree(); updateHistoryButtons();
})();
