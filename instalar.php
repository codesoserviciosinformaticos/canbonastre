<?php
// Asistente de instalación del portal (Siguiente → Siguiente → Listo).
// Sube el código a la carpeta web, deja el archivo de datos (datos-….tar.gz) en la misma carpeta
// o en «importar/», y abre https://<tu-dominio>/instalar.php.
// Al terminar se bloquea solo (data/instalado.lock). Para repetirlo, borra ese archivo por FTP.
// Cron opcional:  php /ruta/instalar.php vigilar   (arranca el portal si se ha parado)
declare(strict_types=1);
require __DIR__ . '/php/puente.php';
set_time_limit(120);

if (PHP_SAPI === 'cli') {
    $what = $argv[1] ?? 'vigilar';
    if ($what === 'vigilar') { if (!port_up()) echo date('c') . ' ' . start_portal() . "\n"; exit(0); }
    if ($what === 'arrancar') { echo start_portal() . "\n"; exit(0); }
    if ($what === 'parar') { echo stop_portal() . "\n"; exit(0); }
    fwrite(STDERR, "Uso: php instalar.php [vigilar|arrancar|parar]\n"); exit(1);
}

if (($_GET['js'] ?? '') === 'subida') {
    header('Content-Type: application/javascript; charset=utf-8');
    header('Cache-Control: no-store');
    echo <<<'JS'
// Sube el archivo de datos en trozos de 1 MB (los hostings suelen limitar cada envío a 2 MB)
(function () {
  var form = document.querySelector('form[data-subida]');
  if (!form) return;
  var input = form.querySelector('input[name=archivo]');
  var bar = form.querySelector('[data-progreso]');
  var CH = 1024 * 1024;
  input.addEventListener('change', function () {
    var r = form.querySelector('input[name=datos][value=subir]'); if (r && input.files.length) r.checked = true;
  });
  form.addEventListener('submit', function (ev) {
    var modo = form.querySelector('input[name=datos]:checked');
    if (!modo || modo.value !== 'subir' || !input.files.length || form.dataset.listo) return;
    ev.preventDefault();
    var file = input.files[0];
    if (!/.tar.gz$/i.test(file.name)) { alert('El archivo debe ser el datos-….tar.gz'); return; }
    var id = ''; for (var i = 0; i < 16; i++) id += '0123456789abcdef'[Math.floor(Math.random() * 16)];
    var total = Math.ceil(file.size / CH), n = 0;
    var btn = form.querySelector('button.btn:not(.sec)'); btn.disabled = true;
    bar.hidden = false;
    function next() {
      if (n >= total) {
        form.querySelector('input[name=subido]').value = id;
        input.value = '';
        form.dataset.listo = '1';
        bar.textContent = '✔ Archivo subido. Instalando…';
        form.submit();
        return;
      }
      var x = new XMLHttpRequest();
      x.open('POST', 'instalar.php?paso=2&trozo=' + n + '&total=' + total + '&id=' + id);
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('X-Csrf', form.querySelector('input[name=csrf]').value);
      x.onload = function () {
        if (x.status !== 200) { bar.textContent = '✘ ' + (x.responseText || 'Error al subir'); btn.disabled = false; return; }
        n++; bar.textContent = 'Subiendo… ' + Math.round(n * 100 / total) + ' %'; next();
      };
      x.onerror = function () { bar.textContent = '✘ Se ha cortado la conexión. Vuelve a intentarlo.'; btn.disabled = false; };
      x.send(file.slice(n * CH, Math.min(file.size, (n + 1) * CH)));
    }
    bar.textContent = 'Subiendo… 0 %';
    next();
  });
})();
JS;
    exit;
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
header('X-Frame-Options: DENY');
header('X-Robots-Tag: noindex');
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'");
session_name('instalar_portal');
session_start();
$h = fn($s) => htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
$S = &$_SESSION;
$S += ['csrf' => bin2hex(random_bytes(16))];

$TASK_SH = data_dir() . '/instalar-tarea.sh';
$TASK_LOG = data_dir() . '/instalar-tarea.log';
$TASK_ST = data_dir() . '/instalar-tarea.estado';
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
$host = strtolower(preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? ''));

function data_files(): array {
    $f = array_merge(glob(app_dir() . '/*.tar.gz') ?: [], glob(app_dir() . '/importar/*.tar.gz') ?: [], glob(app_dir() . '/data/exportar/*.tar.gz') ?: []);
    usort($f, fn($a, $b) => filemtime($b) <=> filemtime($a));
    return $f;
}
function go(int $paso): void { header('Location: instalar.php?paso=' . $paso); exit; }

$paso = max(1, min(4, (int) ($_GET['paso'] ?? 1)));
$err = '';

// ---------- Ya instalado ----------
if (is_file(lock_file()) && empty($S['acaba'])) $paso = 0;

// ---------- Subida en trozos ----------
if ($paso === 2 && isset($_GET['trozo']) && $_SERVER['REQUEST_METHOD'] === 'POST') {
    header('Content-Type: text/plain; charset=utf-8');
    $id = (string) ($_GET['id'] ?? '');
    $n = (int) $_GET['trozo'];
    if (!hash_equals($S['csrf'], (string) ($_SERVER['HTTP_X_CSRF'] ?? '')) || !preg_match('/^[a-f0-9]{16}$/', $id)) { http_response_code(403); exit('La página ha caducado: recárgala.'); }
    @mkdir(app_dir() . '/importar', 0750, true);
    $part = app_dir() . "/importar/subida-$id.part";
    if ($n > 0 && (!is_file($part) || ($S['subida'][$id] ?? -1) !== $n - 1)) { http_response_code(409); exit('Falta un trozo anterior: vuelve a intentarlo.'); }
    $in = fopen('php://input', 'rb');
    $out = fopen($part, $n === 0 ? 'wb' : 'ab');
    $bytes = stream_copy_to_stream($in, $out);
    fclose($in); fclose($out);
    if (!$bytes) { http_response_code(400); exit('El trozo ha llegado vacío (límite del hosting).'); }
    if (filesize($part) > 500 * 1048576) { @unlink($part); http_response_code(413); exit('Archivo demasiado grande.'); }
    $S['subida'][$id] = $n;
    exit('ok');
}

// ---------- Formularios ----------
if ($paso && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals($S['csrf'], (string) ($_POST['csrf'] ?? ''))) { $err = 'La página ha caducado, vuelve a intentarlo.'; }
    elseif ($paso === 1 && isset($_POST['node_auto'])) {
        set_time_limit(600);
        [$ok, $txt] = install_node();
        if ($ok) { $S['aviso'] = $txt; go(2); }
        $err = $txt;
    } elseif ($paso === 1) {
        $n = trim((string) ($_POST['node'] ?? ''));
        if ($n !== '') {
            if (node_ok(node_version($n))) { save_cfg(['node' => $n]); go(1); }
            $err = 'En esa ruta no hay Node.js 22.13 o superior.';
        } else go(2);
    } elseif ($paso === 2) {
        $dom = strtolower(trim((string) ($_POST['dominio'] ?? '')));
        $dom = preg_replace('#^https?://|/.*$#', '', $dom);
        $modo = (string) ($_POST['datos'] ?? '');
        $admin = strtolower(trim((string) ($_POST['admin'] ?? '')));
        $file = '';
        // Archivo recién subido por trozos: se guarda ya, así no se pierde aunque falle otro campo
        if ($modo === 'subir' && preg_match('/^[a-f0-9]{16}$/', (string) ($_POST['subido'] ?? ''))) {
            $part = app_dir() . '/importar/subida-' . $_POST['subido'] . '.part';
            $head = is_file($part) ? (string) file_get_contents($part, false, null, 0, 2) : '';
            if ($head !== "\x1f\x8b") { @unlink($part); $err = 'El archivo subido no es un .tar.gz válido.'; }
            else { $ok = app_dir() . '/importar/subido-' . date('Ymd-His') . '.tar.gz'; rename($part, $ok); $modo = basename($ok); }
        }
        if ($err) { /* ya hay error */ }
        elseif (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $dom)) $err = 'Escribe la dirección de la web, por ejemplo new.canbonastre.org.';
        elseif ($modo === 'subir') {
            $u = $_FILES['archivo'] ?? null;
            if (!$u || $u['error'] === UPLOAD_ERR_NO_FILE) $err = 'Elige el archivo de datos, o súbelo por FTP a ' . app_dir() . ' y recarga esta página.';
            elseif ($u['error'] !== UPLOAD_ERR_OK) $err = 'El archivo no se ha podido subir (el hosting admite hasta ' . ini_get('upload_max_filesize') . '). Súbelo por FTP a esta carpeta y recarga.';
            elseif (!preg_match('/\.tar\.gz$/i', (string) $u['name'])) $err = 'El archivo debe ser el datos-….tar.gz.';
            else {
                @mkdir(app_dir() . '/importar', 0750, true);
                $file = app_dir() . '/importar/subido-' . date('Ymd-His') . '.tar.gz';
                move_uploaded_file($u['tmp_name'], $file);
            }
        } elseif ($modo === 'vacia') {
            if (!is_file(data_dir() . '/portal.db') && !filter_var($admin, FILTER_VALIDATE_EMAIL)) $err = 'Para empezar con la base de datos vacía hace falta el correo del administrador.';
        } elseif ($modo === 'mantener') {
            if (!is_file(data_dir() . '/portal.db')) $err = 'No hay ninguna base de datos que mantener.';
        } else {
            foreach (data_files() as $f) if (basename($f) === basename($modo)) $file = $f;
            if (!$file) $err = 'Elige de dónde salen los datos.';
        }
        if (!$err) {
            $S['dominio'] = $dom;
            $S['https'] = !empty($_POST['https']);
            $S['file'] = $file;
            $S['admin'] = $admin;
            unset($S['lanzada']);
            go(3);
        }
    } elseif ($paso === 3 && isset($_POST['reintentar'])) {
        unset($S['lanzada']); @unlink($TASK_ST); go(3);
    }
}

// ---------- Paso 3: lanzar la tarea en segundo plano ----------
if ($paso === 4 && empty($S['acaba'])) go(1);
if ($paso === 3 && empty($S['dominio'])) go(2);
if ($paso === 3 && empty($S['lanzada']) && !node_ok(node_version())) go(1);
if ($paso === 3 && empty($S['lanzada'])) {
    $node = node_bin();
    if (!cfg()['port']) save_cfg(['port' => free_port()]);
    if (!cfg()['node'] && $node) save_cfg(['node' => $node]);
    $nq = escapeshellarg((string) $node);
    $npmCli = dirname((string) $node, 2) . '/lib/node_modules/npm/bin/npm-cli.js';
    $npm = is_file($npmCli) ? $nq . ' ' . escapeshellarg($npmCli) : 'npm';
    $args = ['--dominio=' . $S['dominio'], '--https=' . ($S['https'] ? 's' : 'n'), '--puerto=' . port(), '--auto'];
    if ($S['file']) { $args[] = '--datos=' . $S['file']; $args[] = '--sobrescribir=s'; }
    if ($S['admin']) $args[] = '--admin=' . $S['admin'];
    $q = fn($s) => escapeshellarg((string) $s);
    $sh = "#!/bin/sh\n"
        . "cd " . $q(app_dir()) . "\n"
        . "ST=" . $q($TASK_ST) . "\n"
        . "fallo() { echo; echo \"✘ $1\"; echo FALLO > \"\$ST\"; exit 1; }\n"
        . "echo EN_CURSO > \"\$ST\"\n"
        . "echo '▸ Instalando lo que necesita el portal (puede tardar un par de minutos)…'\n"
        . "$npm install --omit=dev --no-audit --no-fund --loglevel=error || fallo 'No se han podido instalar las dependencias.'\n"
        . "echo '✔ Dependencias instaladas'\n"
        . "if [ -f " . $q(pid_file()) . " ]; then kill \$(cat " . $q(pid_file()) . ") 2>/dev/null; sleep 2; fi\n"
        . "echo '▸ Configurando la web y cargando los datos…'\n"
        . "$nq --disable-warning=ExperimentalWarning scripts/instalar.js " . implode(' ', array_map($q, $args)) . " || fallo 'No se ha podido configurar.'\n"
        . "echo '▸ Arrancando el portal…'\n"
        . start_cmd((string) $node) . "\n"
        . "echo ARRANCADO > \"\$ST\"\n";
    @mkdir(data_dir(), 0750, true);
    file_put_contents($TASK_SH, $sh);
    @unlink($TASK_ST);
    file_put_contents($TASK_LOG, '');
    run_cmd('S=; command -v setsid >/dev/null 2>&1 && S=setsid; nohup $S sh ' . $q($TASK_SH) . ' >> ' . $q($TASK_LOG) . ' 2>&1 < /dev/null &', app_dir(), 10);
    $S['lanzada'] = time();
}

$estado = is_file($TASK_ST) ? trim((string) file_get_contents($TASK_ST)) : 'EN_CURSO';
$tlog = is_file($TASK_LOG) ? (string) file_get_contents($TASK_LOG) : '';
if ($paso === 3 && $estado === 'ARRANCADO') {
    if (port_up(8)) {
        preg_match('/Administrador (\S+) · contraseña provisional: (\S+)/u', $tlog, $m);
        $S['nuevoAdmin'] = $m ? [$m[1], $m[2]] : null;
        $S['acaba'] = true;
        file_put_contents(lock_file(), date('c'));
        @unlink($TASK_SH); @unlink($TASK_LOG); // el registro podía llevar la contraseña provisional
        go(4);
    }
    $estado = 'FALLO';
    $tlog .= "\n✘ El portal no responde tras arrancarlo.\n" . (is_file(log_file()) ? implode("\n", array_slice(file(log_file(), FILE_IGNORE_NEW_LINES) ?: [], -15)) : '');
}
if ($paso === 3 && $estado === 'EN_CURSO' && time() - ($S['lanzada'] ?? time()) > 900) {
    $estado = 'FALLO'; $tlog .= "\n✘ Se ha tardado demasiado.";
}

// ---------- Comprobaciones (paso 1) ----------
$nodeV = node_version();
$checks = [
    ['PHP ' . PHP_VERSION, version_compare(PHP_VERSION, '7.4', '>='), 'Hace falta PHP 7.4 o superior.'],
    ['Permiso para ejecutar programas', can_exec(), 'El hosting tiene desactivado proc_open: pide que lo activen o usa un VPS.'],
    ['cURL de PHP', function_exists('curl_init'), 'Activa la extensión cURL de PHP en el panel del hosting.'],
    ['Node.js ' . ($nodeV ?: 'no encontrado'), node_ok($nodeV), 'Hace falta Node.js 22.13 o superior. Actívalo en el panel del hosting (Node.js / Selector de Node.js) y escribe aquí abajo su ruta si no aparece sola.'],
    ['Código del portal completo', is_file(app_dir() . '/src/server.js') && is_file(app_dir() . '/package.json'), 'Falta código: sube todo el contenido del repositorio a esta carpeta.'],
    ['Se puede escribir en la carpeta', is_writable(app_dir()) || is_writable(data_dir()), 'Da permiso de escritura a esta carpeta (755) desde el FTP o el panel.'],
];
$allOk = !in_array(false, array_column($checks, 1), true);
$files = data_files();
$haveDb = is_file(data_dir() . '/portal.db');
$titles = [1 => 'Comprobación', 2 => 'Web y datos', 3 => 'Instalando', 4 => 'Listo'];
?>
<!doctype html>
<html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<?php if ($paso === 3 && $estado === 'EN_CURSO'): ?><meta http-equiv="refresh" content="3"><?php endif; ?>
<title>Instalar el portal</title>
<style>
  :root { --ac: #a3141b; --ok: #1a7f37; --err: #b42318; --bd: #e4e4e7; --mut: #6b7280; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.55 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #1f2937; background: #f4f4f5; }
  main { max-width: 640px; margin: 0 auto; padding: 28px 16px 60px; }
  h1 { color: var(--ac); font-size: 22px; margin: 0; }
  .steps { display: flex; gap: 6px; margin: 18px 0; padding: 0; list-style: none; }
  .steps li { flex: 1; text-align: center; font-size: 12.5px; color: var(--mut); border-top: 4px solid var(--bd); padding-top: 6px; }
  .steps li.on { color: var(--ac); border-color: var(--ac); font-weight: 700; }
  .steps li.done { color: var(--ok); border-color: var(--ok); }
  .card { background: #fff; border: 1px solid var(--bd); border-radius: 14px; padding: 22px; }
  h2 { margin: 0 0 12px; font-size: 19px; }
  .muted { color: var(--mut); font-size: 13.5px; }
  ul.chk { list-style: none; padding: 0; margin: 0 0 6px; }
  ul.chk li { padding: 7px 0; border-bottom: 1px solid #f1f1f3; }
  ul.chk li b { display: inline-block; width: 22px; }
  .y b { color: var(--ok); } .n b { color: var(--err); }
  .n small { display: block; margin-left: 22px; color: var(--err); }
  label { display: block; font-weight: 600; margin: 14px 0 5px; }
  .opt { display: flex; gap: 10px; align-items: flex-start; font-weight: 400; margin: 8px 0; padding: 10px 12px; border: 1px solid var(--bd); border-radius: 10px; cursor: pointer; }
  .opt:has(input:checked) { border-color: var(--ac); background: #fdf3f3; }
  .opt input { margin-top: 4px; }
  input[type=text], input[type=email] { width: 100%; padding: 10px 11px; border: 1px solid #d4d4d8; border-radius: 9px; font: inherit; }
  .nav { display: flex; justify-content: space-between; align-items: center; margin-top: 20px; }
  .btn { background: var(--ac); color: #fff; border: 0; border-radius: 9px; padding: 11px 22px; font: inherit; font-weight: 700; cursor: pointer; text-decoration: none; display: inline-block; }
  .btn[disabled] { opacity: .45; cursor: not-allowed; }
  .btn.sec { background: #fff; color: #1f2937; border: 1px solid #d4d4d8; }
  .err { background: #fdecea; color: #7f1d1d; padding: 10px 12px; border-radius: 9px; margin-bottom: 12px; }
  pre { background: #111827; color: #e5e7eb; padding: 12px; border-radius: 9px; max-height: 300px; overflow: auto; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; }
  .spin { display: inline-block; width: 16px; height: 16px; border: 3px solid #f3c7c9; border-top-color: var(--ac); border-radius: 50%; animation: s 1s linear infinite; vertical-align: -3px; margin-right: 8px; }
  @keyframes s { to { transform: rotate(360deg); } }
  .big { font-size: 46px; line-height: 1; margin-bottom: 8px; }
  .pw { font: 600 17px ui-monospace, Menlo, Consolas, monospace; background: #fff7e6; padding: 8px 10px; border-radius: 8px; display: inline-block; }
</style></head>
<body><main>
<h1>Instalar el portal · AAVV Can Bonastre</h1>
<?php if ($paso): ?>
<ol class="steps"><?php foreach ($titles as $i => $t): ?><li class="<?= $i === $paso ? 'on' : ($i < $paso ? 'done' : '') ?>"><?= $i ?>. <?= $h($t) ?></li><?php endforeach; ?></ol>
<?php endif; ?>
<div class="card">
<?php if ($err): ?><div class="err"><?= $h($err) ?></div><?php endif; ?>
<?php if (!empty($S['aviso'])): ?><div class="err" style="background:#e8f5ec;color:#14532d">✔ <?= $h($S['aviso']) ?></div><?php unset($S['aviso']); endif; ?>

<?php if ($paso === 0): ?>
  <div class="big">✅</div><h2>El portal ya está instalado</h2>
  <p><a class="btn" href="/">Ir a la web</a></p>
  <p class="muted">Este asistente queda bloqueado. Para volver a usarlo (cambiar de dominio, cargar otros datos…) borra por FTP el archivo <code>data/instalado.lock</code>.</p>

<?php elseif ($paso === 1): ?>
  <h2>Comprobamos el servidor</h2>
  <ul class="chk"><?php foreach ($checks as [$t, $ok, $fix]): ?>
    <li class="<?= $ok ? 'y' : 'n' ?>"><b><?= $ok ? '✔' : '✘' ?></b><?= $h($t) ?><?php if (!$ok): ?><small><?= $h($fix) ?></small><?php endif; ?></li>
  <?php endforeach; ?></ul>
  <form method="post"><input type="hidden" name="csrf" value="<?= $h($S['csrf']) ?>">
  <?php $nodeOnly = !node_ok($nodeV) && count(array_filter(array_column($checks, 1))) === count($checks) - 1; ?>
  <?php if ($nodeOnly): ?>
    <div class="opt" style="display:block;cursor:default;border-color:var(--ac);background:#fdf3f3;margin-top:14px">
      <strong>Este hosting no trae Node.js, pero se puede descargar aquí mismo.</strong><br>
      <span class="muted">Se baja la versión oficial de nodejs.org (unos 30 MB) dentro de la carpeta de la web. No cambia nada más del servidor. Tarda uno o dos minutos.</span><br>
      <button class="btn" name="node_auto" value="1" style="margin-top:10px">Descargar Node.js e ir al siguiente paso</button>
    </div>
    <details style="margin-top:12px"><summary class="muted">Ya tengo Node.js en otra ruta</summary>
    <input type="text" id="node" name="node" placeholder="/opt/alt/alt-nodejs22/root/usr/bin/node" style="margin-top:8px"></details>
  <?php elseif (!node_ok($nodeV)): ?>
    <label for="node">Ruta de Node.js <span class="muted">(si el panel del hosting te la indica)</span></label>
    <input type="text" id="node" name="node" placeholder="/opt/alt/alt-nodejs22/root/usr/bin/node">
  <?php endif; ?>
  <div class="nav"><span></span>
    <?php if ($allOk): ?><button class="btn">Siguiente →</button>
    <?php elseif ($nodeOnly): ?><button class="btn sec">Comprobar otra vez</button>
    <?php elseif (!node_ok($nodeV)): ?><button class="btn">Comprobar otra vez</button>
    <?php else: ?><a class="btn sec" href="instalar.php">Comprobar otra vez</a><?php endif; ?>
  </div></form>

<?php elseif ($paso === 2): ?>
  <h2>La web y sus datos</h2>
  <form method="post" enctype="multipart/form-data" data-subida><input type="hidden" name="csrf" value="<?= $h($S['csrf']) ?>"><input type="hidden" name="subido" value="">
  <label for="dominio">Dirección de la web</label>
  <input type="text" id="dominio" name="dominio" value="<?= $h($S['dominio'] ?? $host) ?>" required>
  <label class="opt" style="border:0;padding:4px 0"><input type="checkbox" name="https" value="1" <?= ($S['https'] ?? $https) ? 'checked' : '' ?>> Se entra con https://</label>

  <label>¿Con qué datos empieza?</label>
  <?php $first = true; foreach ($files as $f): ?>
    <label class="opt"><input type="radio" name="datos" value="<?= $h(basename($f)) ?>" <?= $first ? 'checked' : '' ?>>
      <span><strong>Datos actuales</strong> · <?= $h(basename($f)) ?><br><span class="muted"><?= round(filesize($f) / 1048576, 1) ?> MB · <?= date('d/m/Y H:i', filemtime($f)) ?> · vecinos, socios, colonias, web, imágenes y justificantes</span></span></label>
  <?php $first = false; endforeach; ?>
  <label class="opt"><input type="radio" name="datos" value="subir" <?= $files ? '' : 'checked' ?>>
    <span><strong>Subir el archivo de datos</strong> <span class="muted">(el datos-….tar.gz; se sube por partes, da igual lo que pese)</span><br><input type="file" name="archivo" accept=".gz"><br><strong data-progreso hidden style="color:var(--ac)"></strong>
    <span class="muted">También puedes subirlo por FTP a <code><?= $h(app_dir()) ?></code> y recargar.</span></span></label>
  <?php if ($haveDb): ?>
    <label class="opt"><input type="radio" name="datos" value="mantener"><span><strong>Mantener los datos que ya hay aquí</strong><br><span class="muted">Solo cambia la dirección o reinstala.</span></span></label>
  <?php endif; ?>
  <label class="opt"><input type="radio" name="datos" value="vacia"><span><strong>Empezar vacía</strong><br>
    <span class="muted">Correo del administrador:</span><input type="email" name="admin" placeholder="junta@canbonastre.org"></span></label>

  <div class="nav"><a class="btn sec" href="instalar.php?paso=1">← Atrás</a><button class="btn">Instalar →</button></div>
  </form>

<?php elseif ($paso === 3): ?>
  <?php if ($estado === 'FALLO'): ?>
    <h2>Algo ha fallado</h2>
    <pre><?= $h($tlog) ?></pre>
    <form method="post"><input type="hidden" name="csrf" value="<?= $h($S['csrf']) ?>">
    <div class="nav"><a class="btn sec" href="instalar.php?paso=2">← Atrás</a><button class="btn" name="reintentar" value="1">Reintentar</button></div></form>
  <?php else: ?>
    <h2><span class="spin"></span>Instalando…</h2>
    <p class="muted">No cierres esta página: se actualiza sola y pasa al final cuando acabe.</p>
    <pre><?= $h(trim($tlog) ?: '▸ Empezando…') ?></pre>
  <?php endif; ?>

<?php elseif ($paso === 4): $na = $S['nuevoAdmin'] ?? null; $url = ($S['https'] ? 'https://' : 'http://') . $S['dominio']; ?>
  <div class="big">🎉</div><h2>¡Listo! La web ya funciona</h2>
  <p><a class="btn" href="<?= $h($url) ?>/" target="_blank" rel="noopener">Abrir la web</a> &nbsp; <a class="btn sec" href="<?= $h($url) ?>/admin" target="_blank" rel="noopener">Panel de administración</a></p>
  <?php if ($na): ?>
    <p>Administrador <strong><?= $h($na[0]) ?></strong> · contraseña provisional:<br><span class="pw"><?= $h($na[1]) ?></span><br><span class="muted">Apúntala ahora: no se vuelve a mostrar. Cámbiala al entrar.</span></p>
  <?php else: ?>
    <p class="muted">Los administradores entran con su correo y contraseña de siempre.</p>
  <?php endif; ?>
  <?php
    // PHP de consola: en Plesk está en /opt/plesk/php/X.Y/bin/php; si no, el «php» del sistema
    $phpCli = '/opt/plesk/php/' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . '/bin/php';
    if (!@is_file($phpCli)) $phpCli = (PHP_SAPI === 'cli' && PHP_BINARY) ? PHP_BINARY : 'php';
    $vig = __DIR__ . '/vigilar.php';
    $cron = '*/5 * * * * ' . $phpCli . ' ' . $vig . ' >/dev/null 2>&1';
  ?>
  <p class="muted">Recomendado: una tarea programada (cron) que cada 5 minutos vuelva a poner el portal en marcha si el hosting lo ha parado:</p>
  <pre style="background:#f4f4f5;color:#111;user-select:all"><?= $h($cron) ?></pre>
  <p class="muted">En Plesk: <em>Tareas programadas → Añadir tarea → Ejecutar un script PHP</em>, ruta <code><?= $h($vig) ?></code>, sin argumentos, frecuencia <em>Cron</em> <code>*/5 * * * *</code>.</p>
  <p class="muted">Este asistente ya queda bloqueado.</p>
  <?php $S = []; session_destroy(); ?>
<?php endif; ?>
</div>
</main><?php if ($paso === 2): ?><script src="instalar.php?js=subida"></script><?php endif; ?></body></html>
