'use strict';
// Utilidades para los formularios (disponibles en todos los hosts)
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { str, rateLimited } = require('../util');
const { buscarPorDireccion } = require('../catastro');

const router = express.Router();

// Buscar la referencia catastral de una dirección. POST con token CSRF (la dirección no viaja en la URL).
router.post('/catastro/buscar', async (req, res, next) => {
  try {
    if (rateLimited('catastro:' + req.ip, 20, 10 * 60_000)) {
      return res.status(429).json({ error: 'Has hecho muchas búsquedas seguidas. Espera unos minutos.' });
    }
    const result = await buscarPorDireccion(str(req.body.address, 200));
    res.json(result);
  } catch (e) { next(e); }
});

// Foto de fachada de la parcela (dato público de la Sede Electrónica del Catastro).
// Se sirve desde el propio portal: el navegador del vecino no contacta con terceros y se guarda en caché.
const PHOTO_DIR = path.join(config.dataDir, 'cache', 'fachadas');
const PHOTO_TTL = 30 * 86400_000;
router.get('/catastro/foto/:rc', async (req, res, next) => {
  try {
    const rc = String(req.params.rc || '').toUpperCase();
    if (!/^[0-9A-Z]{14}$/.test(rc)) return res.sendStatus(404);
    const file = path.join(PHOTO_DIR, rc + '.jpg');
    const send = () => {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      fs.createReadStream(file).pipe(res);
    };
    try {
      if (Date.now() - fs.statSync(file).mtimeMs < PHOTO_TTL) return send();
    } catch { /* no está en caché */ }
    if (rateLimited('catastro-foto:' + req.ip, 40, 10 * 60_000)) return res.sendStatus(429);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12_000);
    let buf;
    try {
      const r = await fetch('https://ovc.catastro.meh.es/OVCServWeb/OVCWcfLibres/OVCFotoFachada.svc/RecuperarFotoFachadaGet?ReferenciaCatastral=' + rc,
        { signal: ctrl.signal, headers: { 'User-Agent': 'PortalVecinalCanBonastre/1.0' } });
      if (!r.ok) return res.sendStatus(404);
      buf = Buffer.from(await r.arrayBuffer());
    } catch {
      return res.sendStatus(404);
    } finally {
      clearTimeout(t);
    }
    // Solo se aceptan JPEG reales (el Catastro devuelve una página de error si no hay foto)
    if (buf.length < 2000 || buf.length > 5 * 1024 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return res.sendStatus(404);
    fs.mkdirSync(PHOTO_DIR, { recursive: true });
    fs.writeFileSync(file, buf);
    send();
  } catch (e) { next(e); }
});

module.exports = router;
