<?php
// Tarea programada (cron): si el portal no responde, lo vuelve a arrancar.
//   */5 * * * * php /ruta/vigilar.php >/dev/null 2>&1
// Escrito a propósito sin sintaxis moderna: funciona con cualquier PHP de consola (5.4 en adelante),
// aunque el panel del hosting use una versión antigua para las tareas programadas.
if (PHP_SAPI !== 'cli') { header('HTTP/1.1 404 Not Found'); exit; }

$app = dirname(__FILE__);
$data = $app . '/data';
$settings = array();
if (is_file($data . '/instalar.json')) {
    $j = json_decode(file_get_contents($data . '/instalar.json'), true);
    if (is_array($j)) $settings = $j;
}
$port = !empty($settings['port']) ? (int) $settings['port'] : 3000;

function vig_port_up($port) {
    $s = @fsockopen('127.0.0.1', $port, $e, $es, 1.0);
    if ($s) { fclose($s); return true; }
    return false;
}

if (vig_port_up($port)) exit(0);                       // funcionando: nada que hacer
if (!is_file($data . '/instalado.lock')) exit(0);      // aún no instalado

// Node: el guardado por el asistente, el descargado en .node/ o el del sistema
$node = '';
$cands = array();
if (!empty($settings['node'])) $cands[] = $settings['node'];
$cands[] = $app . '/.node/bin/node';
$cands[] = '/usr/local/bin/node';
$cands[] = '/usr/bin/node';
foreach ($cands as $c) { if (@is_file($c) && @is_executable($c)) { $node = $c; break; } }
if ($node === '') { fwrite(STDERR, date('c') . " No se encuentra Node.js\n"); exit(1); }

// Que no arranquen dos a la vez
$lock = fopen($data . '/arranque.lock', 'c');
if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) exit(0);

$log = $data . '/servidor.log';
$pidFile = $data . '/servidor.pid';
$cmd = 'cd ' . escapeshellarg($app) . ' && S=; command -v setsid >/dev/null 2>&1 && S=setsid; nohup $S '
    . escapeshellarg($node) . ' --env-file-if-exists=.env --disable-warning=ExperimentalWarning src/server.js < /dev/null >> '
    . escapeshellarg($log) . ' 2>&1 & echo $! > ' . escapeshellarg($pidFile);
exec('PATH=' . escapeshellarg(dirname($node) . ':/usr/local/bin:/usr/bin:/bin') . ' /bin/sh -c ' . escapeshellarg($cmd));

for ($i = 0; $i < 40 && !vig_port_up($port); $i++) usleep(300000);
if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
if (vig_port_up($port)) { echo date('c') . " Portal arrancado de nuevo\n"; exit(0); }
fwrite(STDERR, date('c') . " El portal no ha arrancado: mira data/servidor.log\n");
exit(1);
