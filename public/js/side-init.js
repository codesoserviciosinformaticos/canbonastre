// Se carga en <head> sin defer: aplica el menú lateral plegado antes de pintar, para que no parpadee.
try { if (localStorage.getItem('cb:side') === 'mini') document.documentElement.classList.add('side-mini'); } catch (e) { /* sin almacenamiento */ }
