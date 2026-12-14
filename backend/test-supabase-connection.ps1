$ErrorActionPreference = 'Stop'
if (-not $env:DATABASE_URL) { throw 'Set DATABASE_URL before testing the connection.' }
Push-Location $PSScriptRoot
try {
    'SELECT 1;' | npx prisma db execute --stdin --schema=prisma/schema.prisma
    if ($LASTEXITCODE -ne 0) { throw 'Connection test failed.' }
} finally {
    Pop-Location
}
