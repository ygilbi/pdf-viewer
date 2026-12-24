<#
.SYNOPSIS
  Smoke test for the Advanced PDF NSIS installer (per-user install; up to 0.4.x the app was "PDF Viewer").

.DESCRIPTION
  1. Runs the installer silently (/S), waits for the uninstall registry entry and
     asserts the installer did not open Windows Settings.
  2. Locates the install dir from HKCU\...\Uninstall\* (DisplayName "Advanced PDF*", or "PDF Viewer*" for versions before the rename).
  3. Asserts PDFViewer.exe, the file-association registry keys, and the DefaultIcon .ico.
  4. Launches PDFViewer.exe with a PDF, checks the process and window title, takes a screenshot.
     Then launches it again with PDF_VIEWER_CAPTURE: the one-time "make Advanced PDF the
     default?" dialog must be showing (first run), and %APPDATA%\Advanced PDF\prefs.json
     must not exist yet (it is written only when the user answers).
  4c. Update / rollback (when -PreviousInstaller is given, e.g. the latest published release):
     installs the previous version over this one exactly as the in-app update manager does
     (`/S --updated`, desktop/shellUpdater.cjs), asserts the installed version went back and the
     .pdf registrations survived; then installs this version again the same way and asserts it is back.
  5. Kills the app, runs the uninstaller silently and asserts the keys are removed.
  6. The installer window: a normal (non-silent) run, pressing its buttons like a person would:
     welcome -> install -> finish, with screenshots installer-1-welcome / -2-progress / -3-finish.png;
     asserts the finish page starts the app, then uninstalls silently again. The screen is
     recorded meanwhile (installer-demo-frames.zip, also base64 in the log) for a demo video.
  Prints a summary table (also to $env:GITHUB_STEP_SUMMARY) and exits 1 on any failure.

  Compatible with Windows PowerShell 5.1 and PowerShell 7+. ASCII only on purpose.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File desktop\test\smoke.ps1 -Installer desktop\release\Advanced-PDF-Setup-1.0.0.exe -Pdf public\demo-facade.pdf -OutDir smoke-out
#>
[CmdletBinding()]
param(
  [string]$Installer = '',
  [string]$Pdf = '',
  [string]$OutDir = '',
  [string]$PreviousInstaller = '',
  [int]$LaunchWaitSeconds = 10,
  [int]$TimeoutSeconds = 120
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not $Installer) {
  $found = Get-ChildItem -Path (Join-Path $RepoRoot 'desktop\release\*') -Include 'Advanced-PDF-Setup-*.exe', 'PDF-Viewer-Setup-*.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($found) { $Installer = $found.FullName }
}
if (-not $Pdf) { $Pdf = Join-Path $RepoRoot 'public\demo-facade.pdf' }
if (-not $OutDir) { $OutDir = Join-Path $RepoRoot 'desktop\test\out' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$ProductName = 'Advanced PDF'
# The name before 0.5.0 (rollback target installs may still use it).
$LegacyProductName = 'PDF Viewer'
$ExeName = 'PDFViewer.exe'
$ProgId = 'PDFViewer.Document'
$UninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$ProgIdKey = "HKCU:\Software\Classes\$ProgId"
$DefaultIconKey = "$ProgIdKey\DefaultIcon"
$OpenCommandKey = "$ProgIdKey\shell\open\command"
$OpenWithKey = 'HKCU:\Software\Classes\.pdf\OpenWithProgids'
$CapabilitiesKey = 'HKCU:\Software\PDFViewer\Capabilities'
$FileAssocKey = "$CapabilitiesKey\FileAssociations"
$RegisteredAppsKey = 'HKCU:\Software\RegisteredApplications'
$CapabilitiesPath = 'Software\PDFViewer\Capabilities'
# Electron userData (app name "Advanced PDF"): the one-time default-app answer lives here.
$PrefsFile = Join-Path $env:APPDATA 'Advanced PDF\prefs.json'
$PrefsBackup = "$PrefsFile.smoke-bak"

# ---------------------------------------------------------------- helpers
$script:Results = New-Object System.Collections.ArrayList

function Add-Result {
  param([string]$Check, [string]$Status, [string]$Detail = '')
  [void]$script:Results.Add([pscustomobject]@{ Check = $Check; Result = $Status; Detail = $Detail })
  $line = '[{0}] {1}' -f $Status, $Check
  if ($Detail) { $line = "$line -- $Detail" }
  Write-Host $line
}

function Assert-True {
  param([string]$Check, [bool]$Condition, [string]$Detail = '')
  if ($Condition) { Add-Result $Check 'PASS' $Detail } else { Add-Result $Check 'FAIL' $Detail }
  return $Condition
}

# Returns the value (string) or $null when the key or value does not exist. '' = default value.
function Get-RegValue {
  param([string]$Path, [string]$Name)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $key = Get-Item -LiteralPath $Path
  $names = @($key.GetValueNames())
  if ($Name -eq '') {
    if (-not ($names -contains '')) { return $null }
  } elseif (-not ($names -contains $Name)) {
    return $null
  }
  return [string]$key.GetValue($Name)
}

function Get-UninstallEntry {
  if (-not (Test-Path -LiteralPath $UninstallRoot)) { return $null }
  foreach ($k in Get-ChildItem -LiteralPath $UninstallRoot) {
    $dn = [string]$k.GetValue('DisplayName')
    foreach ($n in @($ProductName, $LegacyProductName)) { if ($dn -eq $n -or $dn -like "$n *") { return $k } }
  }
  return $null
}

function Get-InstalledVersion {
  $e = Get-UninstallEntry
  if ($e) { return [string]$e.GetValue('DisplayVersion') }
  return ''
}

function Version-FromInstaller {
  param([string]$Path)
  if ((Split-Path -Leaf $Path) -match '(?:PDF-Viewer|Advanced-PDF)-Setup-(\d+\.\d+\.\d+)\.exe$') { return $Matches[1] }
  return ''
}

function Install-AsUpdate {
  # The update manager's command line, minus --force-run (no app window in CI).
  param([string]$Path)
  $p = Start-Process -FilePath $Path -ArgumentList '/S', '--updated' -PassThru
  $null = $p.Handle
  $p.WaitForExit()
  return $p.ExitCode
}

function Wait-Until {
  param([scriptblock]$Condition, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return [bool](& $Condition)
}

# Splits '"C:\path\x.exe" /a /b' or 'C:\path\x.exe /a' into exe + args.
function Split-CommandLine {
  param([string]$CommandLine)
  $c = $CommandLine.Trim()
  if ($c.StartsWith('"')) {
    $end = $c.IndexOf('"', 1)
    return @($c.Substring(1, $end - 1), $c.Substring($end + 1).Trim())
  }
  $m = [regex]::Match($c, '^(.+?\.exe)\s*(.*)$', 'IgnoreCase')
  if ($m.Success) { return @($m.Groups[1].Value, $m.Groups[2].Value) }
  return @($c, '')
}

function Stop-App {
  Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  [void](Wait-Until { -not (Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue) } 15)
}

function Save-Screenshot {
  param([string]$Path)
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
}

# Win32 helpers for the interactive walkthrough (press the wizard's buttons without focus / SendKeys).
function Initialize-Win32 {
  if (-not ('Pdfv.Win32' -as [type])) {
    Add-Type -Namespace 'Pdfv' -Name 'Win32' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetDlgItem(System.IntPtr hDlg, int id);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr SendMessage(System.IntPtr hWnd, int msg, System.IntPtr w, System.IntPtr l);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr hWnd, int msg, System.IntPtr w, System.IntPtr l);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowEnabled(System.IntPtr hWnd);
'@
  }
}

# Clicks a button of the NSIS wizard (1 = Next / Install / Finish, 2 = Cancel).
function Press-WizardButton {
  param([System.IntPtr]$Window, [int]$Id)
  $btn = [Pdfv.Win32]::GetDlgItem($Window, $Id)
  if ($btn -eq [System.IntPtr]::Zero) { return $false }
  [void][Pdfv.Win32]::PostMessage($btn, 0x00F5, [System.IntPtr]::Zero, [System.IntPtr]::Zero)  # BM_CLICK
  return $true
}

# Screen recorder for the installer demo: a background job saves a JPEG of the screen 4 times a
# second into $Dir until $Dir\stop exists. Frames end up in the smoke-screenshot artifact
# (installer-demo-frames.zip) and, base64 between PDFV-DEMO markers, in the job log.
function Start-ScreenRecorder {
  param([string]$Dir)
  Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  return Start-Job -ArgumentList $Dir -ScriptBlock {
    param($Dir)
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $enc = New-Object System.Drawing.Imaging.EncoderParameters 1
    $enc.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 72L
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $i = 0
    while (-not (Test-Path -LiteralPath (Join-Path $Dir 'stop')) -and $i -lt 600) {
      $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
        $bmp.Save((Join-Path $Dir ('f{0:D4}.jpg' -f $i)), $codec, $enc)
      } catch { } finally { $g.Dispose(); $bmp.Dispose() }
      $i++
      Start-Sleep -Milliseconds 250
    }
  }
}

function Stop-ScreenRecorder {
  param($Job, [string]$Dir)
  New-Item -ItemType File -Force -Path (Join-Path $Dir 'stop') | Out-Null
  [void](Wait-Job $Job -Timeout 20)
  Remove-Job $Job -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath (Join-Path $Dir 'stop') -Force -ErrorAction SilentlyContinue
  $frames = @(Get-ChildItem -LiteralPath $Dir -Filter 'f*.jpg')
  if ($frames.Count -eq 0) { Add-Result 'Installer demo recording' 'WARN' 'no frames'; return }
  $zip = Join-Path $OutDir 'installer-demo-frames.zip'
  Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
  Compress-Archive -Path (Join-Path $Dir 'f*.jpg') -DestinationPath $zip
  $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($zip))
  Write-Host 'PDFV-DEMO-BEGIN'
  for ($o = 0; $o -lt $b64.Length; $o += 4000) { Write-Host ('PDFV-DEMO ' + $b64.Substring($o, [Math]::Min(4000, $b64.Length - $o))) }
  Write-Host 'PDFV-DEMO-END'
  Add-Result 'Installer demo recording' 'PASS' ("{0} frames, {1:N0} KB" -f $frames.Count, ((Get-Item $zip).Length / 1KB))
}

# 6. A normal double-click install: welcome -> install -> finish (with "run Advanced PDF" ticked),
# screenshots of each page in $OutDir\installer-*.png, then a silent uninstall again.
function Test-InstallerWindow {
  Initialize-Win32
  Stop-App
  $recDir = Join-Path $env:TEMP 'pdfv-installer-demo'
  $rec = Start-ScreenRecorder $recDir
  Start-Sleep -Seconds 1
  $p = Start-Process -FilePath $Installer -PassThru
  $null = $p.Handle
  # The wizard window (not NSIS's "verifying installer" box): it has the Next button (id 1).
  $hasWindow = Wait-Until {
    $p.Refresh()
    ($p.MainWindowHandle -ne [System.IntPtr]::Zero) -and ([Pdfv.Win32]::GetDlgItem($p.MainWindowHandle, 1) -ne [System.IntPtr]::Zero)
  } 60
  if (-not (Assert-True 'Installer window opens (interactive run)' $hasWindow ("pid {0}" -f $p.Id))) {
    $p | Stop-Process -Force -ErrorAction SilentlyContinue
    Stop-ScreenRecorder $rec $recDir
    return
  }
  $hwnd = $p.MainWindowHandle
  [void][Pdfv.Win32]::SetForegroundWindow($hwnd)
  Start-Sleep -Seconds 3
  Save-Screenshot (Join-Path $OutDir 'installer-1-welcome.png')
  Add-Result 'Installer page: welcome' 'PASS' 'installer-1-welcome.png'
  [void](Press-WizardButton $hwnd 1)
  Start-Sleep -Milliseconds 1500
  Save-Screenshot (Join-Path $OutDir 'installer-2-progress.png')
  $installed = Wait-Until { $null -ne (Get-UninstallEntry) } $TimeoutSeconds
  [void](Assert-True 'Interactive install registered the app' $installed (Get-InstalledVersion))
  # The finish page: Next turns back on once the files are in.
  $nextBtn = [Pdfv.Win32]::GetDlgItem($hwnd, 1)
  [void](Wait-Until { [Pdfv.Win32]::IsWindowEnabled($nextBtn) } 60)
  Start-Sleep -Seconds 3
  Save-Screenshot (Join-Path $OutDir 'installer-3-finish.png')
  Add-Result 'Installer page: finish' 'PASS' 'installer-3-finish.png'
  [void](Press-WizardButton $hwnd 1)
  $closed = Wait-Until { $p.HasExited } 30
  [void](Assert-True 'Finish closes the installer' $closed ("exit code {0}" -f $(if ($p.HasExited) { $p.ExitCode } else { 'running' })))
  $ran = Wait-Until { [bool](Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue) } 30
  [void](Assert-True 'Finish page runs Advanced PDF (checkbox ticked by default)' $ran '')
  Start-Sleep -Seconds 6
  Stop-ScreenRecorder $rec $recDir
  Stop-App
  $e = Get-UninstallEntry
  if ($e) {
    $dir = ([string]$e.GetValue('InstallLocation')).Trim('"')
    Add-Result 'Interactive install dir' 'PASS' $dir
    $cmd = [string]$e.GetValue('QuietUninstallString')
    if (-not $cmd) { $cmd = ([string]$e.GetValue('UninstallString')) + ' /S' }
    $parts = Split-CommandLine $cmd
    $u = Start-Process -FilePath $parts[0] -ArgumentList $parts[1] -PassThru
    $null = $u.Handle
    $u.WaitForExit()
    $gone = Wait-Until { $null -eq (Get-UninstallEntry) } $TimeoutSeconds
    [void](Assert-True 'Uninstall after the interactive install' $gone $cmd)
  }
}

function Write-Summary {
  Write-Host ''
  Write-Host '==================== SMOKE TEST SUMMARY ===================='
  $script:Results | Format-Table -AutoSize -Wrap Check, Result, Detail | Out-String -Width 400 | Write-Host
  $fails = @($script:Results | Where-Object { $_.Result -eq 'FAIL' }).Count
  $passes = @($script:Results | Where-Object { $_.Result -eq 'PASS' }).Count
  $warns = @($script:Results | Where-Object { $_.Result -eq 'WARN' }).Count
  Write-Host ("PASS: {0}   FAIL: {1}   WARN: {2}" -f $passes, $fails, $warns)
  if ($env:GITHUB_STEP_SUMMARY) {
    $md = New-Object System.Collections.ArrayList
    [void]$md.Add('## Windows installer smoke test')
    [void]$md.Add('')
    [void]$md.Add(("**PASS:** {0} &nbsp; **FAIL:** {1} &nbsp; **WARN:** {2}" -f $passes, $fails, $warns))
    [void]$md.Add('')
    [void]$md.Add('| Check | Result | Detail |')
    [void]$md.Add('|---|---|---|')
    foreach ($r in $script:Results) {
      $d = ($r.Detail -replace '\|', '\|' -replace "`r?`n", ' ')
      [void]$md.Add(('| {0} | {1} | `{2}` |' -f $r.Check, $r.Result, $d))
    }
    Add-Content -Path $env:GITHUB_STEP_SUMMARY -Value ($md -join "`n") -Encoding UTF8
  }
  return $fails
}

# ---------------------------------------------------------------- run
$exitCode = 0
$migrationTest = $false
try {
  # ---- 0. inputs
  if (-not (Assert-True 'Installer file exists' ($Installer -and (Test-Path -LiteralPath $Installer)) "$Installer")) { throw 'No installer' }
  $Installer = (Resolve-Path -LiteralPath $Installer).Path
  [void](Assert-True 'Test PDF exists' (Test-Path -LiteralPath $Pdf) "$Pdf")
  if (Get-UninstallEntry) { Add-Result 'Clean machine before install' 'WARN' 'An existing Advanced PDF / PDF Viewer install was found' }
  # First-run behaviour needs no stored answer; keep a developer's own answer aside and restore it at the end.
  if (Test-Path -LiteralPath $PrefsFile) {
    Move-Item -LiteralPath $PrefsFile -Destination $PrefsBackup -Force
    Add-Result 'No stored default-app answer before test' 'WARN' "moved aside: $PrefsFile"
  }

  # ---- 0b. data from before the rename: %APPDATA%\PDF Viewer is copied to %APPDATA%\Advanced PDF
  # on the first start (desktop/main.cjs migrateUserData). Only on a machine without either folder.
  $LegacyDir = Join-Path $env:APPDATA $LegacyProductName
  $NewDir = Join-Path $env:APPDATA $ProductName
  $probeName = 'smoke-migration-probe.txt'
  $migrationTest = (-not (Test-Path -LiteralPath $LegacyDir)) -and (-not (Test-Path -LiteralPath $NewDir))
  if ($migrationTest) {
    New-Item -ItemType Directory -Force -Path $LegacyDir | Out-Null
    Set-Content -LiteralPath (Join-Path $LegacyDir $probeName) -Value 'measurements live here' -Encoding ASCII
  } else {
    Add-Result 'Data folder migration (PDF Viewer -> Advanced PDF)' 'WARN' 'skipped: a data folder already exists'
  }

  # ---- 1. silent install
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $p = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru
  $null = $p.Handle  # keeps ExitCode available on Windows PowerShell 5.1
  $p.WaitForExit()
  $registered = Wait-Until { $null -ne (Get-UninstallEntry) } $TimeoutSeconds
  [void](Assert-True 'Silent install (/S) finished' ($p.ExitCode -eq 0) ("exit code {0}, {1:N0}s" -f $p.ExitCode, $sw.Elapsed.TotalSeconds))
  # The installer must not open Settings any more (the app asks once, in-app). /S never did; the
  # workflow also greps installer.nsh for a shell-execute step, which covers interactive installs.
  Start-Sleep -Seconds 2
  $settingsProcs = @(Get-Process -Name 'SystemSettings' -ErrorAction SilentlyContinue)
  [void](Assert-True 'Installer did not open Settings (no SystemSettings process)' ($settingsProcs.Count -eq 0) ("{0} process(es)" -f $settingsProcs.Count))
  $settingsProcs | Stop-Process -Force -ErrorAction SilentlyContinue
  if (-not (Assert-True 'Uninstall entry registered (HKCU)' $registered 'DisplayName like "Advanced PDF*"')) { throw 'Not installed' }

  # ---- 2. install dir
  $entry = Get-UninstallEntry
  $installDir = [string]$entry.GetValue('InstallLocation')
  $uninstallCmd = [string]$entry.GetValue('QuietUninstallString')
  if (-not $uninstallCmd) { $uninstallCmd = [string]$entry.GetValue('UninstallString') }
  if (-not $installDir -and $uninstallCmd) { $installDir = Split-Path -Parent (Split-CommandLine $uninstallCmd)[0] }
  $installDir = $installDir.Trim('"').TrimEnd('\')
  Add-Result 'Install dir located' 'PASS' $installDir
  $exe = Join-Path $installDir $ExeName
  [void](Assert-True "$ExeName exists" (Test-Path -LiteralPath $exe) $exe)

  # ---- 3. registry contract
  $icon = Get-RegValue $DefaultIconKey ''
  [void](Assert-True 'ProgID DefaultIcon set' ($null -ne $icon -and $icon -like '*file-pdf.ico*') "$icon")
  $iconPath = ''
  if ($icon) { $iconPath = (($icon -replace ',\s*-?\d+\s*$', '').Trim()).Trim('"') }
  $expectedIcon = Join-Path $installDir 'resources\file-pdf.ico'
  [void](Assert-True 'DefaultIcon points into install dir' ($iconPath -and ($iconPath -ieq $expectedIcon)) "expected $expectedIcon")
  $iconOk = $false
  $iconDetail = $iconPath
  if ($iconPath -and (Test-Path -LiteralPath $iconPath)) {
    $bytes = [System.IO.File]::ReadAllBytes($iconPath)
    $iconOk = ($bytes.Length -ge 6 -and $bytes[0] -eq 0 -and $bytes[1] -eq 0 -and $bytes[2] -eq 1 -and $bytes[3] -eq 0)
    $count = 0
    if ($bytes.Length -ge 6) { $count = [int]$bytes[4] + 256 * [int]$bytes[5] }
    $iconDetail = "$iconPath ($($bytes.Length) bytes, $count image(s))"
  }
  [void](Assert-True 'DefaultIcon file is a valid .ico (00 00 01 00)' $iconOk $iconDetail)

  $cmd = Get-RegValue $OpenCommandKey ''
  [void](Assert-True 'shell\open\command uses PDFViewer.exe' ($null -ne $cmd -and $cmd -like "*$ExeName*") "$cmd")
  [void](Assert-True '.pdf\OpenWithProgids has PDFViewer.Document' ($null -ne (Get-RegValue $OpenWithKey $ProgId)) $OpenWithKey)
  $assoc = Get-RegValue $FileAssocKey '.pdf'
  [void](Assert-True 'Capabilities\FileAssociations .pdf' ($assoc -eq $ProgId) "$assoc")
  $regApp = Get-RegValue $RegisteredAppsKey $ProductName
  [void](Assert-True 'RegisteredApplications "Advanced PDF"' ($regApp -eq $CapabilitiesPath) "$regApp")

  # ---- 4. launch with a PDF
  if (Test-Path -LiteralPath $exe) {
    $pdfFull = (Resolve-Path -LiteralPath $Pdf).Path
    $app = Start-Process -FilePath $exe -ArgumentList ('"{0}"' -f $pdfFull) -PassThru
    Start-Sleep -Seconds $LaunchWaitSeconds
    $titled = $null
    $gotTitle = Wait-Until {
      $script:titled = Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowTitle -like '*Advanced PDF*' } | Select-Object -First 1
      $null -ne $script:titled
    } 30
    $alive = $null -ne (Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue)
    [void](Assert-True 'App process alive after launch' $alive ("started pid {0}" -f $app.Id))
    if ($migrationTest) {
      $copied = Wait-Until { Test-Path -LiteralPath (Join-Path $NewDir $probeName) } 20
      $listing = if (Test-Path -LiteralPath $NewDir) { (Get-ChildItem -LiteralPath $NewDir -Force -Name) -join ', ' } else { '(no folder)' }
      [void](Assert-True 'Data folder migration (PDF Viewer -> Advanced PDF)' $copied ("{0} | contents: {1}" -f (Join-Path $NewDir $probeName), $listing))
      [void](Assert-True 'Old data folder kept (rollback still finds it)' (Test-Path -LiteralPath (Join-Path $LegacyDir $probeName)) $LegacyDir)
    }
    $titles = (Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } |
      ForEach-Object { $_.MainWindowTitle }) -join ' / '
    [void](Assert-True 'Window title contains "Advanced PDF"' $gotTitle "$titles")

    $shot = Join-Path $OutDir 'app-screenshot.png'
    try {
      Save-Screenshot $shot
      Add-Result 'Screenshot saved' 'PASS' $shot
    } catch {
      Add-Result 'Screenshot saved' 'WARN' $_.Exception.Message
    }
    Stop-App
    [void](Assert-True 'prefs.json not written without an answer' (-not (Test-Path -LiteralPath $PrefsFile)) $PrefsFile)

    # ---- 4b. first-run capture: the one-time default-app question is showing
    $firstRun = Join-Path $OutDir 'first-run-default-dialog.png'
    $firstRunJson = "$firstRun.json"
    Remove-Item -LiteralPath $firstRun, $firstRunJson -Force -ErrorAction SilentlyContinue
    $env:PDF_VIEWER_CAPTURE = $firstRun
    $env:PDF_VIEWER_CAPTURE_DELAY_MS = '8000'
    $env:PDF_VIEWER_CAPTURE_QUIT = '1'
    try {
      $cap = Start-Process -FilePath $exe -PassThru
    } finally {
      Remove-Item Env:PDF_VIEWER_CAPTURE, Env:PDF_VIEWER_CAPTURE_DELAY_MS, Env:PDF_VIEWER_CAPTURE_QUIT -ErrorAction SilentlyContinue
    }
    [void](Wait-Until { Test-Path -LiteralPath $firstRunJson } 60)
    [void](Wait-Until { -not (Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue) } 20)
    Stop-App
    $info = $null
    if (Test-Path -LiteralPath $firstRunJson) { $info = Get-Content -LiteralPath $firstRunJson -Raw | ConvertFrom-Json }
    if ($info) {
      $title = [string]$info.defaultAppDialogTitle
      [void](Assert-True 'First run shows the one-time default-app dialog' ([bool]$info.defaultAppDialog -and $title -like '*Advanced PDF*') ("screenshot {0}" -f $firstRun))
      [void](Assert-True 'Answer not stored before the user answers' ((-not [bool]$info.prefsFileExists) -and ($null -eq $info.defaultPdfPrompt)) ("prefsFileExists={0}" -f $info.prefsFileExists))
    } else {
      Add-Result 'First run shows the one-time default-app dialog' 'FAIL' "no capture at $firstRunJson"
    }
  } else {
    Add-Result 'Launch app' 'FAIL' 'skipped: exe missing'
  }

  # ---- 4c. update / rollback, the way the in-app update manager runs the installer
  if ($PreviousInstaller) {
    $cur = Version-FromInstaller $Installer
    $prev = Version-FromInstaller $PreviousInstaller
    if (-not (Test-Path -LiteralPath $PreviousInstaller)) {
      Add-Result 'Rollback to the previous version' 'FAIL' "missing $PreviousInstaller"
    } elseif (-not $prev -or -not $cur -or $prev -eq $cur) {
      Add-Result 'Rollback to the previous version' 'WARN' "skipped: previous '$prev', this '$cur'"
    } else {
      Stop-App
      $code = Install-AsUpdate $PreviousInstaller
      $back = Wait-Until { (Get-InstalledVersion) -eq $prev } $TimeoutSeconds
      [void](Assert-True "Rollback: $cur -> $prev (/S --updated)" $back ("exit code {0}, installed {1}" -f $code, (Get-InstalledVersion)))
      [void](Assert-True 'Rollback kept the .pdf registration' ($null -ne (Get-RegValue $OpenWithKey $ProgId)) $OpenWithKey)
      $code = Install-AsUpdate (Resolve-Path -LiteralPath $Installer).Path
      $fwd = Wait-Until { (Get-InstalledVersion) -eq $cur } $TimeoutSeconds
      [void](Assert-True "Update: $prev -> $cur (/S --updated)" $fwd ("exit code {0}, installed {1}" -f $code, (Get-InstalledVersion)))
      $icon2 = Get-RegValue $DefaultIconKey ''
      [void](Assert-True 'Update kept the file icon registration' ($null -ne $icon2 -and $icon2 -like '*file-pdf.ico*') "$icon2")
      [void](Assert-True 'Update kept Capabilities\FileAssociations .pdf' ((Get-RegValue $FileAssocKey '.pdf') -eq $ProgId) $FileAssocKey)
      Stop-App

      # The same, from the previous version with its window OPEN and with --force-run: the installer
      # must close the app, update it and start the new one.
      [void](Install-AsUpdate $PreviousInstaller)
      [void](Wait-Until { (Get-InstalledVersion) -eq $prev } $TimeoutSeconds)
      $oldApp = Start-Process -FilePath $exe -PassThru
      [void](Wait-Until { [bool](Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Advanced PDF*' }) } 30)
      $u = Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -ArgumentList '/S', '--updated', '--force-run' -PassThru
      $null = $u.Handle
      $u.WaitForExit()
      [void](Assert-True "Update with the app open: $prev -> $cur" ((Get-InstalledVersion) -eq $cur) ("exit code {0}, installed {1}" -f $u.ExitCode, (Get-InstalledVersion)))
      $restarted = Wait-Until { [bool](Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $oldApp.Id -and $_.MainWindowTitle -like '*Advanced PDF*' }) } 60
      [void](Assert-True 'The updated app started again by itself' ($restarted -and $oldApp.HasExited) '')
      Start-Sleep -Seconds 5
      [void](Assert-True 'The updated app stays open' ([bool](Get-Process -Name 'PDFViewer' -ErrorAction SilentlyContinue)) '')
      Stop-App
    }
  }

  # ---- 5. silent uninstall
  if ($uninstallCmd) {
    $parts = Split-CommandLine $uninstallCmd
    $uArgs = $parts[1]
    if ($uArgs -notmatch '(^|\s)/S(\s|$)') { $uArgs = ("$uArgs /S").Trim() }
    $u = Start-Process -FilePath $parts[0] -ArgumentList $uArgs -PassThru
    $null = $u.Handle
    $u.WaitForExit()
    # The NSIS uninstaller re-launches itself from %TEMP%, so wait for the entry to disappear.
    $gone = Wait-Until { $null -eq (Get-UninstallEntry) } $TimeoutSeconds
    [void](Assert-True 'Silent uninstall removed uninstall entry' $gone ("exit code {0}; {1} {2}" -f $u.ExitCode, $parts[0], $uArgs))
    [void](Wait-Until { -not (Test-Path -LiteralPath $exe) } 30)
    [void](Assert-True "$ExeName removed" (-not (Test-Path -LiteralPath $exe)) $exe)
    [void](Assert-True 'ProgID key removed' (-not (Test-Path -LiteralPath $ProgIdKey)) $ProgIdKey)
    [void](Assert-True 'OpenWithProgids value removed' ($null -eq (Get-RegValue $OpenWithKey $ProgId)) $OpenWithKey)
    [void](Assert-True 'Capabilities key removed' (-not (Test-Path -LiteralPath $CapabilitiesKey)) $CapabilitiesKey)
    [void](Assert-True 'RegisteredApplications value removed' ($null -eq (Get-RegValue $RegisteredAppsKey $ProductName)) $RegisteredAppsKey)
  } else {
    Add-Result 'Uninstall command found' 'FAIL' 'no QuietUninstallString / UninstallString'
  }

  # ---- 6. the installer window (interactive install, what a person sees)
  Test-InstallerWindow
} catch {
  Add-Result 'Smoke test aborted' 'FAIL' $_.Exception.Message
} finally {
  Stop-App
  if ($migrationTest) {
    Remove-Item -LiteralPath (Join-Path $LegacyDir $probeName), (Join-Path $NewDir $probeName) -Force -ErrorAction SilentlyContinue
  }
  if (Test-Path -LiteralPath $PrefsBackup) { Move-Item -LiteralPath $PrefsBackup -Destination $PrefsFile -Force -ErrorAction SilentlyContinue }
}

$failCount = Write-Summary
if ($failCount -gt 0) { $exitCode = 1 }
exit $exitCode
