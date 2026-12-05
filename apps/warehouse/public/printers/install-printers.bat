@echo off
rem Al Thob printers - run once on any Windows laptop that prints for the system.
rem Installs the print agent (receipts, barcode labels, waybills, membership cards), keeps one
rem secret token for this PC, starts it now and at every log-on, and lists what it found.
setlocal
set "DEST=%LocalAppData%\AlthobePrintAgent"
set "OLD=%LocalAppData%\KashkhaCardAgent"
set "URL=https://system.arabthob.com/printers/althobe-print-agent.ps1"
if not exist "%DEST%" mkdir "%DEST%"

powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing '%URL%' -OutFile '%DEST%\althobe-print-agent.ps1'"
if errorlevel 1 (
  echo Could not download the print agent. Check the internet connection and try again.
  pause
  exit /b 1
)

rem Keep the token of an earlier card-printer install, so the browser need not be set again.
if not exist "%DEST%\token.txt" if exist "%OLD%\token.txt" copy /y "%OLD%\token.txt" "%DEST%\token.txt" >nul
if not exist "%DEST%\token.txt" powershell -NoProfile -Command "[guid]::NewGuid().ToString('N') | Set-Content -NoNewline -Path '%DEST%\token.txt'"

rem The old card-only agent: stop it and take it out of start-up.
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*card-agent.ps1*' -or $_.CommandLine -like '*althobe-print-agent.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
del "%AppData%\Microsoft\Windows\Start Menu\Programs\Startup\Kashkha Card Agent.lnk" >nul 2>nul

rem Start at every log-on (Startup folder: no administrator needed), hidden.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Althobe Print Agent.lnk'); $s.TargetPath = 'powershell.exe'; $s.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%DEST%\althobe-print-agent.ps1\"'; $s.WindowStyle = 7; $s.Save()"
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%DEST%\althobe-print-agent.ps1"

echo.
echo Printers installed on this PC:
powershell -NoProfile -Command "(Get-Printer).Name | ForEach-Object { Write-Host ('    ' + $_) }"
echo.
echo Found by the system:
powershell -NoProfile -Command "$roles = [ordered]@{ 'Receipts   (XP-T80Q)' = 'T80|XP-?80|POS-?80|80C|Receipt'; 'Labels     (XP-365B)' = '365'; 'Waybills   (XP-480B)' = '480'; 'Cards      (Evolis) ' = 'Evolis' }; $all = (Get-Printer).Name; foreach ($r in $roles.Keys) { $p = $all | Where-Object { $_ -match $roles[$r] } | Select-Object -First 1; if ($p) { Write-Host ('  OK  ' + $r + ' : ' + $p) } else { Write-Host ('  --  ' + $r + ' : not found by name - choose it on the system: Settings > Printers') } }"
echo.
echo A printer marked "--" that IS installed: pick it on the system, Settings ^> Printers.
echo One not installed at all: plug it in, install its driver (xprinter.net / evolis.com).
echo.
echo Printer token for this PC (copied - paste it once on the system: Settings ^> Printers):
type "%DEST%\token.txt"
type "%DEST%\token.txt" | clip
echo.
echo.
pause
