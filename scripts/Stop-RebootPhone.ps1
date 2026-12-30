$ErrorActionPreference = 'Stop'
$service = Join-Path $PSScriptRoot 'reboot-phone.mjs'
& node.exe $service stop
if ($LASTEXITCODE -eq 3) { Write-Host 'Already stopped.' }
elseif ($LASTEXITCODE -ne 0) { throw 'Unable to stop the phone server.' }
