'use strict';
// Crea espacios y contenidos de ejemplo para ver el portal funcionando.
// Uso: npm run seed-demo   (no duplica si ya existen)
const { get, run, tx, now } = require('../src/db');
const { hashPassword } = require('../src/auth');
const members = require('../src/members');

const inDays = (d) => new Date(Date.now() + d * 86400_000).toISOString();

function space(slug, type, title, description, color) {
  const ex = get('SELECT id FROM spaces WHERE slug = ?', slug);
  if (ex) return null;
  const r = run(`INSERT INTO spaces (slug, type, title, description, color, status, access, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 'activo', 'publico', ?, ?)`, slug, type, title, description, color, now(), now());
  return Number(r.lastInsertRowid);
}
function item(spaceId, title, summary, body, cfg, extra = {}) {
  const r = run(`INSERT INTO items (space_id, title, summary, body, status, opens_at, closes_at, config, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  spaceId, title, summary, body, extra.status || 'abierto', extra.opens_at || null, extra.closes_at || null, JSON.stringify(cfg), now(), now());
  return Number(r.lastInsertRowid);
}

tx(() => {
  const firmas = space('firmas', 'peticion', 'Recogida de firmas',
    'Iniciativas vecinales que presentaremos ante el Ayuntamiento. Cuantas más firmas, más fuerza tiene la petición.', '#c2410c');
  if (firmas) {
    item(firmas, 'Paso de peatones elevado en la calle principal',
      'Pedimos un paso elevado frente a la parada del bus para reducir la velocidad de los coches.',
      'Cada día cruzan por este punto decenas de niños camino del autobús escolar y los coches pasan a mucha velocidad.\n\nPedimos al Ayuntamiento que instale un paso de peatones elevado y mejore la iluminación de la zona.',
      { goal: 150, require_login: false, require_dni: true, require_address: true, show_signers: true }, { closes_at: inDays(30) });
    item(firmas, 'Más frecuencia del autobús en fin de semana', 'Los sábados y domingos el bus pasa cada dos horas.',
      'Solicitamos al consorcio de transporte que aumente la frecuencia los fines de semana.',
      { goal: 300, require_login: false, require_dni: false, require_address: true, show_signers: true });
  }

  const votos = space('votos', 'votacion', 'Votaciones vecinales',
    'Consultas a los vecinos y vecinas de Can Bonastre. Voto secreto, un voto por vecino validado.', '#1d4ed8');
  if (votos) {
    const v1 = item(votos, '¿Qué uso le damos a la parcela municipal de la plaza?',
      'Consulta sobre la propuesta que la asociación llevará al pleno.',
      'El Ayuntamiento nos ha pedido la opinión del barrio sobre el uso de la parcela. Puedes elegir una opción.',
      { max_choices: 1, results: 'al_cerrar' }, { closes_at: inDays(14) });
    ['Parque infantil', 'Huerto urbano', 'Zona deportiva', 'Aparcamiento'].forEach((l, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', v1, l, i));
    const v2 = item(votos, 'Fecha de la fiesta mayor', 'Elige los fines de semana que prefieras (hasta 2).', '',
      { max_choices: 2, results: 'siempre' }, { closes_at: inDays(7) });
    ['Último fin de semana de junio', 'Primer fin de semana de julio', 'Segundo fin de semana de julio'].forEach((l, i) => run('INSERT INTO options (item_id, label, sort) VALUES (?, ?, ?)', v2, l, i));
  }

  const sug = space('sugerencias', 'sugerencias', 'Buzón de sugerencias',
    'Cuéntale a la junta qué mejorarías del barrio. Leemos todas las sugerencias.', '#7c3aed');
  if (sug) {
    item(sug, 'Buzón de sugerencias', 'Envía tus propuestas, quejas o ideas a la junta.', '', { allow_anonymous: true });
  }

  space('vecinos', 'registro', 'Registro de vecinos',
    'Regístrate como vecino o vecina de Can Bonastre para participar en la vida del barrio.', '#a3141b');
  space('socios', 'socios', 'Hazte socio/a',
    'Con tu cuota anual sostienes la asociación y puedes votar en las consultas vecinales.', '#b8860b');

  if (!get('SELECT id FROM users WHERE email = ?', 'vecina@ejemplo.org')) {
    run(`INSERT INTO users (email, name, password_hash, address, dni, household_size, role, status, created_at)
         VALUES ('vecina@ejemplo.org', 'Marta Vecina Demo', ?, 'Carrer Associació 15', '12345678Z', 3, 'vecino', 'activo', ?)`, hashPassword('vecina1234'), now());
    run(`INSERT INTO users (email, name, password_hash, address, dni, household_size, role, status, created_at)
         VALUES ('nuevo@ejemplo.org', 'Jordi Pendiente Demo', ?, 'Carrer Associació 10', '87654321X', 2, 'vecino', 'pendiente', ?)`, hashPassword('vecino1234'), now());
  }
});

// La vecina de prueba es socia al corriente (pagó en efectivo) para poder votar
(() => {
  const u = get('SELECT * FROM users WHERE email = ?', 'vecina@ejemplo.org');
  if (u && !members.getMember(u.id)) {
    const m = members.upsertPending(u, { consent: members.consentText({ recurring: false, siteName: 'Associació de Veïns Can Bonastre', amountCents: 2500 }), ipHash: null, provider: 'manual' });
    members.applyPayment(m.id, { amountCents: 2500, provider: 'manual', kind: 'manual', note: 'Efectivo (datos de ejemplo)' });
  }
})();

console.log('Datos de ejemplo creados: espacios "firmas", "votos" y "sugerencias".');
console.log('Espacios de alta: "vecinos" y "socios".');
console.log('Vecina de prueba: vecina@ejemplo.org / vecina1234 (validada y socia al corriente)');
console.log('Vecino pendiente: nuevo@ejemplo.org / vecino1234');
// Más vecinos de ejemplo (direcciones reales de Can Bonastre) para ver el mapa con puntos
const geo = require('../src/geo');
const LET = 'TRWAGMYFPDXBNJZSQVHLCKE';
const demo = [
  ['Anna Demo Socia', 'Carrer Associació 11', 4, 'socio'],
  ['Pere Demo Socio', 'Carrer Associació 13', 2, 'socio'],
  ['Núria Demo Socia', 'Carrer Associació 17', 3, 'socio'],
  ['Joan Demo Pendiente', 'Carrer Associació 14', 5, 'pendiente'],
  ['Laura Demo Vecina', 'Carrer Generalitat 5', 2, 'vecino'],
];
demo.forEach(([name, address, people, kind], i) => {
  const email = `demo${i + 1}@ejemplo.org`;
  if (get('SELECT id FROM users WHERE email = ?', email)) return;
  const n = 20000001 + i;
  const r = run(`INSERT INTO users (email, name, password_hash, address, dni, household_size, role, status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, 'vecino', 'activo', ?)`, email, name, hashPassword('demo123456'), address, String(n) + LET[n % 23], people, now());
  const u = get('SELECT * FROM users WHERE id = ?', Number(r.lastInsertRowid));
  if (kind === 'vecino') return;
  const m = members.upsertPending(u, { consent: members.consentText({ recurring: false, siteName: 'Associació de Veïns Can Bonastre', amountCents: 2500 }), ipHash: null, provider: 'manual' });
  if (kind === 'socio') members.applyPayment(m.id, { amountCents: 2500, provider: 'manual', kind: 'manual', note: 'Datos de ejemplo' });
});

(async () => {
  const ids = geo.pendingIds(50);
  let ok = 0;
  for (const id of ids) {
    const r = await geo.geocodeUser(id);
    if (r && r.status === 'ok') ok++;
    await new Promise((res) => setTimeout(res, 300));
  }
  console.log(`Viviendas ubicadas en el mapa: ${ok} de ${ids.length}`);
  process.exit(0);
})();
