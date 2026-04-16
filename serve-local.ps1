param(
  [int]$Port = 5173,
  [string]$Root = (Get-Location).Path
)

$rootPath = [System.IO.Path]::GetFullPath($Root)
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
$listener.Start()
Write-Host "Serving $rootPath at http://localhost:$Port/"

function Get-ContentType {
  param([string]$Path)
  switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
    ".html" { "text/html; charset=utf-8"; break }
    ".css" { "text/css; charset=utf-8"; break }
    ".js" { "application/javascript; charset=utf-8"; break }
    ".json" { "application/json; charset=utf-8"; break }
    ".png" { "image/png"; break }
    ".jpg" { "image/jpeg"; break }
    ".jpeg" { "image/jpeg"; break }
    ".svg" { "image/svg+xml"; break }
    default { "application/octet-stream" }
  }
}

function Write-HttpResponse {
  param(
    [System.IO.Stream]$Stream,
    [int]$StatusCode,
    [string]$StatusText,
    [byte[]]$Body,
    [string]$ContentType = "text/plain; charset=utf-8"
  )

  $header = [System.Text.Encoding]::ASCII.GetBytes(
    "HTTP/1.1 $StatusCode $StatusText`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  )
  $Stream.Write($header, 0, $header.Length)
  $Stream.Write($Body, 0, $Body.Length)
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  $client.ReceiveTimeout = 1500
  $client.SendTimeout = 1500

  try {
    $stream = $client.GetStream()
    $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
    $requestLine = $reader.ReadLine()

    if (-not $requestLine) {
      $client.Close()
      continue
    }

    try {
      while ($reader.Peek() -ge 0) {
        $line = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($line)) { break }
      }
    } catch {
    }

    $parts = $requestLine.Split(" ")
    $urlPath = if ($parts.Count -gt 1) { $parts[1].Split("?")[0] } else { "/" }
    if ($urlPath -eq "/") { $urlPath = "/login.html" }

    $relative = [System.Uri]::UnescapeDataString($urlPath.TrimStart("/")).Replace("/", [System.IO.Path]::DirectorySeparatorChar)
    $fullPath = [System.IO.Path]::GetFullPath((Join-Path $rootPath $relative))

    if (-not $fullPath.StartsWith($rootPath, [System.StringComparison]::OrdinalIgnoreCase)) {
      Write-HttpResponse $stream 403 "Forbidden" ([System.Text.Encoding]::UTF8.GetBytes("Forbidden"))
    } elseif (Test-Path -LiteralPath $fullPath -PathType Leaf) {
      $body = [System.IO.File]::ReadAllBytes($fullPath)
      Write-HttpResponse $stream 200 "OK" $body (Get-ContentType $fullPath)
    } else {
      Write-HttpResponse $stream 404 "Not Found" ([System.Text.Encoding]::UTF8.GetBytes("Not Found"))
    }
  } catch {
    Write-Warning $_.Exception.Message
  } finally {
    $client.Close()
  }
}
