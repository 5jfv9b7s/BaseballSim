$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    $secrets = '.tmp/reboot-workers/secret.json'
    if (-not (Test-Path -LiteralPath $secrets -PathType Leaf)) {
        throw 'Create a local PENNANT_PLAY_CODE secret before the first deploy.'
    }
    & npm.cmd run build:reboot
    if ($LASTEXITCODE -ne 0) { throw 'Reboot build failed.' }
    & node.exe scripts/check-reboot-workers.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Static asset check failed.' }
    & node_modules\.bin\wrangler.cmd deploy --config wrangler.reboot.json --strict --secrets-file $secrets
    if ($LASTEXITCODE -ne 0) { throw 'Worker deployment failed.' }
} finally {
    Pop-Location
}
