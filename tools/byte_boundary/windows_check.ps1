# windows_check.ps1 : what Windows PowerShell 5.1 and PowerShell 7 really write, read by nenrin-verify (npm and PyPI).
#
# Run by .github/workflows/byte-boundary-windows.yml on windows-latest, once with powershell.exe (5.1) and once with
# pwsh (7). For each writer (>, Out-File, Out-File -Encoding utf8, Set-Content, Set-Content -Encoding UTF8, and .NET
# writers for UTF-16 and UTF-32 without and with a BOM) it records the first bytes of the file, runs the JavaScript and
# the Python reader on it, and checks:
#   1. the exit code is the one expected for this edition (4 = could not read, nothing checked; else a verdict),
#   2. JavaScript and Python print the same two lines (after the program name),
#   3. for a refused file, the PowerShell command in the "fix:" line, run here as printed, writes a file the readers
#      accept, whose bytes are the intended text in UTF-8 without a BOM.
# The fix lines in read_json_file.mjs and read_json_file.py are provisional until this script has passed on both.
# This file is ASCII on purpose: Windows PowerShell 5.1 reads a script without a BOM in the ANSI code page.
# With -ReportOnly it prints the same table and always ends with 0: that is for looking at a new runner image first.
param([Parameter(Mandatory = $true)][string]$Root, [switch]$ReportOnly)
$ErrorActionPreference = "Stop"
$ed = $PSVersionTable.PSEdition
$ver = $PSVersionTable.PSVersion.ToString()
$sdk = Join-Path $Root "workers\hs-ledger\nenrin\sdk"
$work = Join-Path $env:RUNNER_TEMP ("byte-boundary-" + $ed)
New-Item -ItemType Directory -Force $work | Out-Null
Set-Location $work
$text = '{"note":"caf' + [char]0xE9 + '"}'
$want = [Text.UTF8Encoding]::new($false).GetBytes($text + "`r`n")
$wantHex = ($want | ForEach-Object { $_.ToString("x2") }) -join ""

function Hex([byte[]]$b, [int]$n) { ($b[0..([Math]::Min($n, $b.Length) - 1)] | ForEach-Object { $_.ToString("x2") }) -join " " }

# Native programs are run through System.Diagnostics.Process, not & with 2>&1: Windows PowerShell 5.1 wraps each stderr
# line of a native program in an error record (and stops under $ErrorActionPreference Stop), which would change the
# lines compared below.
$nodeExe = (Get-Command node).Source
$pyExe = (Get-Command python).Source
function Run([string]$exe, [string[]]$argv) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = ($argv | ForEach-Object { '"' + $_ + '"' }) -join " "
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
  $psi.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
  $psi.EnvironmentVariables["PYTHONUTF8"] = "1"
  $psi.WorkingDirectory = $work
  $p = [Diagnostics.Process]::Start($psi)
  $o = $p.StandardOutput.ReadToEndAsync()
  $e = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  return @{ out = $o.Result; err = $e; rc = $p.ExitCode }
}

function Read-Both([string]$file) {
  $j = Run $nodeExe @((Join-Path $sdk "nenrin_verify.mjs"), $file)
  $p = Run $pyExe @("-c", "import sys; from nenrin_verify.cli import main; sys.exit(main())", $file)
  return @{ js = $j.err; jsRc = $j.rc; py = $p.err; pyRc = $p.rc }
}

function Lines([string]$out) { ($out -split "`r?`n" | Where-Object { $_ -match "^(nenrin-verify): " } | ForEach-Object { $_ -replace "^nenrin-verify: ", "" }) -join "`n" }

# writer name -> scriptblock writing $text to the given file
$writers = [ordered]@{
  "gt"                = { param($f) $text > $f }
  "out-file"          = { param($f) $text | Out-File $f }
  "out-file-utf8"     = { param($f) $text | Out-File -Encoding utf8 $f }
  "set-content"       = { param($f) Set-Content -Path $f -Value $text }
  "set-content-utf8"  = { param($f) Set-Content -Path $f -Value $text -Encoding UTF8 }
  "net-utf16le-nobom" = { param($f) [IO.File]::WriteAllText((Join-Path $PWD $f), $text + "`r`n", [Text.UnicodeEncoding]::new($false, $false)) }
  "net-utf16be-nobom" = { param($f) [IO.File]::WriteAllText((Join-Path $PWD $f), $text + "`r`n", [Text.UnicodeEncoding]::new($true, $false)) }
  "net-utf16be-bom"   = { param($f) [IO.File]::WriteAllText((Join-Path $PWD $f), $text + "`r`n", [Text.UnicodeEncoding]::new($true, $true)) }
  "net-utf32le-bom"   = { param($f) [IO.File]::WriteAllText((Join-Path $PWD $f), $text + "`r`n", [Text.UTF32Encoding]::new($false, $true)) }
  "net-utf8-nobom"    = { param($f) [IO.File]::WriteAllText((Join-Path $PWD $f), $text + "`r`n") }
}
# what each writer must give: "unreadable" (exit 4) or "readable" (a verdict, 0 or 1), per edition.
# Windows PowerShell 5.1 (Desktop): > and Out-File write UTF-16LE with a BOM, -Encoding utf8 adds a UTF-8 BOM, and
# Set-Content writes the ANSI code page (the e with an accent becomes the single byte 0xE9). PowerShell 7 (Core) writes
# UTF-8 without a BOM everywhere unless asked. These are the claims under test, not assumptions the script relies on.
$expect = @{
  "Desktop" = @{ "gt" = "unreadable"; "out-file" = "unreadable"; "out-file-utf8" = "unreadable"; "set-content" = "unreadable"; "set-content-utf8" = "unreadable" }
  "Core"    = @{ "gt" = "readable"; "out-file" = "readable"; "out-file-utf8" = "readable"; "set-content" = "readable"; "set-content-utf8" = "readable" }
}
$fixed = @{ "net-utf16le-nobom" = "unreadable"; "net-utf16be-nobom" = "unreadable"; "net-utf16be-bom" = "unreadable"; "net-utf32le-bom" = "unreadable"; "net-utf8-nobom" = "readable" }

$fail = 0
$rows = @("| writer | first bytes | expected | node | python | same lines | fix ran | fixed file |", "|---|---|---|---|---|---|---|---|")
foreach ($name in $writers.Keys) {
  $f = "$name.json"
  & $writers[$name] $f
  $bytes = [IO.File]::ReadAllBytes((Join-Path $PWD $f))
  $exp = if ($fixed.ContainsKey($name)) { $fixed[$name] } else { $expect[$ed][$name] }
  $r = Read-Both $f
  $kind = if ($r.jsRc -eq 4) { "unreadable" } elseif ($r.jsRc -eq 0 -or $r.jsRc -eq 1) { "readable" } else { "rc" + $r.jsRc }
  $same = (Lines $r.js) -eq (Lines $r.py) -and $r.jsRc -eq $r.pyRc
  $fixRan = "-"; $fixOut = "-"
  if ($r.jsRc -eq 4) {
    $fixLine = ($r.js -split "`r?`n" | Where-Object { $_ -match "^nenrin-verify: fix: " } | Select-Object -First 1)
    $cmd = $null
    if ($fixLine -match "where in\.json is this file: (.+)$") { $cmd = $Matches[1] }
    if ($cmd) {
      Copy-Item $f "in.json" -Force
      if (Test-Path "out.json") { Remove-Item "out.json" }
      try { Invoke-Expression $cmd; $fixRan = "ok" } catch { $fixRan = "threw: " + $_.Exception.Message; $fail++ }
      if (Test-Path "out.json") {
        $ob = [IO.File]::ReadAllBytes((Join-Path $PWD "out.json"))
        $oh = ($ob | ForEach-Object { $_.ToString("x2") }) -join ""
        $r2 = Read-Both "out.json"
        $fixOut = "rc " + $r2.jsRc + "/" + $r2.pyRc + $(if ($oh -eq $wantHex) { ", the intended UTF-8 bytes" } else { ", OTHER bytes " + (Hex $ob 12) })
        if ($r2.jsRc -eq 4 -or $r2.pyRc -eq 4 -or $oh -ne $wantHex) { $fail++ }
      } elseif ($fixRan -eq "ok") { $fixOut = "no out.json"; $fail++ }
    } else { $fixRan = "no command in the fix line"; if ($name -ne "nul") { $fail++ } }
  }
  if ($kind -ne $exp) { $fail++ }
  if (-not $same) { $fail++ }
  $rows += "| $name | $(Hex $bytes 6) | $exp | $($r.jsRc) | $($r.pyRc) | $same | $fixRan | $fixOut |"
  Write-Host ("{0,-18} {1,-20} expected {2,-10} node {3} python {4} same {5} fix {6} {7}" -f $name, (Hex $bytes 6), $exp, $r.jsRc, $r.pyRc, $same, $fixRan, $fixOut)
  if ($r.jsRc -eq 4) { Write-Host $r.js }
}
$summary = @("### $ed PowerShell $ver", "") + $rows + @("", "failures: $fail")
if ($env:GITHUB_STEP_SUMMARY) { $summary | Out-File -Append -Encoding ascii $env:GITHUB_STEP_SUMMARY }
$summary | ForEach-Object { Write-Host $_ }
if ($fail -ne 0 -and $ReportOnly) { Write-Host "BYTE_BOUNDARY_WINDOWS_REPORT $ed $fail"; exit 0 }
if ($fail -ne 0) { Write-Host "BYTE_BOUNDARY_WINDOWS_FAIL $ed $fail"; exit 1 }
Write-Host "BYTE_BOUNDARY_WINDOWS_OK $ed $ver"
