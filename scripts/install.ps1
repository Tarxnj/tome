# Run as the account that will use tome.
[CmdletBinding()]
param([switch]$Web)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Use scripts/install.sh on Linux and macOS.' }
$tools = @('node.exe', 'npm.cmd', 'git.exe')
if (!$Web) { $tools += @('cargo.exe', 'rustc.exe') }
foreach ($tool in $tools) {
    if (!(Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "Install $tool first. For a browser-only installation use -Web."
    }
}
$nodeVersion = [version](node.exe -p process.versions.node)
if ($nodeVersion -lt [version]'22.19.0' -or ($nodeVersion.Major -eq 26 -and $nodeVersion -lt [version]'26.15.1')) {
    throw 'Use Node.js 22.19 or later. Node 26 requires 26.15.1 or later.'
}
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ("tome-" + [System.Guid]::NewGuid())
New-Item -ItemType Directory -Path $scratch -ErrorAction Stop | Out-Null
try {
    Write-Host '  tome  -  Getting source'
    git.exe clone --quiet --depth=1 --branch main https://github.com/Tarxnj/tome.git $scratch
    if ($LASTEXITCODE) { throw 'Could not download tome. Check your connection and try again.' }
    Push-Location -LiteralPath $scratch
    try {
        $options = @()
        if ($Web) { $options += '--web' }
        node.exe apps/workspace/plugins/installation/server/install.ts @options
        if ($LASTEXITCODE) { throw 'tome installation failed. See the output above.' }
    } finally {
        Pop-Location
    }
} finally {
    Remove-Item -LiteralPath $scratch -Recurse -Force
}
