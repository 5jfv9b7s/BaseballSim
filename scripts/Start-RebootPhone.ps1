[CmdletBinding()]
param(
    [string] $Email = $env:PENNANT_PHONE_EMAIL,
    [switch] $Refresh,
    [switch] $Show,
    [switch] $WranglerEmail
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$service = Join-Path $PSScriptRoot 'reboot-phone.mjs'
$work = Join-Path $root '.tmp\reboot-phone'
$node = (Get-Command node.exe).Source
$previousEmail = $env:PENNANT_PHONE_EMAIL
$previousBinary = $env:PENNANT_CLOUDFLARED
Push-Location $root
try {
    $link = & $node $service status
    $state = $LASTEXITCODE
    if ($state -notin 0, 3) { throw 'The phone server is starting or unavailable.' }
    if ($state -eq 3 -and ($Show -or $Refresh)) { throw 'Start the phone server first.' }
    if ($state -eq 0 -and -not $Show -and -not $Refresh) {
        Write-Host 'Already running. Use -Refresh to rebuild with the same URL.'
    }
    if ($state -eq 3 -or $Refresh) {
        if ($state -eq 3) {
            $binary = Join-Path $root '.tmp\tools\cloudflared.exe'
            if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
                $binary = (Get-Command cloudflared.exe).Source
            }
            if ($WranglerEmail) {
                $identity = & node_modules\.bin\wrangler.cmd whoami --json 2>&1
                if ($LASTEXITCODE -ne 0) { throw 'Wrangler login expired. Use the email prompt instead.' }
                $Email = ($identity | ConvertFrom-Json).email
                if (-not $Email) { throw 'No account email. Use the email prompt instead.' }
            }
            elseif (-not $Email) {
                $Email = Read-Host 'Allowed email address for Cloudflare Access'
            }
            $Email = $Email.Trim()
            if ($Email -notmatch '^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$') {
                throw 'A single email address is required.'
            }
            $flags = & $binary tunnel --help
            if (-not ($flags -match '--allowed-mail')) {
                throw 'Email requires cloudflared 2026.9.2 or later.'
            }
            $env:PENNANT_PHONE_EMAIL = $Email
            $env:PENNANT_CLOUDFLARED = $binary
        }
        & npm.cmd run build:reboot
        if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
        if ($Refresh) {
            $link = & $node $service refresh
            if ($LASTEXITCODE -ne 0) { throw 'Refresh failed. Check the active server.' }
        } else {
            New-Item -ItemType Directory -Path $work -Force | Out-Null
            $log = Join-Path $work 'phone-error.log'
            $process = Start-Process -FilePath $node -ArgumentList @('scripts/reboot-phone.mjs', 'serve') `
                -WorkingDirectory $root -WindowStyle Hidden -PassThru `
                -RedirectStandardOutput (Join-Path $work 'phone.log') -RedirectStandardError $log
            for ($i = 0; $i -lt 100; $i++) {
                Start-Sleep -Milliseconds 700
                if ($process.HasExited) { throw "Tunnel stopped. Check $log" }
                $link = & $node $service status
                if ($LASTEXITCODE -eq 0) { break }
            }
            if (-not $link) { throw "Tunnel startup timed out. Check $log" }
        }
    }
    & $node $service show
    if ($LASTEXITCODE -ne 0) { throw 'Unable to display the phone URL.' }
} finally {
    $env:PENNANT_PHONE_EMAIL = $previousEmail
    $env:PENNANT_CLOUDFLARED = $previousBinary
    Pop-Location
}
