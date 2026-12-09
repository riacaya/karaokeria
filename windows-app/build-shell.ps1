# build-shell.ps1 - kompilasi RiaKaraoke.exe (cangkang WebView2)
# Syarat: .NET Framework 4.x (csc.exe) + runtime Microsoft Edge WebView2.
$ErrorActionPreference = "Stop"

$RootDir = $PSScriptRoot
$FileCs = Join-Path $RootDir "tools\shell\RiaKaraokeShell.cs"
$OutExe = Join-Path $RootDir "RiaKaraoke.exe"
$FileIco = Join-Path $RootDir "assets\ria-karaoke.ico"

$Csc = @(
    (Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"),
    (Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe")
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Csc) { throw "csc.exe tidak ditemukan - butuh .NET Framework 4.x (Windows)." }

$DllPerlu = @("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")
foreach ($n in $DllPerlu) {
    if (-not (Test-Path (Join-Path $RootDir $n))) {
        throw "$n belum ada di $RootDir."
    }
}
$Loader = Join-Path $RootDir "WebView2Loader.dll"
if (-not (Test-Path $Loader)) { throw "WebView2Loader.dll belum ada di $RootDir." }

Get-Process -Name RiaKaraoke -ErrorAction SilentlyContinue | ForEach-Object {
    try { $_.CloseMainWindow() | Out-Null } catch { }
    Start-Sleep -Milliseconds 300
    if (-not $_.HasExited) { $_.Kill() }
}
Start-Sleep -Milliseconds 400

$Rsp = New-Object System.Collections.Generic.List[string]
$Rsp.Add("/nologo")
$Rsp.Add("/target:winexe")
$Rsp.Add("/platform:anycpu")
$Rsp.Add("/optimize+")
$Rsp.Add('/out:"' + $OutExe + '"')
if (Test-Path $FileIco) { $Rsp.Add('/win32icon:"' + $FileIco + '"') }
$Rsp.Add("/r:System.dll")
$Rsp.Add("/r:System.Core.dll")
$Rsp.Add("/r:System.Drawing.dll")
$Rsp.Add("/r:System.Windows.Forms.dll")
foreach ($n in $DllPerlu) { $Rsp.Add('/r:"' + (Join-Path $RootDir $n) + '"') }
$Rsp.Add('"' + $FileCs + '"')
$RspFile = Join-Path $env:TEMP "riakaraoke-csc.rsp"
Set-Content -Path $RspFile -Value $Rsp -Encoding Unicode

& $Csc ("@" + $RspFile)
$kode = $LASTEXITCODE
Remove-Item $RspFile -Force -ErrorAction SilentlyContinue
if ($kode -ne 0 -or -not (Test-Path $OutExe)) { throw "Kompilasi gagal (exit=$kode)." }

Write-Host ""
Write-Host "  OK = $OutExe"
Write-Host "  WebView2 memuat: https://riacaya.github.io/karaokeria/"
Write-Host "  Log: %LOCALAPPDATA%\RiaKaraoke\ria-karaoke-shell.log"
