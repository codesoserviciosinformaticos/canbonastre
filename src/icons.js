'use strict';
// Iconos de línea (24×24) para el portal público
const PATHS = {
  inicio: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  votacion: 'M4 13h16v7H4zM8 13V4h8v9M10 8.5l1.5 1.5L14.5 7',
  peticion: 'M4 20h16M6 16L16 6l2 2L8 18H6z',
  sugerencias: 'M4 5h16v11H9l-5 4z M8 9h8M8 12h5',
  registro: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 12 0v1M19 8v6M16 11h6',
  socios: 'M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.5-7 10-7 10z',
  reloj: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  flecha: 'M5 12h14M13 6l6 6-6 6',
  usuario: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21v-1a7 7 0 0 1 16 0v1',
  panel: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
};

function icon(name, size = 20, cls = 'ico') {
  const d = PATHS[name] || PATHS.flecha;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
}

module.exports = { icon };
