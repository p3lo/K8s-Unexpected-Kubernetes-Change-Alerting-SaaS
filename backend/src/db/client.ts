import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

import * as schema from './schema'

export const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/drift_alert'

export const createDb = () => {
  const pool = new Pool({
    connectionString: DATABASE_URL,
  })

  return {
    db: drizzle(pool, { schema }),
    pool,
  }
}
