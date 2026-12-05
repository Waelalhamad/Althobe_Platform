# Kashkha card print agent (ADR-021, phase 2).
# Runs on the Windows PC beside the Evolis printer and listens on localhost only. The system's
# member page sends it the two card faces (PNG, 1017 x 648 = 85.6 x 54 mm at 300 dpi); it prints
# them double-sided with the settings that left no white edge (CR80 216 x 339, 300 dpi, landscape,
# no margins, drawn 1% over the page). It knows nothing about the card's design.
#   GET  /status  the printer's state
#   POST /print   { jobId, front, back, copies }  with  Authorization: Bearer <token>
param([int]$Port = 9123, [string]$Printer = 'Evolis Primacy 2')

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Token = (Get-Content (Join-Path $Dir 'token.txt') -Raw).Trim()
$LogFile = Join-Path $Dir 'jobs.log'
# Any page open on this PC can call localhost: only the system may.
$Allowed = @('https://system.arabthob.com', 'http://localhost:5180')
$Evocom = 'C:\Program Files\Evolis Card Printer 2\Evolis Premium Suite 2\tools\evocom.exe'

# Jobs already printed: the same jobId (a double click, a retry) never prints a second card.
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
    $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 4))
    $r.ContentType = 'application/json; charset=utf-8'
    $r.ContentLength64 = $bytes.Length
    $r.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $r.Close()
}

function Get-PrinterState {
  $installed = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters) -contains $Printer
  $raw = ''
  if ($installed -and (Test-Path $Evocom)) {
    try { $raw = (& $Evocom -p $Printer -status 2>&1 | Out-String).Trim() } catch { $raw = $_.Exception.Message }
  }
  # Evolis status flags (evocom -status). Names to confirm on the real printer.
  $ribbon = if ($raw -match 'RIBBON_ENDED|NO_RIBBON|RIBBON_END') { 'out' } elseif ($raw -match 'RIBBON_NEAR_END') { 'low' } else { 'ok' }
  $cards = if ($raw -match 'FEEDER_EMPTY') { 'empty' } elseif ($raw -match 'FEEDER_NEAR_EMPTY') { 'low' } else { 'ok' }
  $err = $null
  if (-not $installed) { $err = 'NOT_INSTALLED' }
  elseif ($raw -match 'COVER_OPEN') { $err = 'COVER_OPEN' }
  elseif ($raw -match 'JAM') { $err = 'CARD_JAM' }
  elseif ($raw -match 'OFFLINE|NOT_CONNECTED|PRINTER_OFFLINE') { $err = 'OFFLINE' }
  elseif ($ribbon -eq 'out') { $err = 'RIBBON_OUT' }
  elseif ($cards -eq 'empty') { $err = 'NO_CARDS' }
  return @{ printer = $Printer; installed = $installed; ready = ($null -eq $err); ribbon = $ribbon; cards = $cards; error = $err; raw = $raw }
}

function Invoke-CardPrint([System.Drawing.Image[]]$faces) {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.DocumentName = 'Kashkha member card'
  $doc.PrinterSettings.PrinterName = $Printer
  $size = $doc.PrinterSettings.PaperSizes | Where-Object { $_.Width -eq 216 -and $_.Height -eq 339 } | Select-Object -First 1
  if ($size) { $doc.DefaultPageSettings.PaperSize = $size }
  $res = $doc.PrinterSettings.PrinterResolutions | Where-Object { $_.X -eq 300 -and $_.Y -eq 300 } | Select-Object -First 1
  if ($res) { $doc.DefaultPageSettings.PrinterResolution = $res }
  if ($faces.Count -gt 1) { $doc.PrinterSettings.Duplex = [System.Drawing.Printing.Duplex]::Horizontal }
  $doc.DefaultPageSettings.Landscape = $true
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false
  $script:faces = $faces
  $script:page = 0
  $doc.add_PrintPage({
      param($s, $e)
      $g = $e.Graphics
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $hx = $e.PageSettings.HardMarginX; $hy = $e.PageSettings.HardMarginY
      $b = $e.PageBounds
      # Over the whole page plus 1%, so no hairline is left at the edges.
      $w = $b.Width * 1.01; $h = $b.Height * 1.01
      $g.DrawImage($script:faces[$script:page], [single](-$hx - ($w - $b.Width) / 2), [single](-$hy - ($h - $b.Height) / 2), [single]$w, [single]$h)
      $script:page++
      $e.HasMorePages = ($script:page -lt $script:faces.Count)
    })
  $doc.Print()
  $doc.Dispose()
}

function Read-Face([string]$base64) {
  $img = [System.Drawing.Image]::FromStream((New-Object IO.MemoryStream(, [Convert]::FromBase64String($base64))))
  if ($img.Width -ne 1017 -or $img.Height -ne 648) { $img.Dispose(); throw 'BAD_SIZE' }
  return $img
}

$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Log '-' 'start' "listening on $Port for $Printer"

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $jobId = '-'
  try {
    $req = $ctx.Request
    $origin = $req.Headers['Origin']
    if ($origin -and -not ($Allowed -contains $origin)) { Send $ctx 403 @{ error = 'ORIGIN' }; continue }
    if ($req.HttpMethod -eq 'OPTIONS') { Send $ctx 204 $null; continue }
    $path = $req.Url.AbsolutePath
    if ($req.HttpMethod -eq 'GET' -and $path -eq '/status') { Send $ctx 200 (Get-PrinterState); continue }
    if ($req.HttpMethod -ne 'POST' -or $path -ne '/print') { Send $ctx 404 @{ error = 'NOT_FOUND' }; continue }
    if ($req.Headers['Authorization'] -ne "Bearer $Token") { Send $ctx 401 @{ error = 'BAD_TOKEN' }; continue }

    $body = (New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)).ReadToEnd() | ConvertFrom-Json
    $jobId = [string]$body.jobId
    if (-not $jobId) { Send $ctx 400 @{ status = 'failed'; error = 'NO_JOB_ID' }; continue }
    if ($Printed.ContainsKey($jobId)) { Send $ctx 200 @{ jobId = $jobId; status = 'sent'; repeated = $true }; continue }
    $state = Get-PrinterState
    if (-not $state.ready) {
      Write-Log $jobId 'failed' $state.error
      Send $ctx 409 @{ jobId = $jobId; status = 'failed'; error = $state.error }; continue
    }
    $faces = @(Read-Face $body.front)
    if ($body.back) { $faces += Read-Face $body.back }
    $copies = [Math]::Max(1, [Math]::Min(5, [int]$body.copies))
    try { for ($i = 0; $i -lt $copies; $i++) { Invoke-CardPrint $faces } }
    finally { $faces | ForEach-Object { $_.Dispose() } }
    $Printed[$jobId] = $true
    Write-Log $jobId 'sent' "$copies card(s)"
    Send $ctx 200 @{ jobId = $jobId; status = 'sent'; error = $null }
  }
  catch {
    $msg = $_.Exception.Message
    $code = if ($msg -eq 'BAD_SIZE') { 'BAD_SIZE' } else { 'PRINT_FAILED' }
    Write-Log $jobId 'failed' $msg
    try { Send $ctx 500 @{ jobId = $jobId; status = 'failed'; error = $code; detail = $msg } } catch { }
  }
}
