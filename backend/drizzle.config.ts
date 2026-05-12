import { defineConfig } from 'drizzle-kit'

const url = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/drift_alert'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url,
  },
})
