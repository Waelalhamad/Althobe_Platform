@echo off
rem Al Thob Al Arabi - set up this PC as the shop's till. Run once on the cashier PC.
rem Makes a desktop shortcut that opens the till in its own Chrome window and prints
rem every receipt straight to the default printer (the XP-T80Q), with no print dialog.
setlocal
set "URL=https://system.arabthob.com/pos"
set "PROFILE_DIR=%LocalAppData%\AlthobeCashier"

set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Google Chrome is not installed. Install it from google.com/chrome, then run this again.
  pause
  exit /b 1
)

rem Its own Chrome profile: --kiosk-printing is ignored while a normal Chrome window is open.
rem No date or web address printed at the top and bottom of the receipt.
reg add "HKCU\Software\Policies\Google\Chrome" /v PrintHeaderFooter /t REG_DWORD /d 0 /f >nul

powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop') + '\Althobe Cashier.lnk'); $s.TargetPath = $env:CHROME; $s.Arguments = '--kiosk-printing --user-data-dir=\"' + $env:PROFILE_DIR + '\" --app=' + $env:URL; $s.IconLocation = $env:CHROME + ',0'; $s.Save()"
if errorlevel 1 (
  echo Could not create the shortcut.
  pause
  exit /b 1
)

echo.
echo Done: "Althobe Cashier" is on the desktop.
echo Now make the XP-T80Q the DEFAULT printer in the window that opens.
echo Then open "Althobe Cashier" and log in once.
start "" ms-settings:printers
pause
