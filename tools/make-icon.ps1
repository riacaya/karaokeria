# make-icon.ps1 — generate PNG icons for Ria Karaoke (no external deps)
Add-Type -AssemblyName System.Drawing

function New-Icon([int]$size, [string]$outPath) {
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAlias'

  # background: warm gradient (senja)
  $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $size, $size
  $c1 = [System.Drawing.Color]::FromArgb(255, 255, 122, 89)
  $c2 = [System.Drawing.Color]::FromArgb(255, 200, 60, 40)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList $rect, $c1, $c2, 45
  $g.FillEllipse($brush, 0, 0, $size, $size)

  # geometry
  $penW    = [Math]::Max(2, [int]($size * 0.055))
  $micW    = [int]($size * 0.30)
  $micH    = [int]($size * 0.42)
  $cx      = [int]($size / 2)
  $cy      = [int]($size * 0.40)
  $rx      = $cx - [int]($micW / 2)
  $ry      = $cy - [int]($micH / 2)
  $white   = [System.Drawing.Brushes]::White

  # mic capsule (body + round caps)
  $g.FillRectangle($white, ($rx + [int]($micW * 0.18)), $ry, ($micW - [int]($micW * 0.36)), $micH)
  $g.FillEllipse($white, $rx, $ry, $micW, $micW)
  $g.FillEllipse($white, $rx, ($ry + $micH - $micW), $micW, $micW)

  # stand arc + stem + base
  $pen = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::White), $penW
  $pen.StartCap = 'Round'
  $pen.EndCap   = 'Round'
  $arcW = [int]($size * 0.52)
  $arcH = [int]($size * 0.46)
  $arcX = $cx - [int]($arcW / 2)
  $arcY = $cy - [int]($arcH / 2) + [int]($size * 0.02)
  $g.DrawArc($pen, $arcX, $arcY, $arcW, $arcH, 20, 140)
  $stemTop = $arcY + [int]($arcH * 0.72)
  $stemBot = $cy + [int]($size * 0.30)
  $g.DrawLine($pen, $cx, $stemTop, $cx, $stemBot)
  $baseY  = $cy + [int]($size * 0.33)
  $baseL  = $cx - [int]($size * 0.12)
  $baseR  = $cx + [int]($size * 0.12)
  $g.DrawLine($pen, $baseL, $baseY, $baseR, $baseY)

  $g.Dispose()
  $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

$assets = Join-Path $PSScriptRoot "..\assets"
New-Item -ItemType Directory -Force -Path $assets | Out-Null
New-Icon 192 (Join-Path $assets "icon-192.png")
New-Icon 512 (Join-Path $assets "icon-512.png")
New-Icon 32  (Join-Path $assets "icon-32.png")
New-Icon 180 (Join-Path $assets "icon-180.png")
Get-ChildItem $assets | Select-Object Name, Length
