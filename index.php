<?php
// Puente para hostings con PHP: reenvía cada visita al portal Node (127.0.0.1:<puerto>)
// y devuelve su respuesta tal cual. Si el portal no está en marcha, lo arranca.
// Si aún no está instalado, manda al asistente /instalar.php.
declare(strict_types=1);
require __DIR__ . '/php/puente.php';
set_time_limit(120);
ignore_user_abort(true);

if (!is_file(lock_file())) { header('Location: /instalar.php', true, 302); exit; }
$port = port();
restart_if_new_code();                                     // código subido después de arrancar → reinicio
if (!port_up() && cfg()['autoarranque']) start_portal();
if (!port_up()) {
    http_response_code(503);
    header('Retry-After: 30');
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>En mantenimiento</title>'
       . '<body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 16px;text-align:center;color:#333">'
       . '<h1 style="color:#a3141b">AAVV Can Bonastre</h1><p>La web se está poniendo en marcha. Vuelve a intentarlo en un momento.</p>';
    exit;
}

$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https'
    || ($_SERVER['SERVER_PORT'] ?? '') === '443';
$host = $_SERVER['HTTP_HOST'] ?? 'localhost';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$ctype = $_SERVER['CONTENT_TYPE'] ?? '';
$multipart = stripos($ctype, 'multipart/form-data') === 0;

// Cabeceras de la petición
$skip = ['host', 'connection', 'content-length', 'expect', 'transfer-encoding', 'accept-encoding', 'keep-alive', 'upgrade',
    'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'];
$headers = [];
$in = function_exists('getallheaders') ? getallheaders() : [];
if (!$in) foreach ($_SERVER as $k => $v) {
    if (strpos($k, 'HTTP_') === 0) $in[str_replace(' ', '-', ucwords(strtolower(str_replace('_', ' ', substr($k, 5)))))] = $v;
    elseif ($k === 'CONTENT_TYPE') $in['Content-Type'] = $v;
}
foreach ($in as $k => $v) {
    $lk = strtolower((string) $k);
    if (in_array($lk, $skip, true) || ($multipart && $lk === 'content-type')) continue;
    $headers[] = "$k: $v";
}
$headers[] = 'Host: ' . $host;
$headers[] = 'X-Forwarded-Host: ' . $host;
$headers[] = 'X-Forwarded-Proto: ' . ($https ? 'https' : 'http');
$headers[] = 'X-Forwarded-For: ' . ($_SERVER['REMOTE_ADDR'] ?? '');
$headers[] = 'Expect:';

// Cuerpo: PHP ya ha leído los formularios con archivos, así que se reconstruyen tal cual
$body = null;
if (!in_array($method, ['GET', 'HEAD'], true)) {
    if ($multipart) {
        $b = '----puente' . bin2hex(random_bytes(12));
        $parts = '';
        $field = function (string $name, $value) use (&$field, &$parts, $b) {
            if (is_array($value)) {
                $list = array_keys($value) === range(0, count($value) - 1);
                foreach ($value as $k => $v) $field($name . ($list ? '[]' : "[$k]"), $v);
                return;
            }
            $parts .= "--$b\r\nContent-Disposition: form-data; name=\"" . addcslashes($name, "\"\\") . "\"\r\n\r\n$value\r\n";
        };
        foreach ($_POST as $k => $v) $field((string) $k, $v);
        $file = function (string $name, $f) use (&$parts, $b) {
            if (($f['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) {
                $parts .= "--$b\r\nContent-Disposition: form-data; name=\"" . addcslashes($name, "\"\\") . "\"; filename=\"\"\r\nContent-Type: application/octet-stream\r\n\r\n\r\n";
                return;
            }
            if ($f['error'] !== UPLOAD_ERR_OK) return;
            $parts .= "--$b\r\nContent-Disposition: form-data; name=\"" . addcslashes($name, "\"\\") . '"; filename="'
                . addcslashes((string) $f['name'], "\"\\") . "\"\r\nContent-Type: " . ($f['type'] ?: 'application/octet-stream') . "\r\n\r\n"
                . file_get_contents($f['tmp_name']) . "\r\n";
        };
        foreach ($_FILES as $name => $f) {
            if (is_array($f['name'])) {
                $walk = function ($names, $prefix, $path) use (&$walk, $f, $file) {
                    foreach ($names as $k => $v) {
                        $p = array_merge($path, [$k]);
                        $key = $prefix . (is_int($k) ? '[]' : "[$k]");
                        if (is_array($v)) { $walk($v, $key, $p); continue; }
                        $get = function ($attr) use ($f, $p) { $x = $f[$attr]; foreach ($p as $i) $x = $x[$i]; return $x; };
                        $file($key, ['name' => $get('name'), 'type' => $get('type'), 'tmp_name' => $get('tmp_name'), 'error' => $get('error')]);
                    }
                };
                $walk($f['name'], (string) $name, []);
            } else {
                $file((string) $name, $f);
            }
        }
        $body = $parts . "--$b--\r\n";
        $headers[] = "Content-Type: multipart/form-data; boundary=$b";
    } else {
        $body = file_get_contents('php://input');
    }
}

// Respuesta: se reenvían el estado y las cabeceras, y el cuerpo según llega
$ch = curl_init('http://127.0.0.1:' . $port . ($_SERVER['REQUEST_URI'] ?? '/'));
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST => $method,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 110,
    CURLOPT_NOBODY => $method === 'HEAD',
    CURLOPT_HEADERFUNCTION => function ($ch, $line) {
        $t = trim($line);
        if ($t === '') return strlen($line);
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $t, $m)) { http_response_code((int) $m[1]); return strlen($line); }
        $name = strtolower(strtok($t, ':'));
        if (!in_array($name, ['transfer-encoding', 'connection', 'content-length', 'keep-alive'], true)) header($t, $name !== 'set-cookie'); // varias cookies sí se acumulan
        return strlen($line);
    },
    CURLOPT_WRITEFUNCTION => function ($ch, $chunk) { echo $chunk; flush(); return strlen($chunk); },
]);
if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
if (function_exists('header_remove')) header_remove('X-Powered-By');
if (!curl_exec($ch)) {
    if (!headers_sent()) http_response_code(502);
    echo 'El portal no responde ahora mismo. Vuelve a intentarlo en un momento.';
}
curl_close($ch);
