# Capture les écrans de la démo pour la vidéo explicative (Edge invisible, 1920x1080).
# Usage : powershell -File tools\video\capture.ps1 [-Only 10-bibliotheque,11-tendances]
param([string[]]$Only)
$ErrorActionPreference = 'Stop'
if ($Only) { $Only = $Only -split ',' | ForEach-Object { $_.Trim() } }
$root = Split-Path (Split-Path $PSScriptRoot)
$demo = Join-Path $root 'demo'
$out = Join-Path $root 'build\video\shots'
$profile = Join-Path $root 'build\video\edge-profile'
New-Item -ItemType Directory -Force $out | Out-Null

# Page de capture temporaire, servie avec la démo
Copy-Item (Join-Path $PSScriptRoot 'capture.js') (Join-Path $demo 'capture.js') -Force
$html = Get-Content (Join-Path $demo 'index.html') -Raw -Encoding UTF8
$html = $html.Replace('<script src="demo.js', ('<script src="capture.js"></script>' + "`n  " + '<script src="demo.js'))
[IO.File]::WriteAllText((Join-Path $demo 'shot.html'), $html, (New-Object Text.UTF8Encoding $false))

$server = Start-Process py -ArgumentList '-3', '-m', 'http.server', '8031', '--bind', '127.0.0.1', '--directory', "`"$demo`"" -WindowStyle Hidden -PassThru
Start-Sleep 2
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$shots = [ordered]@{
  '01-accueil'        = 'shot.html?wait=4000#/accueil'
  '02-meta'           = 'shot.html?src=meta#/explorer'
  '03-meta-fiche'     = 'shot.html?src=meta&open=1&wait=6000#/explorer'
  '04-tiktok'         = 'shot.html?src=tiktok#/explorer'
  '05-tiktok-fiche'   = 'shot.html?src=tiktok&open=2&wait=6000#/explorer'
  '06-pinterest'      = 'shot.html?src=pinterest#/explorer'
  '07-google'         = 'shot.html?src=google#/explorer'
  '08-google-fiche'   = 'shot.html?src=google&open=2&wait=6000#/explorer'
  '09-youtube'        = 'shot.html?src=youtube#/explorer'
  '10-bibliotheque'   = 'shot.html?type=static,carousel#/bibliotheque'
  '11-tendances'      = 'shot.html#/tendances'
}
# Pages avec des vidéos : délai réel fixe (les vidéos empêchent le « temps virtuel » d'Edge de s'arrêter).
$withVideos = @('01-accueil')
try {
  foreach ($name in $shots.Keys) {
    if ($Only -and $Only -notcontains $name) { continue }
    $png = Join-Path $out "$name.png"
    $wait = if ($withVideos -contains $name) { '--timeout=12000' } else { '--virtual-time-budget=20000' }
    Start-Process $edge -ArgumentList '--headless=new', '--disable-gpu', '--no-first-run', "--user-data-dir=$profile",
      '--hide-scrollbars', '--window-size=1600,900', '--force-device-scale-factor=1.2', $wait,
      "--screenshot=$png", "http://127.0.0.1:8031/$($shots[$name])" -Wait
    Write-Output ("{0,-18} {1,8:N0} Ko" -f $name, ((Get-Item $png).Length / 1KB))
  }
} finally {
  Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $demo 'capture.js'), (Join-Path $demo 'shot.html') -ErrorAction SilentlyContinue
}
