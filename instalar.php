<?php
// Instalador web del portal para hostings con PHP.
//   Navegador:  https://new.canbonastre.org/instalar.php   (pide la clave de php-config.php)
//   Cron:       php /ruta/instalar.php vigilar             (lo arranca si se ha caído; cada 5 minutos)
// Pasos: 1) dependencias (npm install)  2) configuración + datos (scripts/instalar.js)  3) arrancar.
declare(strict_types=1);
require __DIR__ . '/php/puente.php';
set_time_limit(900);

// ---------- Modo cron ----------
if (PHP_SAPI === 'cli') {
    $what = $argv[1] ?? 'vigilar';
    if ($what === 'vigilar') { if (!port_up()) echo date('c') . ' ' . start_portal() . "\n"; exit(0); }
    if ($what === 'parar') { echo stop_portal() . "\n"; exit(0); }
    if ($what === 'arrancar') { echo start_portal() . "\n"; exit(0); }
    fwrite(STDERR, "Uso: php instalar.php [vigilar|arrancar|parar]\n"); exit(1);
}

header('Content-Type: text/html; charset=utf-8');
header('X-Frame-Options: DENY');
header('Cache-Control: no-store');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'");
header('X-Robots-Tag: noindex');
$h = fn($s) => htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');

// ---------- Acceso con clave ----------
$clave = (string) cfg()['clave'];
$configOk = is_file(__DIR__ . '/php-config.php') && strlen($clave) >= 12;
session_name('instalar_portal');
session_set_cookie_params(['httponly' => true, 'samesite' => 'Strict', 'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off']);
session_start();
$msg = []; $out = '';

if ($configOk && isset($_POST['clave'])) {
    usleep(random_int(400000, 900000)); // frena los intentos a ciegas
    if (hash_equals($clave, (string) $_POST['clave'])) {
        session_regenerate_id(true);
        $_SESSION['ok'] = true;
        $_SESSION['csrf'] = bin2hex(random_bytes(16));
    } else {
        $msg[] = ['err', 'Clave incorrecta.'];
    }
}
if (isset($_POST['salir'])) { $_SESSION = []; session_destroy(); header('Location: instalar.php'); exit; }
$in = $configOk && !empty($_SESSION['ok']);

// ---------- Acciones ----------
if ($in && $_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['accion'])) {
    if (!hash_equals($_SESSION['csrf'] ?? '', (string) ($_POST['csrf'] ?? ''))) {
        $msg[] = ['err', 'La sesión ha caducado. Vuelve a intentarlo.'];
    } else {
        $node = node_bin();
        $nq = $node ? escapeshellarg($node) : 'node';
        switch ($_POST['accion']) {
            case 'dependencias':
                $npmCli = $node ? dirname($node, 2) . '/lib/node_modules/npm/bin/npm-cli.js' : '';
                $npm = is_file($npmCli) ? $nq . ' ' . escapeshellarg($npmCli) : 'npm';
                [$c, $out] = run_cmd($npm . ' install --omit=dev --no-audit --no-fund', app_dir(), 600);
                $msg[] = [$c === 0 ? 'ok' : 'err', $c === 0 ? 'Dependencias instaladas.' : 'npm install ha fallado (abajo el detalle).'];
                break;

            case 'configurar':
                $dominio = strtolower(trim((string) ($_POST['dominio'] ?? '')));
                $dominio = preg_replace('#^https?://|/.*$#', '', $dominio);
                if (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $dominio)) { $msg[] = ['err', 'Dirección web no válida.']; break; }
                $datos = '';
                $imp = app_dir() . '/importar';
                if (!empty($_FILES['archivo']['tmp_name']) && $_FILES['archivo']['error'] === UPLOAD_ERR_OK) {
                    if (!preg_match('/\.tar\.gz$/i', (string) $_FILES['archivo']['name'])) { $msg[] = ['err', 'El archivo debe ser el .tar.gz de «npm run exportar-datos».']; break; }
                    @mkdir($imp, 0750, true);
                    $datos = $imp . '/subido-' . date('Ymd-His') . '.tar.gz';
                    move_uploaded_file($_FILES['archivo']['tmp_name'], $datos);
                } elseif (!empty($_FILES['archivo']['name']) && ($_FILES['archivo']['error'] ?? 0) !== UPLOAD_ERR_NO_FILE) {
                    $msg[] = ['err', 'No se ha podido subir el archivo (límite del hosting: ' . ini_get('upload_max_filesize') . '). Súbelo por FTP a la carpeta «importar».']; break;
                } elseif (!empty($_POST['existente'])) {
                    $sel = basename((string) $_POST['existente']);
                    if (is_file("$imp/$sel")) $datos = "$imp/$sel";
                }
                $args = ['--dominio=' . $dominio, '--puerto=' . cfg()['port'], '--https=' . (!empty($_POST['https']) ? 's' : 'n'), '--auto'];
                if ($datos) { $args[] = '--datos=' . $datos; $args[] = '--sobrescribir=' . (!empty($_POST['sobrescribir']) ? 's' : 'n'); }
                if (!empty($_POST['admin'])) $args[] = '--admin=' . trim((string) $_POST['admin']);
                $was = port_up();
                if ($was && $datos) stop_portal(); // la base de datos no se cambia con el portal funcionando
                [$c, $out] = run_cmd($nq . ' --disable-warning=ExperimentalWarning scripts/instalar.js ' . implode(' ', array_map('escapeshellarg', $args)), app_dir(), 300);
                $msg[] = [$c === 0 ? 'ok' : 'err', $c === 0 ? 'Configuración guardada.' : 'La configuración ha fallado (abajo el detalle).'];
                if ($c === 0) { if ($was) { stop_portal(); } $msg[] = ['ok', start_portal()]; }
                break;

            case 'arrancar': $msg[] = ['ok', start_portal()]; break;
            case 'reiniciar': $msg[] = ['ok', stop_portal()]; $msg[] = ['ok', start_portal()]; break;
            case 'parar': $msg[] = ['ok', stop_portal()]; break;
        }
    }
}

// ---------- Diagnóstico ----------
$nodeV = node_version();
$checks = [
    ['PHP ' . PHP_VERSION, version_compare(PHP_VERSION, '7.4', '>=')],
    ['Ejecutar programas (proc_open)', can_exec()],
    ['cURL de PHP (para pasar las visitas al portal)', function_exists('curl_init')],
    ['Node.js ' . ($nodeV ?: 'no encontrado') . ' (hace falta 22.13 o más)' . (node_bin() ? ' · ' . node_bin() : ''), node_ok($nodeV)],
    ['Código del portal en ' . app_dir(), is_file(app_dir() . '/src/server.js')],
    ['Carpeta de datos con permiso de escritura', is_dir(data_dir()) ? is_writable(data_dir()) : is_writable(app_dir())],
    ['Dependencias instaladas (node_modules)', is_dir(app_dir() . '/node_modules/express')],
    ['Configuración (.env)', is_file(app_dir() . '/.env')],
    ['Base de datos (data/portal.db)', is_file(data_dir() . '/portal.db')],
    ['Portal respondiendo en el puerto ' . cfg()['port'], port_up()],
];
$imports = glob(app_dir() . '/importar/*.tar.gz') ?: [];
rsort($imports);
$env = is_file(app_dir() . '/.env') ? (string) file_get_contents(app_dir() . '/.env') : '';
$curDomain = preg_match('/^BASE_DOMAIN=(.+)$/m', $env, $m) ? trim($m[1]) : preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? '');
?>
<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Instalar el portal</title>
<style>
  :root { --ac: #a3141b; --ok: #1a7f37; --err: #b42318; --bd: #e4e4e7; --mut: #6b7280; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #1f2937; background: #f6f6f7; }
  main { max-width: 760px; margin: 0 auto; padding: 24px 16px 60px; }
  h1 { color: var(--ac); font-size: 24px; margin: 0 0 4px; }
  h2 { font-size: 17px; margin: 0 0 10px; }
  .card { background: #fff; border: 1px solid var(--bd); border-radius: 12px; padding: 18px; margin: 16px 0; }
  .muted { color: var(--mut); font-size: 13px; }
  ul.chk { list-style: none; padding: 0; margin: 0; }
  ul.chk li { padding: 5px 0; border-bottom: 1px solid #f1f1f3; }
  ul.chk li::before { display: inline-block; width: 22px; font-weight: 700; }
  ul.chk li.y::before { content: "✔"; color: var(--ok); }
  ul.chk li.n::before { content: "✘"; color: var(--err); }
  label { display: block; font-weight: 600; margin: 10px 0 4px; }
  label.inl { display: flex; gap: 8px; align-items: center; font-weight: 400; }
  input[type=text], input[type=email], input[type=password], select { width: 100%; padding: 9px 10px; border: 1px solid #d4d4d8; border-radius: 8px; font: inherit; }
  button { background: var(--ac); color: #fff; border: 0; border-radius: 8px; padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer; margin-top: 12px; }
  button.sec { background: #fff; color: #1f2937; border: 1px solid #d4d4d8; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .msg { padding: 10px 12px; border-radius: 8px; margin: 8px 0; }
  .msg.ok { background: #e8f5ec; color: #14532d; } .msg.err { background: #fdecea; color: #7f1d1d; }
  pre { background: #111827; color: #e5e7eb; padding: 12px; border-radius: 8px; overflow: auto; max-height: 340px; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
  .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
</style>
</head>
<body><main>
<div class="top"><div><h1>Instalar el portal</h1><div class="muted">AAVV Can Bonastre · puente PHP → Node</div></div>
<?php if ($in): ?><form method="post"><button class="sec" name="salir" value="1">Salir</button></form><?php endif; ?></div>

<?php foreach ($msg as [$t, $s]): ?><div class="msg <?= $h($t) ?>"><?= $h($s) ?></div><?php endforeach; ?>

<?php if (!$configOk): ?>
  <div class="card"><h2>Falta la configuración</h2>
  <p>Copia <code>php-config.example.php</code> como <code>php-config.php</code> (por FTP o el administrador de archivos del hosting) y pon una <strong>clave de al menos 12 caracteres</strong>. Después recarga esta página.</p></div>
<?php elseif (!$in): ?>
  <form class="card" method="post"><h2>Entrar</h2>
  <label for="clave">Clave de instalación <span class="muted">(la de php-config.php)</span></label>
  <input type="password" id="clave" name="clave" autocomplete="current-password" required autofocus>
  <button>Entrar</button></form>
<?php else: $csrf = $h($_SESSION['csrf']); ?>

  <div class="card"><h2>Comprobación del servidor</h2>
  <ul class="chk"><?php foreach ($checks as [$t, $ok]): ?><li class="<?= $ok ? 'y' : 'n' ?>"><?= $h($t) ?></li><?php endforeach; ?></ul>
  <?php if (!node_ok($nodeV)): ?><p class="msg err">Este hosting no tiene Node.js 22.13 o superior a la vista. Si el panel del hosting permite elegir la versión de Node.js, actívala y pon su ruta en <code>php-config.php</code> («node»). Si no lo permite, el portal necesita un hosting con Node.js o un VPS.</p><?php endif; ?>
  </div>

  <form class="card" method="post"><h2>1 · Dependencias</h2>
  <p class="muted">Descarga lo que el portal necesita (express, ejs, leaflet). Solo hace falta la primera vez y al actualizar el código.</p>
  <input type="hidden" name="csrf" value="<?= $csrf ?>"><button name="accion" value="dependencias">Instalar dependencias</button></form>

  <form class="card" method="post" enctype="multipart/form-data"><h2>2 · Configuración y datos</h2>
  <input type="hidden" name="csrf" value="<?= $csrf ?>">
  <label for="dominio">Dirección web</label>
  <input type="text" id="dominio" name="dominio" value="<?= $h($curDomain) ?>" placeholder="new.canbonastre.org" required>
  <label class="inl"><input type="checkbox" name="https" value="1" checked> Se entra por HTTPS</label>
  <label for="archivo">Datos exportados <span class="muted">(el .tar.gz de «npm run exportar-datos»; máx. <?= $h(ini_get('upload_max_filesize')) ?> por aquí)</span></label>
  <input type="file" id="archivo" name="archivo" accept=".gz,application/gzip">
  <?php if ($imports): ?>
    <label for="existente">…o uno ya subido por FTP a la carpeta «importar»</label>
    <select id="existente" name="existente"><option value="">— ninguno —</option>
    <?php foreach ($imports as $f): ?><option><?= $h(basename($f)) ?></option><?php endforeach; ?></select>
  <?php else: ?><p class="muted">Si el archivo es grande, súbelo por FTP a <code><?= $h(app_dir()) ?>/importar/</code> y recarga.</p><?php endif; ?>
  <label class="inl"><input type="checkbox" name="sobrescribir" value="1"> Reemplazar la base de datos si ya hay una (se guarda copia)</label>
  <label for="admin">Correo del administrador <span class="muted">(solo si la base de datos es nueva y no tiene ninguno)</span></label>
  <input type="email" id="admin" name="admin" placeholder="junta@canbonastre.org">
  <button name="accion" value="configurar">Guardar y arrancar</button>
  <p class="muted">Sin datos exportados se conserva la base de datos que haya (o se crea una vacía). Para cambiar más adelante a canbonastre.org basta con cambiar aquí la dirección.</p>
  </form>

  <form class="card" method="post"><h2>3 · Portal</h2>
  <p><?= port_up() ? '🟢 Funcionando' . (running_pid() ? ' (proceso ' . running_pid() . ')' : '') : '🔴 Parado' ?> · puerto <?= (int) cfg()['port'] ?></p>
  <input type="hidden" name="csrf" value="<?= $csrf ?>">
  <div class="row"><button name="accion" value="arrancar">Arrancar</button><button class="sec" name="accion" value="reiniciar">Reiniciar</button><button class="sec" name="accion" value="parar">Parar</button></div>
  <p class="muted">Para que se levante solo si el hosting lo para, añade una tarea cron cada 5 minutos:<br><code><?= $h((PHP_BINARY ?: 'php') . ' ' . __FILE__ . ' vigilar') ?></code></p>
  </form>

  <?php if ($out !== ''): ?><div class="card"><h2>Resultado</h2><pre><?= $h($out) ?></pre></div><?php endif; ?>
  <?php $lt = log_tail(); if ($lt !== ''): ?><div class="card"><h2>Registro del portal</h2><pre><?= $h($lt) ?></pre></div><?php endif; ?>
<?php endif; ?>
</main></body></html>
