<?php
// Copia este archivo como php-config.php y rellénalo. php-config.php no se sube a GitHub.
return [
    // Clave para abrir instalar.php (mínimo 12 caracteres). Sin ella el instalador no se abre.
    'clave' => '',

    // Puerto interno donde escucha el portal Node (no se ve desde fuera)
    'port' => 3000,

    // Ruta de Node.js si el instalador no la encuentra sola, p. ej. '/opt/alt/alt-nodejs22/root/usr/bin/node'
    'node' => '',

    // Carpeta del código del portal. Vacío = la misma carpeta que este archivo.
    'app_dir' => '',

    // Si el portal no responde, index.php lo arranca solo en la siguiente visita
    'autoarranque' => true,
];
