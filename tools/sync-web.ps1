# sync-web.ps1 - salin web app ke Android assets (untuk build APK) + cache busting
$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot
$Src = Join-Path $RootDir "app"
$Base = Join-Path $RootDir "android-app\app\src\main\assets\web"

if (Test-Path $Base) { Remove-Item $Base -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Base | Out-Null

foreach ($f in @('index.html','panduan.html','manifest.webmanifest','version.json')) {
    $p = Join-Path $Src $f
    if (Test-Path $p) { Copy-Item $p $Base -Force }
}
foreach ($d in @('css','js','scripts','assets')) {
    $p = Join-Path $Src $d
    if (Test-Path $p) { Copy-Item $p (Join-Path $Base $d) -Recurse -Force }
}

Write-Host "Web assets disalin ke $Base"
