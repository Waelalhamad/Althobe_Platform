@echo off
rem Al Thob Al Arabi - a desktop icon that opens the system in its own window, like an app.
rem Run once on each laptop (no administrator needed).
setlocal
set "URL=https://system.arabthob.com/"
set "DEST=%LocalAppData%\Althobe"
if not exist "%DEST%" mkdir "%DEST%"

powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -UseBasicParsing '%URL%icons/althobe.ico' -OutFile '%DEST%\althobe.ico'"
if errorlevel 1 (
  echo Could not download the icon. Check the internet connection and try again.
  pause
  exit /b 1
)

rem Chrome if installed, else Edge (always on Windows 10/11).
set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%BROWSER%" set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%BROWSER%" set "BROWSER=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not exist "%BROWSER%" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%BROWSER%" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%BROWSER%" (
  echo Neither Chrome nor Edge was found.
  pause
  exit /b 1
)

rem The shortcut's name, al-Thob al-Arabi in Arabic, spelled by code point: this file is plain ASCII.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$name = -join ([char[]](0x0627,0x0644,0x062B,0x0648,0x0628,0x0020,0x0627,0x0644,0x0639,0x0631,0x0628,0x064A)); $s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\' + $name + '.lnk'); $s.TargetPath = $env:BROWSER; $s.Arguments = '--app=%URL%'; $s.IconLocation = '%DEST%\althobe.ico,0'; $s.Description = 'Al Thob Al Arabi'; $s.Save()"
if errorlevel 1 (
  echo Could not create the shortcut.
  pause
  exit /b 1
)

echo.
echo Done: the Al Thob icon is on the desktop. It opens the system in its own window.
echo To pin it: right-click the icon on the taskbar while it is open, then "Pin to taskbar".
echo.
pause
