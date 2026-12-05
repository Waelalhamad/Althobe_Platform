# Al Thob print agent: prints what the system sends to the right printer on this PC, with no
# print dialog. Runs on Windows, listens on localhost only, and answers only the system's pages.
#   GET  /status  each role's printer and its state
#   POST /print   { jobId, role, pages: [base64 PNG], widthMm, heightMm, copies }
#                 with  Authorization: Bearer <token>
#   POST /config  { role: "<exact Windows printer name>" | null }  with the token: the system's
#                 «الطابعات» page picks a printer for a role; kept in printers.json
# Roles and the Windows names each one finds by itself (a printer.json choice comes first):
#   receipt  Xprinter XP-T80Q   till receipts, 80 mm roll    names like XP-T80Q, XP-80C, POS-80
#   labels   Xprinter XP-365B   barcode labels, 50 x 30 mm   names like XP-365B
#   waybill  Xprinter XP-480B   waybills, 100 x 150 mm       names like XP-480B
#   card     Evolis Primacy 2   membership cards, CR80       names like Evolis Primacy 2
# Every image arrives at the printer's own dots (203 dpi thermal, 300 dpi card), so nothing is
# scaled. -DryRun saves the pages as files instead of printing (for testing).
param([int]$Port = 9123, [switch]$DryRun)

$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Token = (Get-Content (Join-Path $Dir 'token.txt') -Raw).Trim()
$LogFile = Join-Path $Dir 'jobs.log'
$Allowed = @('https://system.arabthob.com', 'http://localhost:5180')
$Evocom = 'C:\Program Files\Evolis Card Printer 2\Evolis Premium Suite 2\tools\evocom.exe'
# How each role recognises its printer by name. The Xprinter driver often names a receipt printer
# by its class (XP-80C, POS-80) rather than its model.
$Patterns = @{
  receipt = 'T80|XP-?80|POS-?80|80C|Receipt'
  labels  = '365'
  waybill = '480'
  card    = 'Evolis'
}
$Roles = @('receipt', 'labels', 'waybill', 'card')
# The printer chosen for a role on «الطابعات»: an exact Windows name.
$ConfigFile = Join-Path $Dir 'printers.json'
$Chosen = @{}
if (Test-Path $ConfigFile) {
  $cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
  foreach ($p in $cfg.PSObject.Properties) { if ($p.Value) { $Chosen[$p.Name] = [string]$p.Value } }
}
if (-not $DryRun) { Add-Type -AssemblyName System.Drawing }

# Jobs already printed: the same jobId (a double click, a retry) never prints twice.
$Printed = @{}
if (Test-Path $LogFile) {
  foreach ($line in Get-Content $LogFile) {
    $p = $line -split "`t"
    if ($p.Count -ge 3 -and $p[2] -eq 'sent') { $Printed[$p[1]] = $true }
  }
}

function Write-Log([string]$jobId, [string]$result, [string]$detail) {
  Add-Content -Path $LogFile -Value ("{0}`t{1}`t{2}`t{3}" -f (Get-Date -Format s), $jobId, $result, $detail)
}

function Send($ctx, [int]$code, $obj) {
  $r = $ctx.Response
  $origin = $ctx.Request.Headers['Origin']
  if ($origin -and ($Allowed -contains $origin)) {
    $r.AddHeader('Access-Control-Allow-Origin', $origin)
    $r.AddHeader('Vary', 'Origin')
    $r.AddHeader('Access-Control-Allow-Headers', 'authorization, content-type')
    $r.AddHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    # Chrome asks before an https page talks to localhost (Private Network Access).
    $r.AddHeader('Access-Control-Allow-Private-Network', 'true')
  }
  $r.StatusCode = $code
  if ($null -ne $obj) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 5))
    $r.ContentType = 'application/json; charset=utf-8'
    $r.ContentLength64 = $bytes.Length
    $r.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $r.Close()
}

# System.Drawing is Windows-only and PowerShell resolves its types when a function first runs, so
# it is touched only in functions that never run in a dry run.
function Get-WindowsPrinters { return @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters) }
function Read-Image([byte[]]$bytes) { return [System.Drawing.Image]::FromStream((New-Object IO.MemoryStream(, $bytes))) }

function Get-Installed {
  if ($DryRun) { return @('DRYRUN XP-T80Q', 'DRYRUN XP-365B', 'DRYRUN XP-480B', 'DRYRUN Evolis Primacy 2') }
  return Get-WindowsPrinters
}

# The Windows printer for a role: the one chosen on «الطابعات», else the first whose name looks
# like the model. A role's own model wins over a looser match (a label printer is never taken
# for the receipt printer).
function Resolve-Printer([string]$role) {
  $all = @(Get-Installed)
  if ($Chosen.ContainsKey($role) -and ($all -contains $Chosen[$role])) { return $Chosen[$role] }
  $others = @($Roles | Where-Object { $_ -ne $role } | ForEach-Object { $Chosen[$_] } | Where-Object { $_ })
  return $all | Where-Object { $_ -match $Patterns[$role] -and -not ($others -contains $_) } | Select-Object -First 1
}

function Get-CardFlags([string]$printer) {
  $raw = ''
  if (-not $DryRun -and (Test-Path $Evocom)) {
    try { $raw = (& $Evocom -p $printer -status 2>&1 | Out-String).Trim() } catch { $raw = $_.Exception.Message }
  }
  # Evolis status flags (evocom -status). Names to confirm on the real printer.
  $ribbon = if ($raw -match 'RIBBON_ENDED|NO_RIBBON|RIBBON_END') { 'out' } elseif ($raw -match 'RIBBON_NEAR_END') { 'low' } else { 'ok' }
  $cards = if ($raw -match 'FEEDER_EMPTY') { 'empty' } elseif ($raw -match 'FEEDER_NEAR_EMPTY') { 'low' } else { 'ok' }
  $err = $null
  if ($raw -match 'COVER_OPEN') { $err = 'COVER_OPEN' }
  elseif ($raw -match 'JAM') { $err = 'CARD_JAM' }
  elseif ($raw -match 'OFFLINE|NOT_CONNECTED|PRINTER_OFFLINE') { $err = 'OFFLINE' }
  elseif ($ribbon -eq 'out') { $err = 'RIBBON_OUT' }
  elseif ($cards -eq 'empty') { $err = 'NO_CARDS' }
  return @{ ribbon = $ribbon; cards = $cards; error = $err }
}

function Get-RoleState([string]$role) {
  $printer = Resolve-Printer $role
  if (-not $printer) { return @{ printer = $null; installed = $false; ready = $false; error = 'NOT_INSTALLED' } }
  $state = @{ printer = $printer; installed = $true; ready = $true; error = $null }
  if ($role -eq 'card') {
    $flags = Get-CardFlags $printer
    $state.ribbon = $flags.ribbon; $state.cards = $flags.cards; $state.error = $flags.error
    $state.ready = ($null -eq $flags.error)
  }
  return $state
}

function Read-Page([string]$base64) {
  $bytes = [Convert]::FromBase64String($base64)
  if ($DryRun) { return , $bytes }
  return Read-Image $bytes
}

function Invoke-Print([string]$role, [string]$printer, $pages, [double]$wMm, [double]$hMm) {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.DocumentName = "Al Thob $role"
  $doc.PrinterSettings.PrinterName = $printer
  if ($role -eq 'card') {
    # The settings that left no white edge on the Evolis (CR80 216 x 339, 300 dpi, landscape).
    $size = $doc.PrinterSettings.PaperSizes | Where-Object { $_.Width -eq 216 -and $_.Height -eq 339 } | Select-Object -First 1
    if ($size) { $doc.DefaultPageSettings.PaperSize = $size }
    $res = $doc.PrinterSettings.PrinterResolutions | Where-Object { $_.X -eq 300 -and $_.Y -eq 300 } | Select-Object -First 1
    if ($res) { $doc.DefaultPageSettings.PrinterResolution = $res }
    if ($pages.Count -gt 1) { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Horizontal }
    $doc.DefaultPageSettings.Landscape = $true
    $script:over = 1.01
  }
  else {
    # The label or roll exactly, in hundredths of an inch.
    $w = [int][Math]::Round($wMm / 25.4 * 100)
    $h = [int][Math]::Round($hMm / 25.4 * 100)
    $doc.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('Althobe', $w, $h)
    $doc.DefaultPageSettings.Landscape = $false
    $script:over = 1.0
  }
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false
  $script:pages = $pages
  $script:page = 0
  $doc.add_PrintPage({
      param($s, $e)
      $g = $e.Graphics
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
      $hx = $e.PageSettings.HardMarginX; $hy = $e.PageSettings.HardMarginY
      $b = $e.PageBounds
      $w = $b.Width * $script:over; $h = $b.Height * $script:over
      $g.DrawImage($script:pages[$script:page], [single](-$hx - ($w - $b.Width) / 2), [single](-$hy - ($h - $b.Height) / 2), [single]$w, [single]$h)
      $script:page++
      $e.HasMorePages = ($script:page -lt $script:pages.Count)
    })
  $doc.Print()
  $doc.Dispose()
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Log '-' 'start' "listening on $Port$(if ($DryRun) { ' (dry run)' })"

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $jobId = '-'
  try {
    $req = $ctx.Request
    $origin = $req.Headers['Origin']
    if ($origin -and -not ($Allowed -contains $origin)) { Send $ctx 403 @{ error = 'ORIGIN' }; continue }
    if ($req.HttpMethod -eq 'OPTIONS') { Send $ctx 204 $null; continue }
    $path = $req.Url.AbsolutePath
    if ($req.HttpMethod -eq 'GET' -and $path -eq '/status') {
      # Not $roles: PowerShell names ignore case, and that would overwrite $Roles.
      $states = @{}
      foreach ($r in $Roles) { $states[$r] = Get-RoleState $r }
      Send $ctx 200 @{ agent = 3; roles = $states; printers = @(Get-Installed) }; continue
    }
    if ($req.HttpMethod -eq 'POST' -and $path -eq '/config') {
      if ($req.Headers['Authorization'] -ne "Bearer $Token") { Send $ctx 401 @{ error = 'BAD_TOKEN' }; continue }
      $body = (New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json
      foreach ($p in $body.PSObject.Properties) {
        if (-not ($Roles -contains $p.Name)) { continue }
        if ($p.Value) { $Chosen[$p.Name] = [string]$p.Value } else { $Chosen.Remove($p.Name) }
      }
      ($Chosen | ConvertTo-Json -Compress) | Set-Content -Encoding UTF8 -Path $ConfigFile
      Write-Log '-' 'config' (($Chosen.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '; ')
      Send $ctx 200 @{ ok = $true }; continue
    }
    if ($req.HttpMethod -ne 'POST' -or $path -ne '/print') { Send $ctx 404 @{ error = 'NOT_FOUND' }; continue }
    if ($req.Headers['Authorization'] -ne "Bearer $Token") { Send $ctx 401 @{ error = 'BAD_TOKEN' }; continue }

    $body = (New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json
    $jobId = [string]$body.jobId
    # The card page of the first version sent { front, back }.
    $role = if ($body.role) { [string]$body.role } else { 'card' }
    $images = if ($body.pages) { @($body.pages) } else { @($body.front, $body.back) | Where-Object { $_ } }
    if (-not $jobId) { Send $ctx 400 @{ status = 'failed'; error = 'NO_JOB_ID' }; continue }
    if (-not ($Roles -contains $role)) { Send $ctx 400 @{ jobId = $jobId; status = 'failed'; error = 'UNKNOWN_ROLE' }; continue }
    if ($images.Count -eq 0) { Send $ctx 400 @{ jobId = $jobId; status = 'failed'; error = 'NO_PAGES' }; continue }
    if ($Printed.ContainsKey($jobId)) { Send $ctx 200 @{ jobId = $jobId; status = 'sent'; repeated = $true }; continue }
    $state = Get-RoleState $role
    if (-not $state.ready) {
      Write-Log $jobId 'failed' "$role $($state.error)"
      Send $ctx 409 @{ jobId = $jobId; status = 'failed'; error = $state.error }; continue
    }
    $copies = [Math]::Max(1, [Math]::Min(50, [int]$body.copies))
    $pages = @($images | ForEach-Object { Read-Page $_ })
    try {
      if ($DryRun) {
        $out = Join-Path $Dir 'dryrun'
        New-Item -ItemType Directory -Force -Path $out | Out-Null
        for ($i = 0; $i -lt $pages.Count; $i++) {
          [IO.File]::WriteAllBytes((Join-Path $out ("{0}-{1}-{2}.png" -f $role, $jobId, ($i + 1))), $pages[$i])
        }
      }
      else {
        for ($c = 0; $c -lt $copies; $c++) { Invoke-Print $role $state.printer $pages ([double]$body.widthMm) ([double]$body.heightMm) }
      }
    }
    finally { if (-not $DryRun) { $pages | ForEach-Object { $_.Dispose() } } }
    $Printed[$jobId] = $true
    Write-Log $jobId 'sent' "$role $($pages.Count) page(s) x $copies on $($state.printer)"
    Send $ctx 200 @{ jobId = $jobId; status = 'sent'; printer = $state.printer; error = $null }
  }
  catch {
    $msg = $_.Exception.Message
    Write-Log $jobId 'failed' $msg
    try { Send $ctx 500 @{ jobId = $jobId; status = 'failed'; error = 'PRINT_FAILED'; detail = $msg } } catch { }
  }
}
