import { and, desc, eq, isNull, sql } from 'drizzle-orm'

import { createDb } from './client'
import { cleanupExpiredChangeEvents } from './retention'
import { billingStates, changeEvents, clusterTokens, clusters, workspaces } from './schema'

const workspaceId = 'workspace_acme_dev'
const clusterId = 'cluster_kind_local'

const assert = (condition: unknown, message: string) => {
  if (!condition) {
    throw new Error(message)
  }
}

const run = async () => {
  const { db, pool } = createDb()

  try {
    const workspace = await db.query.workspaces.findFirst({
      where: eq(workspaces.slug, 'acme-dev'),
    })
    assert(workspace?.ownerEmail === 'founder@example.com', 'Seeded workspace owner missing.')

    const cluster = await db.query.clusters.findFirst({
      where: and(eq(clusters.id, clusterId), eq(clusters.workspaceId, workspaceId)),
    })
    assert(cluster?.name === 'kind-local', 'Seeded cluster missing.')

    const tokenRecord = await db.query.clusterTokens.findFirst({
      where: and(
        eq(clusterTokens.token, 'kind-local-token-dev'),
        eq(clusterTokens.clusterId, clusterId),
        isNull(clusterTokens.revokedAt),
      ),
    })
    assert(Boolean(tokenRecord), 'Active cluster token lookup failed.')

    const staleEventId = `smoke_stale_${Date.now()}`
    const freshEventId = `smoke_fresh_${Date.now()}`

    await db.insert(changeEvents).values([
      {
        id: staleEventId,
        workspaceId,
        clusterId,
        fingerprint: `fingerprint_${staleEventId}`,
        namespace: 'payments',
        kind: 'Deployment',
        name: 'api',
        changedPaths: ['/spec/replicas'],
        repeatCount: 1,
        redactionFlags: [],
        createdAt: sql`now() - interval '31 days'` as unknown as Date,
        updatedAt: new Date(),
      },
      {
        id: freshEventId,
        workspaceId,
        clusterId,
        fingerprint: `fingerprint_${freshEventId}`,
        namespace: 'payments',
        kind: 'Deployment',
        name: 'api',
        changedPaths: ['/spec/template/spec/containers/0/image'],
        repeatCount: 1,
        redactionFlags: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]).onConflictDoNothing()

    const removedCount = await cleanupExpiredChangeEvents(db)
    assert(removedCount >= 1, 'Retention cleanup did not remove stale events.')

    const retainedEvent = await db.query.changeEvents.findFirst({
      where: eq(changeEvents.id, freshEventId),
    })
    const removedEvent = await db.query.changeEvents.findFirst({
      where: eq(changeEvents.id, staleEventId),
    })
    assert(Boolean(retainedEvent), 'Fresh change event was not retained.')
    assert(!removedEvent, 'Stale change event was not deleted by retention cleanup.')

    const latestBillingState = await db.query.billingStates.findFirst({
      where: eq(billingStates.workspaceId, workspaceId),
      orderBy: [desc(billingStates.changedAt)],
    })
    assert(latestBillingState?.state === 'trialing', 'Billing state read failed.')

    await db.execute(sql`delete from ${changeEvents} where ${changeEvents.id} = ${freshEventId}`)

    console.log('Smoke checks passed: retention, token lookup, and billing-state reads are healthy.')
  } finally {
    await pool.end()
  }
}

await run()
