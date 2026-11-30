'use strict';
// Páginas legales, disponibles en todos los hosts
const express = require('express');

const router = express.Router();
const UPDATED = '17 de noviembre de 2026';

router.get('/privacidad', (req, res) => res.render('legal/privacidad', { title: 'Política de privacidad', updated: UPDATED }));
router.get('/cookies', (req, res) => res.render('legal/cookies', { title: 'Política de cookies', updated: UPDATED }));
router.get('/aviso-legal', (req, res) => res.render('legal/aviso-legal', { title: 'Aviso legal' }));

module.exports = router;
