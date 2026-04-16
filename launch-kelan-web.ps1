param(
  [int]$Port = 5173
)

$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "http://localhost:$Port/index.html"
$chromePaths = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

function Test-KelanServer {
  param([string]$TargetUrl)
  try {
    $response = Invoke-WebRequest -Uri $TargetUrl -UseBasicParsing -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Stop-StalePortOwner {
  param([int]$TargetPort)
  $matches = netstat -ano | Select-String ":$TargetPort\s+.*LISTENING\s+(\d+)"
  foreach ($match in $matches) {
    $processId = [int]$match.Matches[0].Groups[1].Value
    $process = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -match "powershell|pwsh") {
      Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
    }
  }
}

if (-not (Test-KelanServer $url)) {
  Stop-StalePortOwner $Port
  Start-Sleep -Milliseconds 300
  $serverScript = Join-Path $root "serve-local.ps1"
  $command = "& '$serverScript' -Port $Port -Root '$root'"
  Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    $command
  )
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 250
    if (Test-KelanServer $url) { break }
  }
}

$chrome = $chromePaths | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($chrome) {
  Start-Process -FilePath $chrome -ArgumentList @($url)
} else {
  Start-Process $url
}

