# Membuat folder portable "ServerUjian" (+ .zip) untuk laptop operator.
# Pakai:  powershell -ExecutionPolicy Bypass -File buat-paket.ps1 [-Keluar C:\projects\ServerUjian] [-Node path\ke\node.exe]
# Folder "data" (hasil ujian) di tujuan TIDAK disentuh, jadi aman untuk memperbarui versi.
param(
  [string]$Keluar = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) "ServerUjian"),
  [string]$Node = ""
)
$ErrorActionPreference = "Stop"
$repo = Split-Path $PSScriptRoot -Parent

if (-not $Node) {
  $cache = Join-Path $env:LOCALAPPDATA "acbt-node\node.exe"
  if (-not (Test-Path $cache)) {
    Write-Host "Mengunduh Node.js 24 (portable)..."
    $idx = Invoke-RestMethod "https://nodejs.org/dist/index.json"
    $v = ($idx | Where-Object { $_.version -like "v24.*" } | Select-Object -First 1).version
    $tmp = Join-Path $env:TEMP "acbt-node-$v"
    New-Item -ItemType Directory -Force $tmp | Out-Null
    Invoke-WebRequest "https://nodejs.org/dist/$v/node-$v-win-x64.zip" -OutFile "$tmp\node.zip"
    Expand-Archive "$tmp\node.zip" -DestinationPath $tmp -Force
    New-Item -ItemType Directory -Force (Split-Path $cache) | Out-Null
    Copy-Item "$tmp\node-$v-win-x64\node.exe" $cache
  }
  $Node = $cache
}

foreach ($d in @("$Keluar", "$Keluar\node", "$Keluar\app", "$Keluar\app\web", "$Keluar\app\web\assets")) {
  New-Item -ItemType Directory -Force $d | Out-Null
}
Copy-Item $Node "$Keluar\node\node.exe" -Force
foreach ($f in @("server.mjs", "admin.html", "login.html", "klien.js")) { Copy-Item "$PSScriptRoot\$f" "$Keluar\app\$f" -Force }
Copy-Item "$PSScriptRoot\Mulai Server Ujian.bat" "$Keluar\" -Force
Copy-Item "$PSScriptRoot\PETUNJUK.txt" "$Keluar\" -Force
Copy-Item "$repo\ujian-siswa.html" "$Keluar\app\web\" -Force
Copy-Item "$repo\supabase-config.js" "$Keluar\app\web\" -Force
foreach ($f in @("app.css", "bahasa.js", "editor.js", "favicon.js")) { Copy-Item "$repo\assets\$f" "$Keluar\app\web\assets\" -Force }

$zip = "$Keluar.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
$sem = Join-Path $env:TEMP ("acbt-zip-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force "$sem\ServerUjian" | Out-Null
Copy-Item "$Keluar\*" "$sem\ServerUjian\" -Recurse -Exclude "data"
Compress-Archive -Path "$sem\ServerUjian" -DestinationPath $zip
Remove-Item $sem -Recurse -Force
Write-Host "Selesai:"
Write-Host "  Folder : $Keluar"
Write-Host "  Zip    : $zip ($([math]::Round((Get-Item $zip).Length / 1MB, 1)) MB)"
