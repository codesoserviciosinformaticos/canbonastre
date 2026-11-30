// Editor del pie de página: columnas con enlaces, textos, colores y vista previa en directo
(() => {
  'use strict';
  const form = document.querySelector('[data-pie-form]');
  const root = document.querySelector('[data-pie-editor]');
  const dataEl = document.getElementById('pie-data');
  if (!form || !root || !dataEl) return;
  const D = JSON.parse(dataEl.textContent);
  const F = D.footer;
  F.cols = (F.cols || []).map((c) => ({ title: '', kind: 'links', text: '', links: [], ...c }));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

  // ---------- Vista previa ----------
  const pv = document.querySelector('[data-pie-preview]');
  const json = form.querySelector('[data-pie-json]');
  let timer = null;
  const sync = () => { json.value = JSON.stringify(F); };
  const preview = (now) => {
    sync();
    clearTimeout(timer);
    timer = setTimeout(() => { pv.querySelector('[name=footer]').value = json.value; pv.submit(); }, now ? 0 : 280);
  };
  // Vista a tamaño real: en «Ordenador» se pinta a 1280 px y se encoge para caber; en «Móvil», a 390 px
  const wrap = document.querySelector('[data-pie-wrap]');
  const iframe = document.querySelector('iframe[name=pie-vista]');
  let dev = 'desktop';
  const fit = () => {
    if (!iframe || !wrap) return;
    const W = dev === 'mobile' ? 390 : 1280;
    const s = Math.min(1, wrap.clientWidth / W);
    let h = 340;
    try { const ft = iframe.contentDocument.querySelector('.w-footer'); if (ft) h = Math.max(200, ft.offsetTop + ft.offsetHeight); } catch { /* */ }
    iframe.style.width = W + 'px'; iframe.style.height = h + 'px';
    iframe.style.transform = s < 1 ? `scale(${s})` : '';
    iframe.style.left = Math.max(0, (wrap.clientWidth - W * s) / 2) + 'px';
    wrap.style.height = Math.min(Math.ceil(h * s), Math.round(window.innerHeight * 0.42)) + 'px';
  };
  document.querySelectorAll('[data-pie-dev]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-pie-dev]').forEach((x) => x.classList.toggle('on', x === b));
    dev = b.dataset.pieDev; fit();
  }));
  if (iframe) iframe.addEventListener('load', fit);
  window.addEventListener('resize', fit);
  const fold = document.querySelector('[data-pie-fold]');
  if (fold) fold.addEventListener('click', () => { const p = fold.closest('.pie-preview'); const f = p.classList.toggle('is-folded'); fold.textContent = f ? 'Mostrar ▾' : 'Ocultar ▴'; fold.setAttribute('aria-expanded', String(!f)); if (!f) fit(); });
  // ---------- Campos sencillos ----------
  const field = (label, inner, hint) => el(`<div class="field"><label>${esc(label)}</label>${inner}${hint ? `<span class="hint">${hint}</span>` : ''}</div>`);
  const text = (obj, key, label, opts = {}) => {
    const f = field(label, opts.area ? `<textarea rows="${opts.rows || 3}" maxlength="${opts.max || 600}" placeholder="${esc(opts.ph || '')}"></textarea>` : `<input maxlength="${opts.max || 120}" placeholder="${esc(opts.ph || '')}">`, opts.hint);
    const i = f.querySelector('input, textarea'); i.value = obj[key] || '';
    i.addEventListener('input', () => { obj[key] = i.value; if (opts.onInput) opts.onInput(); preview(); });
    return f;
  };
  const check = (obj, key, label) => {
    const f = el(`<label class="check"><input type="checkbox"> <span>${label}</span></label>`);
    const i = f.querySelector('input'); i.checked = obj[key] !== false;
    i.addEventListener('change', () => { obj[key] = i.checked; preview(true); });
    return f;
  };
  const colorF = (key, label, def) => {
    const f = field(label, `<span style="display:flex;gap:6px;align-items:center"><input type="color"><span class="small muted" data-c></span><button type="button" class="btn btn-sm btn-ghost" data-x>Automático</button></span>`);
    const i = f.querySelector('input'); const lab = f.querySelector('[data-c]'); const x = f.querySelector('[data-x]');
    const paint = () => { i.value = F[key] || def; lab.textContent = F[key] ? F[key] : 'automático'; x.hidden = !F[key]; };
    i.addEventListener('input', () => { F[key] = i.value; paint(); preview(); });
    x.addEventListener('click', () => { F[key] = ''; paint(); preview(true); });
    paint();
    return f;
  };
  const card = (title, ...children) => { const c = el(`<section class="card"><h2>${title}</h2></section>`); children.forEach((ch) => ch && c.appendChild(ch)); return c; };

  // ---------- Enlaces de una columna (arrastrar para ordenar) ----------
  const linksEditor = (col) => {
    const box = el('<div class="pie-links"></div>');
    let from = -1;
    const draw = (focus) => {
      box.innerHTML = '';
      col.links.forEach((l, i) => {
        const r = el(`<div class="pie-link"><span class="bb-li-drag" draggable="true" title="Arrastra para ordenar">⠿</span>
          <input placeholder="Texto del enlace" maxlength="80" aria-label="Texto del enlace" data-t>
          <input placeholder="/web/… o https://…" maxlength="400" list="pie-links" aria-label="A dónde lleva" data-h>
          <button type="button" class="icon-btn" title="Quitar enlace" data-x>×</button></div>`);
        const t = r.querySelector('[data-t]'); const h = r.querySelector('[data-h]');
        t.value = l.text || ''; h.value = l.href || '';
        t.addEventListener('input', () => { l.text = t.value; preview(); });
        h.addEventListener('input', () => { l.href = h.value.trim(); preview(); });
        t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); h.focus(); } });
        h.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (col.links.length < D.maxLinks) { col.links.splice(i + 1, 0, { text: '', href: '' }); draw(i + 1); } } });
        r.querySelector('[data-x]').addEventListener('click', () => { col.links.splice(i, 1); draw(); preview(true); });
        const g = r.querySelector('.bb-li-drag');
        g.addEventListener('dragstart', (e) => { from = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'pie'); });
        r.addEventListener('dragover', (e) => { if (from < 0) return; e.preventDefault(); const rc = r.getBoundingClientRect(); const b = e.clientY < rc.top + rc.height / 2; r.classList.toggle('drop-before', b); r.classList.toggle('drop-after', !b); });
        r.addEventListener('dragleave', () => r.classList.remove('drop-before', 'drop-after'));
        r.addEventListener('drop', (e) => {
          if (from < 0) return; e.preventDefault();
          const rc = r.getBoundingClientRect(); let to = e.clientY < rc.top + rc.height / 2 ? i : i + 1;
          if (from < to) to -= 1;
          const [m] = col.links.splice(from, 1); col.links.splice(to, 0, m); from = -1; draw(); preview(true);
        });
        box.appendChild(r);
      });
      const add = el(`<button type="button" class="btn btn-sm btn-ghost" ${col.links.length >= D.maxLinks ? 'disabled' : ''}>＋ Añadir enlace</button>`);
      add.addEventListener('click', () => { col.links.push({ text: '', href: '' }); draw(col.links.length - 1); });
      box.appendChild(add);
      if (focus != null) { const ins = box.querySelectorAll('[data-t]'); if (ins[focus]) ins[focus].focus(); }
    };
    draw();
    return box;
  };

  // ---------- Columnas ----------
  const AUTO = {
    menu: 'Salen solas las páginas del menú de la web y el botón «Hazte socio/a» (a los socios, el WhatsApp de socios). Debajo puedes añadir más enlaces.',
    participa: 'Salen solos el portal vecinal, las votaciones, firmas y sugerencias abiertas, el registro de vecinos y «Mi cuenta». Debajo puedes añadir más enlaces.',
    contact: 'El teléfono y el correo salen de Ajustes. Escribe aquí la dirección y, si quieres, añade enlaces (mapa, horario…).',
    links: '', text: '',
  };
  const colsBox = el('<div class="pie-cols"></div>');
  const drawCols = () => {
    colsBox.innerHTML = '';
    F.cols.forEach((c, i) => {
      const box = el(`<div class="pie-col"><div class="pie-col-head"><strong>${i + 1}. ${esc(c.title || 'Columna sin título')}</strong>
        <button type="button" class="icon-btn" data-l title="Mover a la izquierda" ${i ? '' : 'disabled'}>←</button><button type="button" class="icon-btn" data-r title="Mover a la derecha" ${i < F.cols.length - 1 ? '' : 'disabled'}>→</button><button type="button" class="icon-btn" data-x title="Quitar columna">×</button></div><div class="pie-col-body"></div></div>`);
      const body = box.querySelector('.pie-col-body');
      const head = box.querySelector('.pie-col-head strong');
      body.appendChild(text(c, 'title', 'Título de la columna', { max: 60, onInput: () => { head.textContent = `${i + 1}. ${c.title || 'Columna sin título'}`; } }));
      const kind = field('Qué muestra', `<select>${Object.keys(D.kinds).map((k) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${esc(D.kinds[k])}</option>`).join('')}</select>`);
      kind.querySelector('select').addEventListener('change', (e) => { c.kind = e.target.value; drawCols(); preview(true); });
      body.appendChild(kind);
      if (AUTO[c.kind]) body.appendChild(el(`<p class="pie-auto">${esc(AUTO[c.kind])}</p>`));
      if (c.kind === 'contact' || c.kind === 'text') body.appendChild(text(c, 'text', c.kind === 'contact' ? 'Dirección' : 'Texto', { area: true, rows: c.kind === 'contact' ? 2 : 4, max: 600 }));
      body.appendChild(el(`<p class="small muted" style="margin:4px 0 0">${c.kind === 'links' ? 'Enlaces' : 'Enlaces añadidos'} · el texto y a dónde lleva (elige una página de la lista o pega una dirección)</p>`));
      body.appendChild(linksEditor(c));
      box.querySelector('[data-l]').addEventListener('click', () => { [F.cols[i - 1], F.cols[i]] = [F.cols[i], F.cols[i - 1]]; drawCols(); preview(true); });
      box.querySelector('[data-r]').addEventListener('click', () => { [F.cols[i + 1], F.cols[i]] = [F.cols[i], F.cols[i + 1]]; drawCols(); preview(true); });
      box.querySelector('[data-x]').addEventListener('click', () => { if (confirm(`¿Quitar la columna «${c.title || i + 1}»?`)) { F.cols.splice(i, 1); drawCols(); preview(true); } });
      colsBox.appendChild(box);
    });
    const add = el(`<div class="actions"><button type="button" class="btn btn-sm" ${F.cols.length >= D.maxCols ? 'disabled' : ''}>＋ Añadir columna</button><span class="small muted">${F.cols.length} de ${D.maxCols} columnas (además del logo y el texto)</span></div>`);
    add.querySelector('button').addEventListener('click', () => { F.cols.push({ title: 'Enlaces', kind: 'links', text: '', links: [{ text: '', href: '' }] }); drawCols(); preview(true); const t = colsBox.querySelectorAll('.pie-col'); t[t.length - 1].scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    colsBox.appendChild(add);
  };
  drawCols();

  const align = field('Alineación', '<select><option value="left">A la izquierda</option><option value="center">Centrado</option></select>');
  align.querySelector('select').value = F.align || 'left';
  align.querySelector('select').addEventListener('change', (e) => { F.align = e.target.value; preview(true); });

  root.append(
    card('🏠 Logo y presentación', check(F, 'logo', 'Mostrar el logo y el nombre de la asociación'),
      text(F, 'about', 'Texto de presentación', { area: true, rows: 4, max: 600, ph: 'Quiénes sois en dos líneas' }),
      check(F, 'social', 'Botones de WhatsApp y Facebook (las direcciones están en Portada y opciones)')),
    Object.assign(card('▥ Columnas', colsBox), { className: 'card pie-cols-card' }),
    card('▁ Barra inferior', text(F, 'bottom', 'Texto de la barra inferior', { max: 200, ph: '© {año} ' + 'nombre legal · NIF (automático si lo dejas vacío)', hint: 'Escribe <strong>{año}</strong> y saldrá el año actual.' }),
      check(F, 'legal', 'Enlaces a Aviso legal, Privacidad y Cookies'), check(F, 'cookies', 'Botón «Configurar cookies»')),
    card('🎨 Colores', el('<p class="small muted" style="margin-top:0">Sin color propio se usan los de la marca (Ajustes → Marca).</p>'),
      colorF('bg', 'Fondo', '#17110f'), colorF('fg', 'Texto y enlaces', '#ffffff'), colorF('accent', 'Títulos de columna y enlaces de contacto', '#d4a84f'), align),
  );

  form.addEventListener('submit', (e) => {
    const r = e.submitter && e.submitter.name === 'reset';
    if (r && !confirm(e.submitter.dataset.msg || '¿Restaurar?')) { e.preventDefault(); return; }
    F.cols.forEach((c) => { c.links = c.links.filter((l) => (l.text || '').trim() && (l.href || '').trim()); });
    sync();
  });
  let dirty = false;
  root.addEventListener('input', () => { dirty = true; });
  root.addEventListener('change', () => { dirty = true; });
  form.addEventListener('submit', () => { dirty = false; });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  preview(true);
})();
