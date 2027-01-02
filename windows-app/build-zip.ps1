# build-zip.ps1 - build shell Windows + Setup.exe lalu kemas ZIP instalasi.
# Hasil: ..\download\RiaKaraoke-Windows.zip
$ErrorActionPreference = "Stop"

$RootDir = $PSScriptRoot
$AppRoot = Split-Path -Parent $RootDir
$WebSrc = Join-Path $AppRoot "app"
$DownloadDir = Join-Path $AppRoot "download"
$Stage = Join-Path $env:TEMP "riakaraoke-zip"
$OutZip = Join-Path $DownloadDir "RiaKaraoke-Windows.zip"

& (Join-Path $RootDir "build-shell.ps1")

if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Stage | Out-Null

$files = @(
    "RiaKaraoke.exe",
    "Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll",
    "assets\ria-karaoke.ico"
)
foreach ($name in $files) {
    $file = Join-Path $RootDir $name
    if (Test-Path $file) { Copy-Item $file $Stage -Force }
}
Copy-Item (Join-Path $RootDir "BACA.txt") $Stage -Force

# Halaman web dibundel agar shell Windows bisa jalan offline dan LAN lokal.
$WebStage = Join-Path $Stage "web"
New-Item -ItemType Directory -Force -Path $WebStage | Out-Null
foreach ($f in @('index.html','panduan.html','manifest.webmanifest','version.json')) {
    $src = Join-Path $WebSrc $f
    if (Test-Path $src) { Copy-Item $src $WebStage -Force }
}
foreach ($d in @('css','js','scripts','assets')) {
    $src = Join-Path $WebSrc $d
    if (Test-Path $src) { Copy-Item $src $WebStage -Recurse -Force }
}

# Setup.exe: pemasang sekali klik (salin ke %LOCALAPPDATA%, buat pintasan, jalankan).
$Csc = @(
    (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
    (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Csc) { throw "csc.exe tidak ditemukan." }
$SetupRsp = New-Object System.Collections.Generic.List[string]
$SetupRsp.Add("/nologo")
$SetupRsp.Add("/target:exe")
$SetupRsp.Add("/platform:anycpu")
$SetupRsp.Add("/optimize+")
$SetupRsp.Add('/out:"' + (Join-Path $Stage "Setup.exe") + '"')
$Ico = Join-Path $RootDir "assets\ria-karaoke.ico"
if (Test-Path $Ico) { $SetupRsp.Add('/win32icon:"' + $Ico + '"') }
$SetupRsp.Add("/r:System.dll")
$SetupRsp.Add("/r:System.Core.dll")
$SetupRsp.Add("/r:System.Windows.Forms.dll")
$SetupRsp.Add('"' + (Join-Path $RootDir "tools\installer\Setup.cs") + '"')
$SetupRspFile = Join-Path $env:TEMP "riakaraoke-setup-csc.rsp"
Set-Content -Path $SetupRspFile -Value $SetupRsp -Encoding Unicode
& $Csc ("@" + $SetupRspFile)
$setupCode = $LASTEXITCODE
Remove-Item $SetupRspFile -Force -ErrorAction SilentlyContinue
if ($setupCode -ne 0 -or -not (Test-Path (Join-Path $Stage "Setup.exe"))) { throw "Kompilasi Setup.exe gagal (exit=$setupCode)." }

New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
if (Test-Path $OutZip) { Remove-Item $OutZip -Force }
Compress-Archive -Path (Join-Path $Stage "*") -DestinationPath $OutZip -CompressionLevel Optimal
Remove-Item $Stage -Recurse -Force

Write-Host ""
Write-Host "  ZIP = $OutZip"
Get-Item $OutZip | Select-Object Name, Length
