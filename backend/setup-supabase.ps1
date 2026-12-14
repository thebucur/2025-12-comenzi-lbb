# Set DATABASE_URL and, for a new database, LBB_INITIAL_ADMIN_PASSWORD in the environment.
$ErrorActionPreference = 'Stop'
if (-not $env:DATABASE_URL) { throw 'Set DATABASE_URL before running setup.' }
Push-Location $PSScriptRoot
try {
    npm run db:deploy
    if ($LASTEXITCODE -ne 0) { throw 'Schema migration failed.' }
    npm run prisma:seed
    if ($LASTEXITCODE -ne 0) { throw 'Admin initialization failed.' }
} finally {
    Pop-Location
}
