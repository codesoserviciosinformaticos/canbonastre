'use strict';
/*
 * Búsqueda de la referencia catastral a partir de la dirección.
 *  1. CartoCiudad (IGN) localiza el portal en Can Bonastre y devuelve la parcela catastral (14 caracteres).
 *  2. La Sede Electrónica del Catastro (servicio público OVC) devuelve los inmuebles de esa parcela
 *     con su referencia completa (20 caracteres) y datos públicos: uso, superficie, año, planta y puerta.
 * No se envía ni se recibe ningún dato del titular: solo la dirección.
 */
const geo = require('./geo');

const UA = 'PortalVecinalCanBonastre/1.0 (busqueda de referencia catastral)';

async function fetchText(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!r.ok) console.error(`Catastro/IGN: HTTP ${r.status} en ${new URL(url).host}`);
    return r.ok ? await r.text() : null;
  } catch (e) {
    console.error(`Catastro/IGN: sin respuesta de ${new URL(url).host}: ${e.cause ? e.cause.code || e.cause.message : e.message}`);
    return null;
  } finally {
    clearTimeout(t);
  }
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return m ? m[1].trim() : '';
};

function parseInmueble(block) {
  const rc = ['pc1', 'pc2', 'car', 'cc1', 'cc2'].map((t) => tag(block, t)).join('');
  if (rc.length !== 20) return null;
  const tv = tag(block, 'tv');
  const nv = tag(block, 'nv').replace(/\s*\(C BONASTRE\)/i, '');
  const num = tag(block, 'pnp');
  return {
    rc,
    direccion: tag(block, 'ldt') || [tv, nv, num].filter(Boolean).join(' '),
    uso: tag(block, 'luso'),
    superficie: tag(block, 'sfc'),
    anyo: tag(block, 'ant'),
    escalera: tag(block, 'es'),
    planta: tag(block, 'pt'),
    puerta: tag(block, 'pu'),
  };
}

async function inmueblesDeParcela(rc14) {
  const url = 'https://ovc.catastro.meh.es/ovcservweb/OVCSWLocalizacionRC/OVCCallejero.asmx/Consulta_DNPRC?' +
    new URLSearchParams({ Provincia: '', Municipio: '', RC: rc14 });
  const xml = await fetchText(url);
  if (!xml) return null;
  // Un solo inmueble: <bi>…</bi>. Varios (pisos, locales): lista de <rcdnp>…</rcdnp>
  const blocks = xml.includes('<rcdnp>') ? xml.split('<rcdnp>').slice(1) : xml.split('<bi>').slice(1);
  return blocks.map(parseInmueble).filter(Boolean);
}

async function buscarPorDireccion(address) {
  const clean = String(address || '').replace(/,?\s*(urb\.?\s*)?(can bonastre|piera|08784|barcelona)\b.*$/i, '').trim();
  if (clean.length < 4) return { error: 'Escribe primero la dirección (calle y número).' };
  const url = 'https://www.cartociudad.es/geocoder/api/geocoder/candidates?' + new URLSearchParams({ q: `${clean}, Piera`, limit: '8' });
  const txt = await fetchText(url);
  if (!txt) return { error: 'El servicio del IGN no responde ahora mismo. Inténtalo más tarde o déjala en blanco.' };
  let list = [];
  try { list = JSON.parse(txt); } catch { /* vacío */ }
  const near = (c) => c.lat && c.lng && geo.km(geo.CENTER, c) <= geo.MAX_KM;
  const hit = list.find((c) => c.type === 'portal' && c.refCatastral && /bonastre/i.test(c.address || '') && near(c))
    || list.find((c) => c.type === 'portal' && c.refCatastral && near(c));
  if (!hit) return { error: 'No hemos encontrado esa dirección en Can Bonastre. Revisa la calle y el número, o deja la referencia en blanco.' };
  const inmuebles = await inmueblesDeParcela(hit.refCatastral.slice(0, 14));
  if (!inmuebles) return { error: 'El Catastro no responde ahora mismo. Inténtalo más tarde o déjala en blanco.' };
  if (!inmuebles.length) return { error: 'El Catastro no tiene inmuebles para esa dirección. Puedes dejar la referencia en blanco.' };
  return { encontrada: hit.address, parcela: hit.refCatastral.slice(0, 14), inmuebles: inmuebles.slice(0, 40) };
}

module.exports = { buscarPorDireccion };
