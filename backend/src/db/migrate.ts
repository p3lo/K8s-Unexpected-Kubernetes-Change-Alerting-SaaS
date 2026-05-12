import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { fileURLToPath } from 'node:url'

import { createDb } from './client'

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url))

const run = async () => {
  const { db, pool } = createDb()

  try {
    await migrate(db, {
      migrationsFolder,
    })
    console.log('Database migrations applied successfully.')
  } finally {
    await pool.end()
  }
}

await run()
