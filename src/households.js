'use strict';
/*
 * Viviendas: agrupa las cuentas de personas que viven en la misma casa (p. ej. una pareja que se registra
 * por separado) para que las "personas en la vivienda" se cuenten UNA sola vez.
 *
 * Dos cuentas son de la misma vivienda si:
 *   - tienen la misma referencia catastral completa (20 caracteres), o
 *   - su dirección normalizada coincide ("Carrer de l'Associació, 10" = "C/ Associació 10"), o
 *   - su casa está en el mismo punto del mapa (misma geolocalización del portal o de la parcela),
 * salvo que ambas tengan referencias catastrales completas distintas (pisos distintos de un mismo edificio).
 *
 * Si las personas indicadas no coinciden (una dice 3 y otra 4), se cuenta el número mayor y se avisa a la junta.
 */
const { all } = require('./db');

const STOP = new Set([
  'carrer', 'calle', 'c', 'cl', 'cr', 'crr', 'avinguda', 'avenida', 'av', 'avda', 'passatge', 'pasaje', 'ptge', 'pje', 'pg', 'passeig', 'paseo',
  'placa', 'plaza', 'pl', 'pza', 'cami', 'camino', 'cm', 'rambla', 'ronda', 'travessera', 'travesia',
  'de', 'del', 'dels', 'la', 'el', 'els', 'les', 'los', 'las', 'l', 'd', 'n', 'no', 'num', 'numero', 'nro',
  'urb', 'urbanitzacio', 'urbanizacion', 'can', 'bonastre', 'piera', 'barcelona', 'espana', 'spain', '08784',
]);

function normAddress(a) {
  const t = String(a || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/º|ª/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter((w) => w && !STOP.has(w));
  // Hace falta al menos un nombre de calle y un número para comparar
  return t.length >= 2 && t.some((w) => /\d/.test(w)) && t.some((w) => /[a-z]/.test(w)) ? t.join(' ') : null;
}

const fullRc = (rc) => {
  const r = String(rc || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return r.length === 20 ? r : null;
};

/**
 * @param {Array<{id:number, address?:string, cadastral_ref?:string, lat?:number, lng?:number, household_size?:number}>} users
 * @returns {{ byUser: Map<number, object>, groups: object[], totals: {viviendas:number, personas:number, compartidas:number, discrepancias:number} }}
 */
function group(users) {
  const list = users.filter((u) => u && u.id);
  const parent = new Map(list.map((u) => [u.id, u.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const rcOf = new Map(list.map((u) => [u.id, fullRc(u.cadastral_ref)]));
  // RC distintas en el grupo → no se unen (dos pisos del mismo portal)
  const groupRcs = new Map(list.map((u) => [u.id, new Set(rcOf.get(u.id) ? [rcOf.get(u.id)] : [])]));
  const union = (a, b) => {
    const ra = find(a); const rb = find(b);
    if (ra === rb) return;
    const A = groupRcs.get(ra); const B = groupRcs.get(rb);
    if (A.size && B.size && ![...A].some((r) => B.has(r))) return;
    parent.set(rb, ra);
    for (const r of B) A.add(r);
  };
  const index = (keyFn) => {
    const seen = new Map();
    for (const u of list) {
      const k = keyFn(u);
      if (!k) continue;
      if (seen.has(k)) union(seen.get(k), u.id); else seen.set(k, u.id);
    }
  };
  index((u) => rcOf.get(u.id));
  index((u) => normAddress(u.address));
  index((u) => (u.lat && u.lng ? `${Number(u.lat).toFixed(5)},${Number(u.lng).toFixed(5)}` : null));

  const groupsById = new Map();
  for (const u of list) {
    const r = find(u.id);
    if (!groupsById.has(r)) groupsById.set(r, []);
    groupsById.get(r).push(u);
  }
  const groups = [];
  const byUser = new Map();
  let n = 0;
  for (const members of groupsById.values()) {
    const sizes = members.map((m) => Number(m.household_size) || 0).filter(Boolean);
    const g = {
      id: ++n,
      members,
      size: sizes.length ? Math.max(...sizes) : 0,
      discrepancy: new Set(sizes).size > 1,
      shared: members.length > 1,
    };
    groups.push(g);
    for (const m of members) byUser.set(m.id, g);
  }
  const withAddress = groups.filter((g) => g.members.some((m) => m.address));
  return {
    byUser,
    groups,
    totals: {
      viviendas: withAddress.length,
      personas: withAddress.reduce((a, g) => a + g.size, 0),
      compartidas: withAddress.filter((g) => g.shared).length,
      discrepancias: withAddress.filter((g) => g.discrepancy).length,
    },
  };
}

/** Agrupa todas las cuentas de la base de datos (opcionalmente solo con cierto estado) */
function all_(where = "WHERE address IS NOT NULL AND address != ''") {
  return group(all(`SELECT id, name, email, address, cadastral_ref, lat, lng, household_size, status FROM users ${where}`));
}

module.exports = { group, all: all_, normAddress };
