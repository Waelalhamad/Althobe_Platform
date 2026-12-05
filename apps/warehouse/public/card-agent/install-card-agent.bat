@echo off
rem Kashkha card printer - run once on the Windows PC the Evolis printer is plugged into.
rem Downloads the print agent, makes its secret token, starts it now and at every log-on.
setlocal
set "DEST=%LocalAppData%\KashkhaCardAgent"
set "URL=https://system.arabthob.com/card-agent/card-agent.ps1"
if not exist "%DEST%" mkdir "%DEST%"

powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing '%URL%' -OutFile '%DEST%\card-agent.ps1'"
if errorlevel 1 (
  echo Could not download the agent. Check the internet connection and try again.
  pause
  exit /b 1
)

rem A token only this PC and this browser know; kept if it exists already.
if not exist "%DEST%\token.txt" powershell -NoProfile -Command "[guid]::NewGuid().ToString('N') | Set-Content -NoNewline -Path '%DEST%\token.txt'"

rem Start at every log-on (Startup folder: no administrator needed), hidden.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Kashkha Card Agent.lnk'); $s.TargetPath = 'powershell.exe'; $s.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"%DEST%\card-agent.ps1\"'; $s.WindowStyle = 7; $s.Save()"

rem Restart it now.
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*card-agent.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%DEST%\card-agent.ps1"

echo.
echo Done. The card printer agent is running.
echo.
echo Your printer token (also copied - paste it on the member page, "token"):
type "%DEST%\token.txt"
type "%DEST%\token.txt" | clip
echo.
echo.
pause
