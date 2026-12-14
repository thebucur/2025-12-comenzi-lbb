// The earliest migration is incomplete. Keep its recorded checksum intact on existing databases.
require('dotenv').config()
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { readdirSync } = require('node:fs')
const { PrismaClient } = require('@prisma/client')

const cwd = path.resolve(__dirname, '..')
const prisma = new PrismaClient()
const baseline = '20260625120000_add_photo_is_other_products'
const run = (...args) => execFileSync(process.execPath, [
  path.join(cwd, 'node_modules/prisma/build/index.js'), ...args, '--schema=prisma/schema.prisma',
], { stdio: 'inherit', cwd, windowsHide: true })

async function deploy() {
  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`
  if (tables.length === 0) {
    run('db', 'execute', '--file=prisma/baseline.sql')
    const legacy = readdirSync(path.join(cwd, 'prisma/migrations')).filter(name => /^\d{14}_/.test(name) && name <= baseline)
    for (const migration of legacy.sort()) run('migrate', 'resolve', '--applied', migration)
  } else {
    const history = tables.some(row => row.tablename === '_prisma_migrations') &&
      await prisma.$queryRaw`SELECT migration_name FROM "_prisma_migrations"
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`
    if (!history || !history.some(row => row.migration_name === baseline)) {
      throw new Error('Unverified migration history. Back up this database and verify the legacy schema before baselining.')
    }
  }
  run('migrate', 'deploy')
}

deploy().catch(error => {
  console.error(error.message)
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
