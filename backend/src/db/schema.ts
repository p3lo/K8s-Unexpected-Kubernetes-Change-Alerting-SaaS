import { sql } from 'drizzle-orm'
import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core'

export const billingStateEnum = pgEnum('billing_state', ['trialing', 'paid', 'paused'])

export const workspaceLeads = pgTable('workspace_leads', {
  id: text('id').primaryKey(),
  workspaceSlug: text('workspace_slug').notNull(),
  email: text('email').notNull(),
  status: text('status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  workspaceSlugEmailIdx: uniqueIndex('workspace_leads_workspace_slug_email_idx').on(table.workspaceSlug, table.email),
}))

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  ownerEmail: text('owner_email').notNull(),
  status: text('status').notNull(),
  deniedNamespaces: text('denied_namespaces').array().notNull().default(sql`ARRAY[]::text[]`),
  deniedKinds: text('denied_kinds').array().notNull().default(sql`ARRAY[]::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  slugIdx: uniqueIndex('workspaces_slug_idx').on(table.slug),
}))

export const ownerInvites = pgTable('owner_invites', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  token: text('token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  tokenIdx: uniqueIndex('owner_invites_token_idx').on(table.token),
}))

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  ownerEmail: text('owner_email').notNull(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  tokenIdx: uniqueIndex('sessions_token_idx').on(table.token),
}))

export const clusters = pgTable('clusters', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  workspaceNameIdx: uniqueIndex('clusters_workspace_id_name_idx').on(table.workspaceId, table.name),
}))

export const clusterTokens = pgTable('cluster_tokens', {
  id: text('id').primaryKey(),
  clusterId: text('cluster_id').notNull().references(() => clusters.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  tokenIdx: uniqueIndex('cluster_tokens_token_idx').on(table.token),
  activeClusterTokenIdx: uniqueIndex('cluster_tokens_active_cluster_idx').on(table.clusterId).where(sql`${table.revokedAt} is null`),
}))

export const slackConnections = pgTable('slack_connections', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  webhookUrl: text('webhook_url').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  workspaceIdx: uniqueIndex('slack_connections_workspace_id_idx').on(table.workspaceId),
}))

export const changeEvents = pgTable('change_events', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  clusterId: text('cluster_id').notNull().references(() => clusters.id, { onDelete: 'cascade' }),
  fingerprint: text('fingerprint').notNull(),
  namespace: text('namespace').notNull(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  changedPaths: text('changed_paths').array().notNull().default(sql`ARRAY[]::text[]`),
  repeatCount: integer('repeat_count').notNull().default(1),
  redactionFlags: text('redaction_flags').array().notNull().default(sql`ARRAY[]::text[]`),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdAtIdx: index('change_events_created_at_idx').on(table.createdAt),
}))

export const alertDeliveries = pgTable('alert_deliveries', {
  id: text('id').primaryKey(),
  eventId: text('event_id').notNull().references(() => changeEvents.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export const billingStates = pgTable('billing_states', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  state: billingStateEnum('state').notNull(),
  changedAt: timestamp('changed_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  workspaceChangedAtIdx: index('billing_states_workspace_id_changed_at_idx').on(table.workspaceId, table.changedAt),
}))
