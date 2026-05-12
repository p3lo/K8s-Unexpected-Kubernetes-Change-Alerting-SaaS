import { sql } from 'drizzle-orm'

import { changeEvents } from './schema'

type DbLike = {
  execute: (query: ReturnType<typeof sql>) => Promise<unknown>
}

export const cleanupExpiredChangeEvents = async (db: DbLike) => {
  const result = await db.execute(sql`
    delete from ${changeEvents}
    where ${changeEvents.createdAt} < now() - interval '30 days'
    returning ${changeEvents.id}
  `)

  return Array.isArray((result as { rows?: unknown[] }).rows)
    ? ((result as { rows: unknown[] }).rows.length)
    : 0
}
