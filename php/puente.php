<?php
// Funciones comunes del puente PHP → portal Node (las usan index.php e instalar.php).
declare(strict_types=1);

function cfg(): array {
    static $c = null;
    if ($c !== null) return $c;
    $file = dirname(__DIR__) . '/php-config.php';
    $c = is_file($file) ? (array) require $file : [];
    $c += ['app_dir' => '', 'port' => 3000, 'node' => '', 'clave' => '', 'autoarranque' => true];
    $c['app_dir'] = rtrim($c['app_dir'] ?: dirname(__DIR__), '/\\');
    $c['port'] = (int) $c['port'] ?: 3000;
    return $c;
}

function app_dir(): string { return cfg()['app_dir']; }
function data_dir(): string { return app_dir() . '/data'; }
function pid_file(): string { return data_dir() . '/servidor.pid'; }
function log_file(): string { return data_dir() . '/servidor.log'; }

function can_exec(): bool {
    $off = array_map('trim', explode(',', (string) ini_get('disable_functions')));
    return function_exists('proc_open') && !in_array('proc_open', $off, true);
}

/** Ejecuta un comando y devuelve [código, salida]. */
function run_cmd(string $cmd, ?string $cwd = null, int $timeout = 600): array {
    if (!can_exec()) return [127, 'Este hosting no permite ejecutar programas desde PHP (proc_open desactivado).'];
    $env = ['PATH' => node_path_env(), 'HOME' => getenv('HOME') ?: app_dir(), 'LANG' => 'C.UTF-8', 'NODE_ENV' => 'production'];
    $p = proc_open(['/bin/sh', '-c', $cmd . ' 2>&1'], [1 => ['pipe', 'w']], $pipes, $cwd ?? app_dir(), $env);
    if (!is_resource($p)) return [127, 'No se ha podido ejecutar: ' . $cmd];
    stream_set_blocking($pipes[1], false);
    $out = ''; $t0 = time();
    while (true) {
        $out .= (string) stream_get_contents($pipes[1]);
        $st = proc_get_status($p);
        if (!$st['running']) { $out .= (string) stream_get_contents($pipes[1]); break; }
        if (time() - $t0 > $timeout) { proc_terminate($p); $out .= "\n(Tiempo agotado)"; break; }
        usleep(150000);
    }
    fclose($pipes[1]);
    $code = proc_close($p);
    if (isset($st['exitcode']) && $st['exitcode'] >= 0) $code = $st['exitcode'];
    return [$code, $out];
}

/** Ruta del ejecutable de Node: la de la configuración o la primera que funcione. */
function node_bin(): ?string {
    static $found = false;
    if ($found !== false) return $found;
    $cands = array_filter([cfg()['node'], '/usr/local/bin/node', '/usr/bin/node', '/opt/node/bin/node', '/opt/nodejs/bin/node']);
    $home = getenv('HOME') ?: '';
    foreach (glob($home . '/.nvm/versions/node/*/bin/node') ?: [] as $n) $cands[] = $n;
    foreach (glob('/opt/alt/alt-nodejs*/root/usr/bin/node') ?: [] as $n) $cands[] = $n; // CloudLinux
    foreach (glob('/usr/local/nodejs*/bin/node') ?: [] as $n) $cands[] = $n;
    foreach ($cands as $n) if (@is_file($n) && @is_executable($n)) return $found = $n;
    if (can_exec()) {
        [$c, $o] = run_cmd('command -v node', '/');
        $o = trim($o);
        if ($c === 0 && $o !== '') return $found = $o;
    }
    return $found = null;
}

function node_path_env(): string {
    $dirs = ['/usr/local/bin', '/usr/bin', '/bin'];
    $n = cfg()['node'] ?: null;
    if ($n) array_unshift($dirs, dirname($n));
    return implode(':', array_unique($dirs));
}

function node_version(): ?string {
    $n = node_bin();
    if (!$n) return null;
    [$c, $o] = run_cmd(escapeshellarg($n) . ' --version', '/');
    return $c === 0 ? trim($o) : null;
}

function node_ok(?string $v): bool {
    if (!$v || !preg_match('/^v(\d+)\.(\d+)/', $v, $m)) return false;
    return (int) $m[1] > 22 || ((int) $m[1] === 22 && (int) $m[2] >= 13);
}

function port_up(int $wait = 0): bool {
    $end = microtime(true) + $wait;
    do {
        $s = @fsockopen('127.0.0.1', cfg()['port'], $e, $es, 1.0);
        if ($s) { fclose($s); return true; }
        if ($wait) usleep(300000);
    } while (microtime(true) < $end);
    return false;
}

function running_pid(): ?int {
    $pid = is_file(pid_file()) ? (int) trim((string) file_get_contents(pid_file())) : 0;
    if ($pid <= 0) return null;
    if (function_exists('posix_kill')) return @posix_kill($pid, 0) ? $pid : null;
    if (is_dir('/proc')) return is_dir("/proc/$pid") ? $pid : null;
    [$c] = run_cmd('kill -0 ' . $pid, '/');
    return $c === 0 ? $pid : null;
}

/** Arranca el portal en segundo plano (si no estaba ya). Devuelve un mensaje. */
function start_portal(): string {
    if (port_up()) return 'El portal ya estaba en marcha.';
    $n = node_bin();
    if (!$n) return 'No se encuentra Node.js en este servidor.';
    if (!is_file(app_dir() . '/.env')) return 'Falta configurar el portal (paso 2).';
    if (!is_dir(app_dir() . '/node_modules/express')) return 'Faltan las dependencias (paso 1).';
    @mkdir(data_dir(), 0750, true);
    $lock = fopen(data_dir() . '/arranque.lock', 'c');
    if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) return 'Ya se está arrancando.';
    // setsid (si existe) separa el proceso de PHP para que no muera al acabar la visita
    $cmd = 'S=; command -v setsid >/dev/null 2>&1 && S=setsid; nohup $S ' . escapeshellarg($n)
        . ' --env-file-if-exists=.env --disable-warning=ExperimentalWarning src/server.js < /dev/null >> '
        . escapeshellarg(log_file()) . ' 2>&1 & echo $!';
    [$c, $o] = run_cmd($cmd, app_dir(), 15);
    $pid = (int) trim($o);
    if ($pid > 0) file_put_contents(pid_file(), (string) $pid);
    $ok = port_up(12);
    if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
    return $ok ? "Portal en marcha (proceso $pid)." : 'No ha arrancado. Mira el registro de abajo.';
}

function stop_portal(): string {
    $pid = running_pid();
    if (!$pid) { @unlink(pid_file()); return port_up() ? 'Hay algo en el puerto ' . cfg()['port'] . ' que no arrancó este PHP: no lo toco.' : 'No estaba en marcha.'; }
    if (function_exists('posix_kill')) @posix_kill($pid, 15); else run_cmd('kill ' . $pid, '/');
    for ($i = 0; $i < 20 && port_up(); $i++) usleep(250000);
    @unlink(pid_file());
    return "Portal parado (proceso $pid).";
}

function log_tail(int $lines = 40): string {
    if (!is_file(log_file())) return '';
    $all = file(log_file(), FILE_IGNORE_NEW_LINES) ?: [];
    return implode("\n", array_slice($all, -$lines));
}
