// Tablas de datos: ordenar por columna, buscar al vuelo y paginar.
// Uso: <table class="table" data-dt data-dt-sort="0" data-dt-dir="desc" data-dt-key="ster">
//  - <th data-dt-nosort> para columnas que no se ordenan
//  - <th data-dt-type="num|date|text"> para forzar el tipo (si no, se detecta)
//  - <td data-sort="valor"> para ordenar por un valor distinto del texto visible
//  - <tr data-dt-empty> para la fila de "no hay datos"
(function () {
  'use strict';
  var PER = [10, 25, 50, 100, 0];
  var store = {
    get: function (k) { try { return JSON.parse(localStorage.getItem('dt:' + k) || 'null'); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('dt:' + k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  };
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); };
  var DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/;
  var parseNum = function (s) {
    var t = String(s).replace(/[€%\s ]/g, '').replace(/[^\d,.\-]/g, '');
    if (!t || !/\d/.test(t)) return null;
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    var n = parseFloat(t);
    return isNaN(n) ? null : n;
  };
  var parseDate = function (s) {
    var m = String(s).trim().match(DATE);
    if (m) return +m[3] * 10000 + +m[2] * 100 + +m[1];
    m = String(s).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? +m[1] * 10000 + +m[2] * 100 + +m[3] : null;
  };
  var cellVal = function (td) {
    if (!td) return '';
    return td.hasAttribute('data-sort') ? td.getAttribute('data-sort') : td.textContent;
  };

  function init(table) {
    if (table.__dt) return; table.__dt = true;
    var tbody = table.tBodies[0]; if (!tbody) return;
    var heads = table.tHead ? Array.prototype.slice.call(table.tHead.rows[0].cells) : [];
    var all = Array.prototype.slice.call(tbody.rows);
    var empty = all.filter(function (r) { return r.hasAttribute('data-dt-empty'); })[0] || null;
    var rows = all.filter(function (r) { return r !== empty; });
    if (empty && !rows.length) return; // nada que ordenar
    var key = table.getAttribute('data-dt-key') || location.pathname;
    var saved = store.get(key) || {};

    // Tipo de cada columna: forzado o detectado
    var types = heads.map(function (th, i) {
      var t = th.getAttribute('data-dt-type'); if (t) return t;
      var vals = rows.map(function (r) { return String(cellVal(r.cells[i])).trim(); }).filter(function (v) { return v && v !== '—'; });
      if (!vals.length) return 'text';
      if (vals.every(function (v) { return parseDate(v) !== null; })) return 'date';
      if (vals.every(function (v) { return parseNum(v) !== null && /^[\d\s.,€%\- ]+$/.test(v.split('\n')[0].trim()); })) return 'num';
      return 'text';
    });
    var keyOf = function (r, i) {
      var v = cellVal(r.cells[i]);
      if (types[i] === 'num') { var n = parseNum(v); return n === null ? -Infinity : n; }
      if (types[i] === 'date') { var d = parseDate(v); return d === null ? -Infinity : d; }
      return norm(v);
    };
    rows.forEach(function (r, idx) { r.__i = idx; r.__txt = norm(r.textContent); });

    var st = {
      col: saved.col != null ? saved.col : (table.hasAttribute('data-dt-sort') ? +table.getAttribute('data-dt-sort') : -1),
      dir: saved.dir || table.getAttribute('data-dt-dir') || 'asc',
      per: saved.per != null ? saved.per : +(table.getAttribute('data-dt-per') || 25),
      q: '', page: 0
    };
    if (PER.indexOf(st.per) < 0) st.per = 25;

    // Barra superior: búsqueda + filas por página
    var bar = document.createElement('div'); bar.className = 'dt-bar';
    var search = document.createElement('input');
    search.type = 'search'; search.className = 'dt-search'; search.placeholder = 'Buscar en la tabla…'; search.setAttribute('aria-label', 'Buscar en la tabla');
    var perSel = document.createElement('select'); perSel.className = 'dt-per'; perSel.setAttribute('aria-label', 'Filas por página');
    PER.forEach(function (n) { var o = document.createElement('option'); o.value = n; o.textContent = n ? n + ' por página' : 'Todas'; if (n === st.per) o.selected = true; perSel.appendChild(o); });
    var info = document.createElement('span'); info.className = 'dt-info';
    bar.appendChild(search); bar.appendChild(info); bar.appendChild(perSel);
    var wrap = table.closest('.table-wrap') || table;
    wrap.parentNode.insertBefore(bar, wrap);
    var pager = document.createElement('nav'); pager.className = 'dt-pager'; pager.setAttribute('aria-label', 'Páginas');
    wrap.parentNode.insertBefore(pager, wrap.nextSibling);
    var none = document.createElement('tr'); none.className = 'dt-none';
    none.innerHTML = '<td colspan="' + (heads.length || 1) + '">Ninguna fila coincide con la búsqueda.</td>';

    // Cabeceras ordenables
    heads.forEach(function (th, i) {
      if (th.hasAttribute('data-dt-nosort') || !th.textContent.trim()) return;
      th.classList.add('dt-sortable'); th.tabIndex = 0; th.setAttribute('role', 'columnheader');
      th.title = 'Ordenar por ' + th.textContent.trim();
      var go = function () {
        if (st.col === i) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
        else { st.col = i; st.dir = types[i] === 'text' ? 'asc' : 'desc'; }
        st.page = 0; save(); draw();
      };
      th.addEventListener('click', go);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });

    function save() { store.set(key, { col: st.col, dir: st.dir, per: st.per }); }

    function draw() {
      var q = norm(st.q);
      var list = rows.filter(function (r) { return !q || q.split(' ').every(function (w) { return r.__txt.indexOf(w) >= 0; }); });
      if (st.col >= 0 && heads[st.col]) {
        var c = st.col, mul = st.dir === 'asc' ? 1 : -1;
        list.sort(function (a, b) {
          var x = keyOf(a, c), y = keyOf(b, c);
          var r = typeof x === 'string' ? x.localeCompare(y, 'es', { numeric: true }) : (x < y ? -1 : x > y ? 1 : 0);
          return r * mul || a.__i - b.__i;
        });
      } else list.sort(function (a, b) { return a.__i - b.__i; });
      heads.forEach(function (th, i) {
        th.classList.remove('dt-asc', 'dt-desc');
        if (th.classList.contains('dt-sortable')) th.setAttribute('aria-sort', i === st.col ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none');
        if (i === st.col) th.classList.add('dt-' + st.dir);
      });
      var per = st.per || list.length || 1;
      var pages = Math.max(1, Math.ceil(list.length / per));
      if (st.page >= pages) st.page = pages - 1;
      var from = st.page * per, shown = list.slice(from, from + per);
      var frag = document.createDocumentFragment();
      shown.forEach(function (r) { frag.appendChild(r); });
      if (!shown.length) frag.appendChild(none);
      tbody.innerHTML = ''; tbody.appendChild(frag);
      info.textContent = list.length
        ? (list.length > per ? (from + 1) + '–' + (from + shown.length) + ' de ' : '') + list.length + (list.length === 1 ? ' fila' : ' filas') + (q ? ' (de ' + rows.length + ')' : '')
        : '0 filas';
      // Paginador
      pager.innerHTML = '';
      if (pages > 1) {
        var btn = function (label, page, opts) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'dt-pg' + (opts && opts.cur ? ' is-cur' : '');
          b.textContent = label; if (opts && opts.title) b.title = opts.title;
          if (page == null || (opts && opts.cur)) b.disabled = true;
          else b.addEventListener('click', function () { st.page = page; draw(); table.scrollIntoView({ block: 'nearest' }); });
          if (opts && opts.cur) b.setAttribute('aria-current', 'page');
          pager.appendChild(b);
        };
        btn('‹', st.page > 0 ? st.page - 1 : null, { title: 'Anterior' });
        var last = -1;
        for (var p = 0; p < pages; p++) {
          if (p === 0 || p === pages - 1 || Math.abs(p - st.page) <= 1) {
            if (last >= 0 && p - last > 1) { var s = document.createElement('span'); s.className = 'dt-gap'; s.textContent = '…'; pager.appendChild(s); }
            btn(String(p + 1), p, { cur: p === st.page }); last = p;
          }
        }
        btn('›', st.page < pages - 1 ? st.page + 1 : null, { title: 'Siguiente' });
      }
    }

    var t;
    search.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { st.q = search.value; st.page = 0; draw(); }, 120); });
    perSel.addEventListener('change', function () { st.per = +perSel.value; st.page = 0; save(); draw(); });
    draw();
  }

  function boot() { Array.prototype.forEach.call(document.querySelectorAll('table[data-dt]'), init); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.cbDataTables = boot;
})();
