# Arranca (o reinicia) el portal en segundo plano, independiente de cualquier ventana.
# Uso:  powershell -ExecutionPolicy Bypass -File servidor.ps1          (arrancar / reiniciar)
#       powershell -ExecutionPolicy Bypass -File servidor.ps1 -Parar   (apagar)
param([switch]$Parar)
$dir = $PSScriptRoot
$pidFile = Join-Path $dir 'data\servidor.pid'
if (Test-Path $pidFile) {
  $old = Get-Content $pidFile -ErrorAction SilentlyContinue
  if ($old) { try { Stop-Process -Id ([int]$old) -Force -ErrorAction Stop } catch {} }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
# Por si quedó otro proceso escuchando en el 3000
$busy = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($p in $busy) { try { Stop-Process -Id $p -Force -ErrorAction Stop } catch {} }
if ($Parar) { 'Portal apagado.'; exit 0 }
Start-Sleep -Milliseconds 400
$log = Join-Path $dir 'data\servidor.log'
$err = Join-Path $dir 'data\servidor-error.log'
$proc = Start-Process -FilePath 'node' -ArgumentList '--use-system-ca', '--env-file=.env.publico', '--disable-warning=ExperimentalWarning', 'src/server.js' `
  -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
Set-Content -Path $pidFile -Value $proc.Id
Start-Sleep -Seconds 2
if ($proc.HasExited) { "No ha arrancado. Mira $err"; exit 1 }
"Portal en marcha (proceso $($proc.Id)) en http://localhost:3000"
