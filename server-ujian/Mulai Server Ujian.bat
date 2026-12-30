@echo off
title A-CBT Server Ujian
cd /d "%~dp0"
set "DIRI=%~dp0"

rem Dijalankan dari dalam file .zip? Windows/WinRAR/7-Zip membukanya di folder sementara (Temp),
rem sehingga node.exe tidak ikut atau folder "data" (hasil ujian) bisa hilang sendiri.
echo "%DIRI%" | findstr /i /l /c:".zip" /c:"rar$" /c:"\7zo" >nul && goto dalamzip
if defined TEMP call set "SISA=%%DIRI:%TEMP%=%%"
if defined TEMP if not "%SISA%"=="%DIRI%" goto dalamzip

if not exist "node\node.exe" goto tidaklengkap
if not exist "app\server.mjs" goto tidaklengkap

set CBT_BUKA=1
"node\node.exe" --no-warnings "app\server.mjs"
echo.
echo Server Ujian berhenti.
pause
exit /b 0

:dalamzip
color 4F
echo.
echo  ================================================================
echo    SERVER UJIAN MASIH DI DALAM FILE .ZIP - BELUM DIEKSTRAK
echo  ================================================================
echo.
echo    Server Ujian tidak boleh dijalankan langsung dari dalam .zip,
echo    karena hasil ujian siswa bisa hilang.
echo.
echo    Caranya:
echo    1. Tutup jendela ini.
echo    2. Klik kanan file ServerUjian.zip, pilih "Extract All..."
echo       (Ekstrak Semua), lalu pilih tempat, misalnya D:\
echo    3. Buka folder hasil ekstrak: D:\ServerUjian
echo    4. Klik dua kali "Mulai Server Ujian.bat" di folder itu.
echo.
echo    Lokasi sekarang: %DIRI%
echo.
pause
exit /b 1

:tidaklengkap
color 4F
echo.
echo  ================================================================
echo    FILE SERVER UJIAN TIDAK LENGKAP
echo  ================================================================
echo.
echo    Folder "node" atau "app" tidak ditemukan di:
echo    %DIRI%
echo.
echo    Kemungkinan penyebab:
echo    - Belum diekstrak dari ServerUjian.zip. Klik kanan zip,
echo      pilih "Extract All...", lalu jalankan dari folder hasilnya.
echo    - Hanya file .bat ini yang disalin. Salin seluruh folder
echo      ServerUjian (berisi folder node, app, dan file .bat ini).
echo    - node.exe dihapus antivirus. Unduh ulang ServerUjian.zip dari
echo      website CBT (menu Pengumuman), lalu ekstrak lagi.
echo.
pause
exit /b 1
