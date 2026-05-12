import { sql } from 'drizzle-orm'

import { createDb } from './client'

const run = async () => {
  const { db, pool } = createDb()

  try {
    await db.execute(sql`drop table if exists alert_deliveries cascade`)
    await db.execute(sql`drop table if exists billing_states cascade`)
    await db.execute(sql`drop table if exists change_events cascade`)
    await db.execute(sql`drop table if exists slack_connections cascade`)
    await db.execute(sql`drop table if exists cluster_tokens cascade`)
    await db.execute(sql`drop table if exists clusters cascade`)
    await db.execute(sql`drop table if exists sessions cascade`)
    await db.execute(sql`drop table if exists owner_invites cascade`)
    await db.execute(sql`drop table if exists workspaces cascade`)
    await db.execute(sql`drop table if exists workspace_leads cascade`)
    await db.execute(sql`drop schema if exists drizzle cascade`)
    await db.execute(sql`drop type if exists billing_state cascade`)
    console.log('Database schema rolled back successfully.')
  } finally {
    await pool.end()
  }
}

await run()
