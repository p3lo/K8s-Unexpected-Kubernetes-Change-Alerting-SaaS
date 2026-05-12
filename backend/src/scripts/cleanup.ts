import { createDb } from '../db/client'
import { cleanupExpiredChangeEvents } from '../db/retention'

const run = async () => {
  console.log('[Cleanup] Starting retention cleanup...')
  const { db, pool } = createDb()

  try {
    const deletedCount = await cleanupExpiredChangeEvents(db)
    console.log(`[Cleanup] Successfully removed ${deletedCount} expired events.`)
  } catch (error) {
    console.error('[Cleanup] Failed to run cleanup:', error)
    process.exit(1)
  } finally {
    await pool.end()
  }
}

run()
