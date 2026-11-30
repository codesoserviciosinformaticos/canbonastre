// Editor por bloques en formulario (Panel → Web y secciones → editar sección). Usa window.CBB (bloques-lib.js).
(() => {
  const root = document.querySelector('[data-bb]');
  const dataEl = document.getElementById('bb-data');
  if (!root || !dataEl || !window.CBB) return;
  const { blocks: initial, meta } = JSON.parse(dataEl.textContent);
  const listEl = root.querySelector('[data-bb-list]');
  const jsonEl = document.querySelector('[data-bb-json]');
  const form = root.closest('form');
  const { esc, newBlock, fieldsFor, summaryOf } = window.CBB;
  window.CBB.setCsrf(root.dataset.csrf);
  const blocks = (initial || []).map((b, i, a) => ({ ...b, _closed: a.length > 3 && i > 0 }));
  const save = () => { jsonEl.value = JSON.stringify(blocks.map(({ _closed, ...b }) => b)); };

  const render = () => {
    listEl.innerHTML = '';
    if (!blocks.length) listEl.innerHTML = '<p class="bb-empty">Aún no hay bloques. Añade una <strong>Portada con imagen</strong> o un <strong>Texto</strong>, o abre el <strong>editor visual</strong>.</p>';
    blocks.forEach((b, i) => {
      const card = document.createElement('div');
      card.className = 'bb-block' + (b._closed ? ' is-closed' : '');
      const head = document.createElement('div');
      head.className = 'bb-head';
      head.innerHTML = `<button type="button" class="bb-toggle" title="Abrir o cerrar"><span class="bb-ico">${esc(window.CBB.ICONS[b.type] || '▭')}</span><strong>${esc(meta.types[b.type])}</strong><span class="bb-sum">${esc(summaryOf(b))}</span></button>
        <span class="bb-tools"><button type="button" class="icon-btn" data-up title="Subir" ${i ? '' : 'disabled'}>↑</button><button type="button" class="icon-btn" data-down title="Bajar" ${i < blocks.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="icon-btn" data-dup title="Duplicar">⧉</button><button type="button" class="icon-btn" data-del title="Eliminar">🗑</button></span>`;
      head.querySelector('.bb-toggle').addEventListener('click', () => { b._closed = !b._closed; card.classList.toggle('is-closed', b._closed); });
      head.querySelector('[data-up]').addEventListener('click', () => { [blocks[i - 1], blocks[i]] = [blocks[i], blocks[i - 1]]; render(); });
      head.querySelector('[data-down]').addEventListener('click', () => { [blocks[i + 1], blocks[i]] = [blocks[i], blocks[i + 1]]; render(); });
      head.querySelector('[data-dup]').addEventListener('click', () => { blocks.splice(i + 1, 0, JSON.parse(JSON.stringify(b))); render(); });
      head.querySelector('[data-del]').addEventListener('click', async () => { if (await (window.cbConfirm ? window.cbConfirm('¿Eliminar este bloque?') : Promise.resolve(confirm('¿Eliminar este bloque?')))) { blocks.splice(i, 1); render(); } });
      card.appendChild(head);
      const body = document.createElement('div');
      body.className = 'bb-body';
      if (b.type === 'row') body.innerHTML = '<p class="vx-help">Esta sección con columnas se edita en el <strong>editor visual</strong> (botón «Editor visual» de arriba): ahí arrastras los elementos a cada columna.</p>';
      else fieldsFor(b, body, meta, (kind) => { save(); if (kind === 'rebuild') render(); });
      card.appendChild(body);
      listEl.appendChild(card);
    });
    save();
  };

  root.querySelectorAll('[data-bb-add]').forEach((btn) => btn.addEventListener('click', () => {
    blocks.push(newBlock(btn.dataset.bbAdd));
    render();
    const last = listEl.lastElementChild;
    if (last) last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
  form.addEventListener('submit', save);
  render();
})();
