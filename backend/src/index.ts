import { serve } from '@hono/node-server'
 
import { createApp, createDrizzleTenancyStore } from './app'
import { createDb } from './db/client'

const { db } = createDb()
const app = createApp({
  store: createDrizzleTenancyStore(db),
})

const port = 3001
console.log(`Server is running on port ${port}`)

serve({
  fetch: app.fetch,
  port
})
