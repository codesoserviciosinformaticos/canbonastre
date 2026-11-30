// Panel → Menú y páginas: ordenar y anidar el menú arrastrando, cambiar nombres y visibilidad al momento.
(() => {
  const root = document.querySelector('[data-mm]');
  if (!root) return;
  const csrf = root.dataset.csrf;
  const list = root.querySelector('[data-mm-list]');
  const statusEl = root.querySelector('[data-mm-status]');
  const preview = root.querySelector('[data-preview]');
  let statusTimer = null;
  const status = (t, cls) => {
    statusEl.textContent = t; statusEl.className = 'mm-status ' + (cls || '');
    clearTimeout(statusTimer); if (cls === 'is-ok') statusTimer = setTimeout(() => { statusEl.textContent = ''; }, 2500);
  };
  const postForm = async (url, data) => {
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, ...data }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d.error || 'No se ha podido guardar.');
    return d;
  };
  const roots = () => [...list.children].filter((li) => li.matches('.mm-item'));
  const kidsOf = (li) => { const ol = li.querySelector(':scope > .mm-children'); return ol ? [...ol.children].filter((x) => x.matches('.mm-item')) : []; };

  // Vista previa: como el menú de la web (solo lo visible)
  const drawPreview = () => {
    const vis = (li) => li.querySelector('[data-toggle="in_menu"]').checked && li.querySelector('[data-toggle="published"]').checked;
    preview.innerHTML = '';
    roots().filter(vis).forEach((li) => {
      const s = document.createElement('span');
      s.className = 'mm-pv';
      const kids = kidsOf(li).filter(vis).length;
      s.textContent = li.querySelector('.mm-title').textContent + (kids ? ' ▾' : '');
      preview.appendChild(s);
    });
    // Iconos y botones de nivel
    roots().forEach((li, i) => {
      li.querySelector('[data-indent]').disabled = i === 0 || kidsOf(li).length > 0;
      li.querySelector('[data-outdent]').hidden = true;
      const ico = li.querySelector('.mm-ico'); if (li.dataset.kind === 'page') ico.textContent = kidsOf(li).length ? '▾' : '▤';
      if (!li.querySelector(':scope > .mm-children')) { const ol = document.createElement('ol'); ol.className = 'mm-children'; li.appendChild(ol); }
      kidsOf(li).forEach((k) => { k.querySelector('[data-indent]').hidden = true; k.querySelector('[data-outdent]').hidden = false; const ol = k.querySelector(':scope > .mm-children'); if (ol && !ol.children.length) ol.remove(); });
    });
    roots().forEach((li) => { li.querySelector('[data-indent]').hidden = false; });
  };

  const structure = () => {
    const items = [];
    roots().forEach((li) => { items.push({ id: +li.dataset.id, parent: null }); kidsOf(li).forEach((k) => items.push({ id: +k.dataset.id, parent: +li.dataset.id })); });
    return items;
  };
  let lastSaved = JSON.stringify(structure());
  const saveOrder = async () => {
    const now = JSON.stringify(structure());
    drawPreview();
    if (now === lastSaved) return;
    status('Guardando el orden…');
    try { await postForm('/admin/web/menu/orden', { items: now }); lastSaved = now; status('✓ Menú guardado', 'is-ok'); }
    catch (e) { status(e.message + ' Recarga la página.', 'is-error'); }
  };

  // ---------- Arrastrar y soltar ----------
  let dragged = null;
  const ph = document.createElement('li'); ph.className = 'mm-ph';
  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest('.mm-item');
    if (!li || !e.target.closest('.mm-row')) return;
    dragged = li;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', li.dataset.id);
    requestAnimationFrame(() => li.classList.add('is-dragging'));
  });
  list.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('is-dragging'); dragged = null; ph.remove(); });
  list.addEventListener('dragover', (e) => {
    if (!dragged) return;
    e.preventDefault();
    const row = e.target.closest('.mm-row');
    if (!row) return;
    const li = row.parentElement;
    if (li === dragged || dragged.contains(li)) return;
    const r = row.getBoundingClientRect();
    const isRoot = li.parentElement === list;
    const canNest = isRoot && kidsOf(dragged).length === 0;
    const inside = canNest && e.clientX > r.left + 70 && e.clientY > r.top + r.height * 0.25;
    ph.classList.toggle('is-child', inside);
    if (inside) { let ol = li.querySelector(':scope > .mm-children'); if (!ol) { ol = document.createElement('ol'); ol.className = 'mm-children'; li.appendChild(ol); } ol.prepend(ph); return; }
    // Un apartado con subapartados no puede ir dentro de otro
    if (!isRoot && kidsOf(dragged).length) { const top = li.closest('.mm-list > .mm-item'); if (e.clientY < r.top + r.height / 2) top.before(ph); else top.after(ph); return; }
    if (e.clientY < r.top + r.height / 2) li.before(ph); else li.after(ph);
  });
  list.addEventListener('drop', (e) => {
    if (!dragged || !ph.parentElement) return;
    e.preventDefault();
    ph.replaceWith(dragged);
    dragged.classList.remove('is-dragging');
    dragged = null;
    saveOrder();
  });
  // El asa activa el arrastre (así se puede seleccionar texto y usar los controles)
  list.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.mm-handle, .mm-row');
    if (!h) return;
    const interactive = e.target.closest('a, button, input, label');
    const li = e.target.closest('.mm-item');
    if (li) li.draggable = !interactive;
  });

  // ---------- Botones de cada apartado ----------
  list.addEventListener('click', async (e) => {
    const li = e.target.closest('.mm-item');
    if (!li) return;
    if (e.target.closest('[data-indent]')) {
      const prev = li.previousElementSibling;
      if (!prev || kidsOf(li).length) return;
      let ol = prev.querySelector(':scope > .mm-children'); if (!ol) { ol = document.createElement('ol'); ol.className = 'mm-children'; prev.appendChild(ol); }
      ol.appendChild(li); saveOrder();
    } else if (e.target.closest('[data-outdent]')) {
      const top = li.closest('.mm-list > .mm-item');
      top.after(li); saveOrder();
    } else if (e.target.closest('[data-delete]')) {
      const name = li.querySelector('.mm-title').textContent;
      if (kidsOf(li).length) { alert(`«${name}» tiene subapartados: muévelos o bórralos antes.`); return; }
      const ok = window.cbConfirm ? await window.cbConfirm(`¿Eliminar «${name}»? ${li.dataset.kind === 'page' ? 'Se borra la página y su contenido.' : ''}`) : confirm(`¿Eliminar «${name}»?`);
      if (!ok) return;
      const f = document.querySelector('[data-mm-delete-form]');
      f.action = `/admin/web/${li.dataset.id}/eliminar`; f.submit();
    } else if (e.target.closest('[data-rename]')) {
      const btn = e.target.closest('[data-rename]');
      const input = document.createElement('input');
      input.className = 'mm-rename'; input.value = btn.textContent; input.maxLength = 120;
      btn.replaceWith(input); input.focus(); input.select();
      const done = async (save) => {
        if (!input.isConnected) return;
        const v = input.value.trim();
        input.replaceWith(btn);
        if (!save || v === btn.textContent || v.length < 2) return;
        const old = btn.textContent; btn.textContent = v; drawPreview();
        try { await postForm(`/admin/web/${li.dataset.id}/rapido`, { title: v }); status('✓ Nombre cambiado', 'is-ok'); }
        catch (err) { btn.textContent = old; drawPreview(); status(err.message, 'is-error'); }
      };
      input.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); done(true); } if (k.key === 'Escape') done(false); });
      input.addEventListener('blur', () => done(true));
    }
  });
  list.addEventListener('change', async (e) => {
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    const li = t.closest('.mm-item');
    const key = t.dataset.toggle;
    li.classList.toggle(key === 'in_menu' ? 'is-out' : 'is-hidden', !t.checked);
    drawPreview();
    try { await postForm(`/admin/web/${li.dataset.id}/rapido`, { [key]: t.checked ? '1' : '0' }); status(key === 'in_menu' ? (t.checked ? '✓ Ahora sale en el menú' : '✓ Quitado del menú') : (t.checked ? '✓ Publicada' : '✓ Oculta'), 'is-ok'); }
    catch (err) { t.checked = !t.checked; li.classList.toggle(key === 'in_menu' ? 'is-out' : 'is-hidden', !t.checked); drawPreview(); status(err.message, 'is-error'); }
  });

  // ---------- Formulario «Añadir al menú» ----------
  const add = document.querySelector('[data-mm-add]');
  if (add) {
    const sync = () => {
      const kind = add.querySelector('[name=kind]:checked').value;
      add.querySelectorAll('[data-for-kind]').forEach((x) => { x.hidden = x.dataset.forKind !== kind; });
      add.querySelector('[data-submit-label]').textContent = kind === 'page' ? 'Crear y diseñar la página' : 'Añadir el enlace';
      const sp = add.querySelector('[data-link-special]');
      add.querySelector('[data-link-url]').hidden = sp.value !== 'otra';
    };
    add.addEventListener('change', sync);
    sync();
    document.querySelectorAll('[data-open-add]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); add.closest('.mm-add').scrollIntoView({ behavior: 'smooth', block: 'start' }); add.querySelector('[name=title]').focus({ preventScroll: true }); }));
  }

  drawPreview();
  if (location.hash === '#anadir') { const d = document.querySelector('[data-open-add]'); if (d) setTimeout(() => d.click(), 50); }
  if (location.hash && /^#m\d+$/.test(location.hash)) { const el = document.querySelector(location.hash); if (el) { el.classList.add('is-flash'); el.scrollIntoView({ block: 'center' }); } }
})();
