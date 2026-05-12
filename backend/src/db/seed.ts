import { and, desc, eq, isNull } from 'drizzle-orm'

import { createDb } from './client'
import {
  billingStates,
  clusterTokens,
  clusters,
  workspaceLeads,
  workspaces,
} from './schema'

const ids = {
  lead: 'lead_acme_dev_founder',
  workspace: 'workspace_acme_dev',
  cluster: 'cluster_kind_local',
  clusterToken: 'cluster_token_kind_local_dev',
  billingState: 'billing_state_acme_dev_trialing',
}

const now = () => new Date()

const run = async () => {
  const { db, pool } = createDb()

  try {
    await db.insert(workspaceLeads).values({
      id: ids.lead,
      workspaceSlug: 'acme-dev',
      email: 'founder@example.com',
      status: 'approved',
      createdAt: now(),
      updatedAt: now(),
    }).onConflictDoUpdate({
      target: [workspaceLeads.workspaceSlug, workspaceLeads.email],
      set: {
        status: 'approved',
        updatedAt: now(),
      },
    })

    await db.insert(workspaces).values({
      id: ids.workspace,
      slug: 'acme-dev',
      name: 'Acme Dev',
      ownerEmail: 'founder@example.com',
      status: 'active',
      createdAt: now(),
      updatedAt: now(),
    }).onConflictDoUpdate({
      target: workspaces.slug,
      set: {
        name: 'Acme Dev',
        ownerEmail: 'founder@example.com',
        status: 'active',
        updatedAt: now(),
      },
    })

    await db.insert(clusters).values({
      id: ids.cluster,
      workspaceId: ids.workspace,
      name: 'kind-local',
      createdAt: now(),
      updatedAt: now(),
    }).onConflictDoUpdate({
      target: [clusters.workspaceId, clusters.name],
      set: {
        updatedAt: now(),
      },
    })

    const existingToken = await db.query.clusterTokens.findFirst({
      where: and(
        eq(clusterTokens.clusterId, ids.cluster),
        eq(clusterTokens.token, 'kind-local-token-dev'),
        isNull(clusterTokens.revokedAt),
      ),
    })

    if (!existingToken) {
      await db.insert(clusterTokens).values({
        id: ids.clusterToken,
        clusterId: ids.cluster,
        token: 'kind-local-token-dev',
        revokedAt: null,
        createdAt: now(),
      }).onConflictDoNothing()
    }

    const latestBillingState = await db.query.billingStates.findFirst({
      where: eq(billingStates.workspaceId, ids.workspace),
      orderBy: [desc(billingStates.changedAt)],
    })

    if (!latestBillingState || latestBillingState.state !== 'trialing') {
      await db.insert(billingStates).values({
        id: `${ids.billingState}_${Date.now()}`,
        workspaceId: ids.workspace,
        state: 'trialing',
        changedAt: now(),
        createdAt: now(),
        updatedAt: now(),
      })
    }

    console.log('Seed data is ready for workspace acme-dev.')
  } finally {
    await pool.end()
  }
}

await run()
