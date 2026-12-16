// The earliest migration is incomplete. Keep its recorded checksum intact on existing databases.
require('dotenv').config()
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { readdirSync, readFileSync } = require('node:fs')
const { PrismaClient } = require('@prisma/client')

const cwd = path.resolve(__dirname, '..')
const prisma = new PrismaClient()
const baseline = '20260625120000_add_photo_is_other_products'
const legacy = readdirSync(path.join(cwd, 'prisma/migrations'))
  .filter(name => /^\d{14}_/.test(name) && name <= baseline).sort()
const protect = 'prisma/migrations/20261216110000_protect_application_tables/migration.sql'
const cli = (...args) => execFileSync(process.execPath, [
  path.join(cwd, 'node_modules/prisma/build/index.js'), ...args,
], { stdio: 'inherit', cwd, windowsHide: true })
const run = (...args) => cli(...args, '--schema=prisma/schema.prisma')

// Manual, one-time adoption only. Compare against the actual e4c802b schema,
// never against the target schema or a schema introspected from the live database.
function checkLegacy(file) {
  const reference = path.resolve(file)
  const schema = readFileSync(reference, 'utf8').trim().replace(/\r\n/g, '\n')
  if (createHash('sha256').update(schema).digest('hex') !==
      '6d6ca16edb4adb715a8baf923b2ba135d41c7e0d857d0cfd5afffad62f185e23') {
    throw new Error('Expected the original Prisma schema from e4c802b.')
  }
  cli('migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma',
    '--to-schema-datamodel', reference, '--exit-code')
}

async function deploy() {
  const [mode, file, ...extra] = process.argv.slice(2)
  const check = mode === '--check-legacy'
  if (mode !== undefined && ((!check && mode !== '--adopt-legacy') || !file || extra.length)) {
    throw new Error('Expected --check-legacy or --adopt-legacy with the archived schema path.')
  }
  if (!check && process.env.NODE_ENV === 'production' && (process.env.ORDER_EDIT_SESSION_SECRET?.trim().length ?? 0) < 32) {
    throw new Error('Set ORDER_EDIT_SESSION_SECRET before applying migrations.')
  }
  const tables = await prisma.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`
  const history = tables.some(row => row.tablename === '_prisma_migrations')
    ? await prisma.$queryRaw`SELECT migration_name, finished_at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL`
    : []
  const applied = new Set(history.filter(row => row.finished_at).map(row => row.migration_name))
  if (mode) {
    if (!tables.length || history.some(row => !row.finished_at || !legacy.includes(row.migration_name))) {
      throw new Error('Legacy adoption requires a populated, pre-upgrade database without failed migrations.')
    }
    checkLegacy(file)
    if (check) return
  } else if (tables.length && !legacy.every(name => applied.has(name))) {
    throw new Error('Unverified migration history. Back up the database and verify the legacy schema first.')
  }
  if (!tables.length || mode) {
    run('db', 'execute', '--file=' + protect)
    if (!tables.length) run('db', 'execute', '--file=prisma/baseline.sql')
    for (const migration of legacy) {
      if (!applied.has(migration)) run('migrate', 'resolve', '--applied', migration)
    }
  }
  run('migrate', 'deploy')
}

deploy().catch(error => {
  console.error(error.message)
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
