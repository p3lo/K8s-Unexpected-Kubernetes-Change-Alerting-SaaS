import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm'

import type { createDb } from '../db/client'
import {
  alertDeliveries,
  billingStates,
  changeEvents,
  clusterTokens,

  clusters,
  ownerInvites,
  sessions,
  slackConnections,
  workspaceLeads,
  workspaces,
} from '../db/schema'
import type { SessionRecord } from './sessions'

type DbClient = ReturnType<typeof createDb>['db']

export type LeadRecord = typeof workspaceLeads.$inferSelect
export type WorkspaceRecord = typeof workspaces.$inferSelect
export type InviteRecord = typeof ownerInvites.$inferSelect
export type ClusterRecord = typeof clusters.$inferSelect
export type ClusterTokenRecord = typeof clusterTokens.$inferSelect
export type ChangeEventRecord = typeof changeEvents.$inferSelect
export type SlackConnectionRecord = typeof slackConnections.$inferSelect
export type AlertDeliveryRecord = typeof alertDeliveries.$inferSelect
export type BillingStateRecord = typeof billingStates.$inferSelect
export type WorkspaceSuppressionSettings = {

  deniedNamespaces: string[]
  deniedKinds: string[]
}
export type ActiveClusterTokenRecord = {
  clusterId: string
  workspaceId: string
}

export type Metrics = {
  leadCount: number
  inviteSentCount: number
  workspaceActivatedCount: number
  firstAlertWithin15mCount: number
  workspaceRetainedDay14Count: number
}

export type TenancyStore = {
  upsertLead(input: { workspaceSlug: string, email: string, status: string, now: Date }): Promise<LeadRecord>
  approveLead(workspaceSlug: string, email: string, now: Date): Promise<void>
  findWorkspaceBySlug(slug: string): Promise<WorkspaceRecord | null>
  ensureWorkspaceForInvite(input: { workspaceSlug: string, email: string, now: Date }): Promise<WorkspaceRecord>
  activateWorkspace(workspaceId: string, ownerEmail: string, now: Date): Promise<WorkspaceRecord>
  createInvite(input: { workspaceId: string, email: string, token: string, expiresAt: Date, now: Date }): Promise<InviteRecord>
  findInviteByToken(token: string): Promise<InviteRecord | null>
  redeemInvite(inviteId: string, redeemedAt: Date): Promise<void>
  createSession(input: { workspaceId: string, ownerEmail: string, token: string, expiresAt: Date, now: Date }): Promise<SessionRecord>
  findSessionByToken(token: string): Promise<SessionRecord | null>
  createCluster(input: { workspaceId: string, name: string, now: Date }): Promise<ClusterRecord>
  revokeActiveClusterTokens(clusterId: string, revokedAt: Date): Promise<void>
  createClusterToken(input: { clusterId: string, token: string, now: Date }): Promise<ClusterTokenRecord>
  findActiveClusterToken(token: string): Promise<ActiveClusterTokenRecord | null>
  findSlackConnectionByWorkspaceId(workspaceId: string): Promise<SlackConnectionRecord | null>
  saveSlackConnection(input: { workspaceId: string, webhookUrl: string, now: Date }): Promise<SlackConnectionRecord>
  getWorkspaceSuppressionSettings(workspaceId: string): Promise<WorkspaceSuppressionSettings>
  updateWorkspaceSuppressionSettings(input: {
    workspaceSlug: string
    deniedNamespaces: string[]
    deniedKinds: string[]
    now: Date
  }): Promise<WorkspaceRecord | null>
  recordAlertDelivery(input: {
    eventId: string
    status: string
    attempts: number
    lastAttemptAt: Date
    now: Date
  }): Promise<AlertDeliveryRecord>
  saveChangeEvent(input: {
    workspaceId: string
    clusterId: string
    fingerprint: string
    namespace: string
    kind: string
    name: string
    changedPaths: string[]
    redactionFlags: string[]
    now: Date
  }): Promise<{ status: 'created' | 'deduplicated', event: ChangeEventRecord }>
  listChangeEvents(): Promise<ChangeEventRecord[]>
  listRecentEventsByWorkspace(workspaceId: string, options?: { limit?: number, kind?: string, namespace?: string }): Promise<ChangeEventRecord[]>
  getEventById(eventId: string): Promise<ChangeEventRecord | null>
  listAlertDeliveries(): Promise<AlertDeliveryRecord[]>
  listLeads(): Promise<LeadRecord[]>
  setBillingState(input: { workspaceId: string, state: 'trialing' | 'paid' | 'paused', now: Date }): Promise<any>
  getMetrics(now: Date): Promise<{
    leadCount: number
    inviteSentCount: number
    workspaceActivatedCount: number
    firstAlertWithin15mCount: number
    workspaceRetainedDay14Count: number
  }>
  checkHealth(): Promise<boolean>
}

const slugToWorkspaceName = (slug: string) => slug
  .split('-')
  .filter(Boolean)
  .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
  .join(' ')

export const createDrizzleTenancyStore = (db: DbClient): TenancyStore => ({
  async upsertLead({ workspaceSlug, email, status, now }) {
    const [lead] = await db.insert(workspaceLeads).values({
      id: crypto.randomUUID(),
      workspaceSlug,
      email,
      status,
      createdAt: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [workspaceLeads.workspaceSlug, workspaceLeads.email],
      set: {
        status,
        updatedAt: now,
      },
    }).returning()

    return lead
  },

  async approveLead(workspaceSlug, email, now) {
    await db.update(workspaceLeads)
      .set({ status: 'approved', updatedAt: now })
      .where(and(eq(workspaceLeads.workspaceSlug, workspaceSlug), eq(workspaceLeads.email, email)))
  },

  async findWorkspaceBySlug(slug) {
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.slug, slug),
    })

    return workspace ?? null
  },

  async ensureWorkspaceForInvite({ workspaceSlug, email, now }) {
    const existing = await db.query.workspaces.findFirst({
      where: eq(workspaces.slug, workspaceSlug),
    })

    if (existing) {
      return existing
    }

    const [workspace] = await db.insert(workspaces).values({
      id: crypto.randomUUID(),
      slug: workspaceSlug,
      name: slugToWorkspaceName(workspaceSlug),
      ownerEmail: email,
      status: 'invited',
      createdAt: now,
      updatedAt: now,
    }).returning()

    return workspace
  },

  async activateWorkspace(workspaceId, ownerEmail, now) {
    const [workspace] = await db.update(workspaces)
      .set({ ownerEmail, status: 'active', updatedAt: now })
      .where(eq(workspaces.id, workspaceId))
      .returning()

    return workspace
  },

  async createInvite({ workspaceId, email, token, expiresAt, now }) {
    const [invite] = await db.insert(ownerInvites).values({
      id: crypto.randomUUID(),
      workspaceId,
      email,
      token,
      expiresAt,
      redeemedAt: null,
      createdAt: now,
    }).returning()

    return invite
  },

  async findInviteByToken(token) {
    const invite = await db.query.ownerInvites.findFirst({
      where: eq(ownerInvites.token, token),
    })

    return invite ?? null
  },

  async redeemInvite(inviteId, redeemedAt) {
    await db.update(ownerInvites)
      .set({ redeemedAt })
      .where(eq(ownerInvites.id, inviteId))
  },

  async createSession({ workspaceId, ownerEmail, token, expiresAt, now }) {
    const [session] = await db.insert(sessions).values({
      id: crypto.randomUUID(),
      workspaceId,
      ownerEmail,
      token,
      expiresAt,
      createdAt: now,
    }).returning()

    return session
  },

  async findSessionByToken(token) {
    const session = await db.query.sessions.findFirst({
      where: eq(sessions.token, token),
    })

    return session ?? null
  },

  async createCluster({ workspaceId, name, now }) {
    const existing = await db.query.clusters.findFirst({
      where: and(eq(clusters.workspaceId, workspaceId), eq(clusters.name, name)),
    })

    if (existing) {
      await db.update(clusters)
        .set({ updatedAt: now })
        .where(eq(clusters.id, existing.id))

      return {
        ...existing,
        updatedAt: now,
      }
    }

    const [cluster] = await db.insert(clusters).values({
      id: crypto.randomUUID(),
      workspaceId,
      name,
      createdAt: now,
      updatedAt: now,
    }).returning()

    return cluster
  },

  async revokeActiveClusterTokens(clusterId, revokedAt) {
    await db.update(clusterTokens)
      .set({ revokedAt })
      .where(and(eq(clusterTokens.clusterId, clusterId), isNull(clusterTokens.revokedAt)))
  },

  async createClusterToken({ clusterId, token, now }) {
    const [clusterToken] = await db.insert(clusterTokens).values({
      id: crypto.randomUUID(),
      clusterId,
      token,
      revokedAt: null,
      createdAt: now,
    }).returning()

    return clusterToken
  },

  async findActiveClusterToken(token) {
    const record = await db.select({
      clusterId: clusterTokens.clusterId,
      workspaceId: clusters.workspaceId,
    })
      .from(clusterTokens)
      .innerJoin(clusters, eq(clusterTokens.clusterId, clusters.id))
      .where(and(eq(clusterTokens.token, token), isNull(clusterTokens.revokedAt)))
      .limit(1)

    return record[0] ?? null
  },

  async findSlackConnectionByWorkspaceId(workspaceId) {
    const connection = await db.query.slackConnections.findFirst({
      where: eq(slackConnections.workspaceId, workspaceId),
    })

    return connection ?? null
  },

  async saveSlackConnection({ workspaceId, webhookUrl, now }) {
    const [connection] = await db.insert(slackConnections).values({
      id: crypto.randomUUID(),
      workspaceId,
      webhookUrl,
      createdAt: now,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: [slackConnections.workspaceId],
      set: {
        webhookUrl,
        updatedAt: now,
      },
    }).returning()

    return connection
  },

  async getWorkspaceSuppressionSettings(workspaceId) {
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.id, workspaceId),
      columns: {
        deniedNamespaces: true,
        deniedKinds: true,
      },
    })

    return {
      deniedNamespaces: workspace?.deniedNamespaces ?? [],
      deniedKinds: workspace?.deniedKinds ?? [],
    }
  },

  async updateWorkspaceSuppressionSettings({ workspaceSlug, deniedNamespaces, deniedKinds, now }) {
    const [workspace] = await db.update(workspaces)
      .set({ deniedNamespaces, deniedKinds, updatedAt: now })
      .where(eq(workspaces.slug, workspaceSlug))
      .returning()

    return workspace ?? null
  },

  async recordAlertDelivery({ eventId, status, attempts, lastAttemptAt, now }) {
    const existing = await db.query.alertDeliveries.findFirst({
      where: eq(alertDeliveries.eventId, eventId),
      orderBy: [desc(alertDeliveries.updatedAt)],
    })

    if (existing) {
      const [delivery] = await db.update(alertDeliveries)
        .set({ status, attempts, lastAttemptAt, updatedAt: now })
        .where(eq(alertDeliveries.id, existing.id))
        .returning()

      return delivery
    }

    const [delivery] = await db.insert(alertDeliveries).values({
      id: crypto.randomUUID(),
      eventId,
      status,
      attempts,
      lastAttemptAt,
      createdAt: now,
      updatedAt: now,
    }).returning()

    return delivery
  },

  async saveChangeEvent({ workspaceId, clusterId, fingerprint, namespace, kind, name, changedPaths, redactionFlags, now }) {
    const dedupWindowStart = new Date(now.getTime() - 5 * 60 * 1000)
    const existing = await db.query.changeEvents.findFirst({
      where: and(eq(changeEvents.fingerprint, fingerprint), gte(changeEvents.updatedAt, dedupWindowStart)),
      orderBy: [desc(changeEvents.updatedAt)],
    })

    if (existing) {
      const [event] = await db.update(changeEvents)
        .set({
          repeatCount: sql`${changeEvents.repeatCount} + 1`,
          updatedAt: now,
        })
        .where(eq(changeEvents.id, existing.id))
        .returning()

      return { status: 'deduplicated' as const, event }
    }

    const [event] = await db.insert(changeEvents).values({
      id: crypto.randomUUID(),
      workspaceId,
      clusterId,
      fingerprint,
      namespace,
      kind,
      name,
      changedPaths,
      repeatCount: 1,
      redactionFlags,
      createdAt: now,
      updatedAt: now,
    }).returning()

    return { status: 'created' as const, event }
  },

  async listChangeEvents() {
    return db.query.changeEvents.findMany({
      orderBy: [desc(changeEvents.createdAt)],
    })
  },

  async listRecentEventsByWorkspace(workspaceId, options = {}) {
    const { limit = 50, kind, namespace } = options
    const conditions = [eq(changeEvents.workspaceId, workspaceId)]
    
    if (kind) {
      conditions.push(eq(changeEvents.kind, kind))
    }
    
    if (namespace) {
      conditions.push(eq(changeEvents.namespace, namespace))
    }

    return db.query.changeEvents.findMany({
      where: and(...conditions),
      orderBy: [desc(changeEvents.createdAt)],
      limit,
    })
  },

  async getEventById(eventId) {
    const event = await db.query.changeEvents.findFirst({
      where: eq(changeEvents.id, eventId),
    })
    return event ?? null
  },

  async listAlertDeliveries() {
    return db.query.alertDeliveries.findMany({
      orderBy: [desc(alertDeliveries.createdAt)],
    })
  },

  async listLeads() {
    return db.query.workspaceLeads.findMany({
      orderBy: [desc(workspaceLeads.createdAt)],
    })
  },

  async setBillingState({ workspaceId, state, now }: { workspaceId: string, state: 'trialing' | 'paid' | 'paused', now: Date }) {
    const [billingState] = await db.insert(billingStates).values({
      id: crypto.randomUUID(),
      workspaceId,
      state,
      changedAt: now,
      createdAt: now,
      updatedAt: now,
    }).returning()

    return billingState
  },

  async getMetrics(now: Date) {
    const [leads] = await db.select({ count: sql<number>`count(*)` }).from(workspaceLeads)
    const [invites] = await db.select({ count: sql<number>`count(*)` }).from(ownerInvites)
    const [activated] = await db.select({ count: sql<number>`count(*)` }).from(workspaces).where(eq(workspaces.status, 'active'))

    // firstAlertWithin15mCount: workspaces where first change event arrived within 15 minutes of workspace creation
    const firstEvents = db.select({
      workspaceId: changeEvents.workspaceId,
      firstEventAt: sql<Date>`min(${changeEvents.createdAt})`.as('first_event_at'),
    })
      .from(changeEvents)
      .groupBy(changeEvents.workspaceId)
      .as('first_events')

    const [firstAlertWithin15m] = await db.select({
      count: sql<number>`count(*)`
    })
      .from(workspaces)
      .innerJoin(firstEvents, eq(workspaces.id, firstEvents.workspaceId))
      .where(sql`${firstEvents.firstEventAt} <= ${workspaces.createdAt} + interval '15 minutes'`)

    // workspaceRetainedDay14Count: workspaces with at least one change event in the last 14 days
    const day14Ago = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
    const [retained] = await db.select({
      count: sql<number>`count(distinct ${changeEvents.workspaceId})`
    })
      .from(changeEvents)
      .where(gte(changeEvents.createdAt, day14Ago))

    return {
      leadCount: Number(leads.count),
      inviteSentCount: Number(invites.count),
      workspaceActivatedCount: Number(activated.count),
      firstAlertWithin15mCount: Number(firstAlertWithin15m.count),
      workspaceRetainedDay14Count: Number(retained.count),
    }
  },

  async checkHealth() {
    try {
      await db.execute(sql`SELECT 1`)
      return true
    } catch {
      return false
    }
  },
})

type MemoryState = {
  leads: LeadRecord[]
  workspaces: WorkspaceRecord[]
  invites: InviteRecord[]
  sessions: SessionRecord[]
  clusters: ClusterRecord[]
  clusterTokens: ClusterTokenRecord[]
  slackConnections: SlackConnectionRecord[]
  changeEvents: ChangeEventRecord[]
  alertDeliveries: AlertDeliveryRecord[]
  billingStates: BillingStateRecord[]
}

export const createMemoryTenancyStore = (seed?: Partial<MemoryState>): TenancyStore => {
  const state: MemoryState = {
    leads: seed?.leads ?? [],
    workspaces: seed?.workspaces ?? [],
    invites: seed?.invites ?? [],
    sessions: seed?.sessions ?? [],
    clusters: seed?.clusters ?? [],
    clusterTokens: seed?.clusterTokens ?? [],
    slackConnections: seed?.slackConnections ?? [],
    changeEvents: seed?.changeEvents ?? [],
    alertDeliveries: seed?.alertDeliveries ?? [],
    billingStates: seed?.billingStates ?? [],
  }

  return {
    async upsertLead({ workspaceSlug, email, status, now }) {
      const existing = state.leads.find((lead) => lead.workspaceSlug === workspaceSlug && lead.email === email)

      if (existing) {
        existing.status = status
        existing.updatedAt = now
        return existing
      }

      const lead: LeadRecord = {
        id: crypto.randomUUID(),
        workspaceSlug,
        email,
        status,
        createdAt: now,
        updatedAt: now,
      }
      state.leads.push(lead)
      return lead
    },

    async approveLead(workspaceSlug, email, now) {
      const lead = state.leads.find((entry) => entry.workspaceSlug === workspaceSlug && entry.email === email)
      if (lead) {
        lead.status = 'approved'
        lead.updatedAt = now
      }
    },

    async findWorkspaceBySlug(slug) {
      return state.workspaces.find((workspace) => workspace.slug === slug) ?? null
    },

    async ensureWorkspaceForInvite({ workspaceSlug, email, now }) {
      const existing = state.workspaces.find((workspace) => workspace.slug === workspaceSlug)
      if (existing) {
        return existing
      }

      const workspace: WorkspaceRecord = {
        id: crypto.randomUUID(),
        slug: workspaceSlug,
        name: slugToWorkspaceName(workspaceSlug),
        ownerEmail: email,
        status: 'invited',
        deniedNamespaces: [],
        deniedKinds: [],
        createdAt: now,
        updatedAt: now,
      }
      state.workspaces.push(workspace)
      return workspace
    },

    async activateWorkspace(workspaceId, ownerEmail, now) {
      const workspace = state.workspaces.find((entry) => entry.id === workspaceId)
      if (!workspace) {
        throw new Error('Workspace not found during activation')
      }

      workspace.ownerEmail = ownerEmail
      workspace.status = 'active'
      workspace.updatedAt = now
      return workspace
    },

    async createInvite({ workspaceId, email, token, expiresAt, now }) {
      const invite: InviteRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        email,
        token,
        expiresAt,
        redeemedAt: null,
        createdAt: now,
      }
      state.invites.push(invite)
      return invite
    },

    async findInviteByToken(token) {
      return state.invites.find((invite) => invite.token === token) ?? null
    },

    async redeemInvite(inviteId, redeemedAt) {
      const invite = state.invites.find((entry) => entry.id === inviteId)
      if (invite) {
        invite.redeemedAt = redeemedAt
      }
    },

    async createSession({ workspaceId, ownerEmail, token, expiresAt, now }) {
      const session: SessionRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        ownerEmail,
        token,
        expiresAt,
        createdAt: now,
      }
      state.sessions.push(session)
      return session
    },

    async findSessionByToken(token) {
      return state.sessions.find((session) => session.token === token) ?? null
    },

    async createCluster({ workspaceId, name, now }) {
      const existing = state.clusters.find((cluster) => cluster.workspaceId === workspaceId && cluster.name === name)
      if (existing) {
        existing.updatedAt = now
        return existing
      }

      const cluster: ClusterRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        name,
        createdAt: now,
        updatedAt: now,
      }
      state.clusters.push(cluster)
      return cluster
    },

    async revokeActiveClusterTokens(clusterId, revokedAt) {
      state.clusterTokens
        .filter((token) => token.clusterId === clusterId && token.revokedAt === null)
        .forEach((token) => {
          token.revokedAt = revokedAt
        })
    },

    async createClusterToken({ clusterId, token, now }) {
      const clusterToken: ClusterTokenRecord = {
        id: crypto.randomUUID(),
        clusterId,
        token,
        revokedAt: null,
        createdAt: now,
      }
      state.clusterTokens.push(clusterToken)
      return clusterToken
    },

    async findActiveClusterToken(token) {
      const clusterToken = state.clusterTokens.find((entry) => entry.token === token && entry.revokedAt === null)
      if (!clusterToken) {
        return null
      }

      const cluster = state.clusters.find((entry) => entry.id === clusterToken.clusterId)
      if (!cluster) {
        return null
      }

      return {
        clusterId: cluster.id,
        workspaceId: cluster.workspaceId,
      }
    },

    async findSlackConnectionByWorkspaceId(workspaceId) {
      return state.slackConnections.find((connection) => connection.workspaceId === workspaceId) ?? null
    },

    async saveSlackConnection({ workspaceId, webhookUrl, now }) {
      const existing = state.slackConnections.find((connection) => connection.workspaceId === workspaceId)
      if (existing) {
        existing.webhookUrl = webhookUrl
        existing.updatedAt = now
        return existing
      }

      const connection: SlackConnectionRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        webhookUrl,
        createdAt: now,
        updatedAt: now,
      }
      state.slackConnections.push(connection)
      return connection
    },

    async getWorkspaceSuppressionSettings(workspaceId) {
      const workspace = state.workspaces.find((entry) => entry.id === workspaceId)

      return {
        deniedNamespaces: [...(workspace?.deniedNamespaces ?? [])],
        deniedKinds: [...(workspace?.deniedKinds ?? [])],
      }
    },

    async updateWorkspaceSuppressionSettings({ workspaceSlug, deniedNamespaces, deniedKinds, now }) {
      const workspace = state.workspaces.find((entry) => entry.slug === workspaceSlug)

      if (!workspace) {
        return null
      }

      workspace.deniedNamespaces = [...deniedNamespaces]
      workspace.deniedKinds = [...deniedKinds]
      workspace.updatedAt = now

      return workspace
    },

    async recordAlertDelivery({ eventId, status, attempts, lastAttemptAt, now }) {
      const existing = state.alertDeliveries.find((entry) => entry.eventId === eventId)

      if (existing) {
        existing.status = status
        existing.attempts = attempts
        existing.lastAttemptAt = lastAttemptAt
        existing.updatedAt = now
        return existing
      }

      const delivery: AlertDeliveryRecord = {
        id: crypto.randomUUID(),
        eventId,
        status,
        attempts,
        lastAttemptAt,
        createdAt: now,
        updatedAt: now,
      }
      state.alertDeliveries.push(delivery)
      return delivery
    },

    async saveChangeEvent({ workspaceId, clusterId, fingerprint, namespace, kind, name, changedPaths, redactionFlags, now }) {
      const dedupWindowStart = now.getTime() - 5 * 60 * 1000
      const existing = state.changeEvents
        .filter((event) => event.fingerprint === fingerprint && event.updatedAt.getTime() >= dedupWindowStart)
        .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())[0]

      if (existing) {
        existing.repeatCount += 1
        existing.updatedAt = now
        return { status: 'deduplicated' as const, event: existing }
      }

      const event: ChangeEventRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        clusterId,
        fingerprint,
        namespace,
        kind,
        name,
        changedPaths: [...changedPaths],
        repeatCount: 1,
        redactionFlags: [...redactionFlags],
        createdAt: now,
        updatedAt: now,
      }
      state.changeEvents.push(event)
      return { status: 'created' as const, event }
    },

    async listChangeEvents() {
      return [...state.changeEvents].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
    },

    async listRecentEventsByWorkspace(workspaceId, options = {}) {
      const { limit = 50, kind, namespace } = options
      return state.changeEvents
        .filter((event) => {
          if (event.workspaceId !== workspaceId) return false
          if (kind && event.kind !== kind) return false
          if (namespace && event.namespace !== namespace) return false
          return true
        })
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
        .slice(0, limit)
    },

    async getEventById(eventId) {
      return state.changeEvents.find((event) => event.id === eventId) ?? null
    },

    async listAlertDeliveries() {
      return [...state.alertDeliveries].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
    },

    async listLeads() {
      return [...state.leads].sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
    },

    async setBillingState({ workspaceId, state: billingState, now }: { workspaceId: string, state: 'trialing' | 'paid' | 'paused', now: Date }) {
      const record: BillingStateRecord = {
        id: crypto.randomUUID(),
        workspaceId,
        state: billingState,
        changedAt: now,
        createdAt: now,
        updatedAt: now,
      }
      state.billingStates.push(record)
      return record
    },

    async getMetrics(now: Date) {
      const leadCount = state.leads.length
      const inviteSentCount = state.invites.length
      const workspaceActivatedCount = state.workspaces.filter((w) => w.status === 'active').length

      const firstEvents = new Map<string, Date>()
      state.changeEvents.forEach((event) => {
        const current = firstEvents.get(event.workspaceId)
        if (!current || event.createdAt < current) {
          firstEvents.set(event.workspaceId, event.createdAt)
        }
      })

      let firstAlertWithin15mCount = 0
      state.workspaces.forEach((workspace) => {
        const firstEventAt = firstEvents.get(workspace.id)
        if (firstEventAt) {
          const diff = firstEventAt.getTime() - workspace.createdAt.getTime()
          if (diff >= 0 && diff <= 15 * 60 * 1000) {
            firstAlertWithin15mCount++
          }
        }
      })

      const day14Ago = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
      const retainedWorkspaceIds = new Set(
        state.changeEvents
          .filter((event) => event.createdAt >= day14Ago)
          .map((event) => event.workspaceId)
      )
      const workspaceRetainedDay14Count = retainedWorkspaceIds.size

      return {
        leadCount,
        inviteSentCount,
        workspaceActivatedCount,
        firstAlertWithin15mCount,
        workspaceRetainedDay14Count,
      }
    },

    async checkHealth() {
      return true
    },
  }
}
