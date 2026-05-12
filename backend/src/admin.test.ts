import { describe, expect, test } from 'bun:test'
import { createApp } from './app'
import { createMemoryTenancyStore } from './routes/store'

const now = new Date('2026-04-26T12:00:00.000Z')
const adminSessionToken = 'admin-session-token'

const createAuthenticatedStore = (seed?: Parameters<typeof createMemoryTenancyStore>[0]) => createMemoryTenancyStore({
  ...seed,
  sessions: [{
    id: 'session-1',
    workspaceId: 'workspace-admin',
    ownerEmail: 'admin@example.com',
    token: adminSessionToken,
    expiresAt: new Date('2026-05-26T12:00:00.000Z'),
    createdAt: now,
  }],
})

const authenticatedHeaders = {
  Cookie: `session=${adminSessionToken}`,
}

describe('admin business routes', () => {
  test('GET /api/admin/leads returns all leads', async () => {
    const store = createAuthenticatedStore({
      leads: [
        {
          id: 'lead-1',
          workspaceSlug: 'acme-dev',
          email: 'founder@example.com',
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
    const app = createApp({ store, now: () => now })

    const response = await app.request('/api/admin/leads', {
      headers: authenticatedHeaders,
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.leads).toHaveLength(1)
    expect(body.leads[0].workspaceSlug).toBe('acme-dev')
  })

  test('POST /api/admin/workspaces/:slug/billing-state updates state', async () => {
    const store = createAuthenticatedStore({
      workspaces: [
        {
          id: 'workspace-1',
          slug: 'acme-dev',
          name: 'Acme Dev',
          ownerEmail: 'founder@example.com',
          status: 'active',
          deniedNamespaces: [],
          deniedKinds: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
    const app = createApp({ store, now: () => now })

    const response = await app.request('/api/admin/workspaces/acme-dev/billing-state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authenticatedHeaders,
      },
      body: JSON.stringify({ state: 'paid' }),
    })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.billingState.state).toBe('paid')
    expect(body.billingState.workspaceId).toBe('workspace-1')
  })

  test('POST /api/admin/workspaces/:slug/billing-state rejects invalid state', async () => {
    const store = createAuthenticatedStore({
      workspaces: [
        {
          id: 'workspace-1',
          slug: 'acme-dev',
          name: 'Acme Dev',
          ownerEmail: 'founder@example.com',
          status: 'active',
          deniedNamespaces: [],
          deniedKinds: [],
          createdAt: now,
          updatedAt: now,
        },
      ],
    })
    const app = createApp({ store, now: () => now })

    const response = await app.request('/api/admin/workspaces/acme-dev/billing-state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authenticatedHeaders,
      },
      body: JSON.stringify({ state: 'invalid' }),
    })

    expect(response.status).toBe(400)
  })

  test('GET /api/admin/metrics returns business metrics', async () => {
    const workspaceId = 'workspace-1'
    const creationTime = new Date(now.getTime() - 20 * 60 * 1000) // 20 mins ago
    const eventTime = new Date(now.getTime() - 10 * 60 * 1000) // 10 mins ago (within 15 mins of creation)
    
    const store = createAuthenticatedStore({
      leads: [{ id: 'l1', workspaceSlug: 's1', email: 'e1', status: 'pending', createdAt: now, updatedAt: now }],
      workspaces: [{
        id: workspaceId,
        slug: 'acme-dev',
        name: 'Acme Dev',
        ownerEmail: 'founder@example.com',
        status: 'active',
        deniedNamespaces: [],
        deniedKinds: [],
        createdAt: creationTime,
        updatedAt: creationTime,
      }],
      changeEvents: [{
        id: 'e1',
        workspaceId,
        clusterId: 'c1',
        fingerprint: 'f1',
        namespace: 'n1',
        kind: 'k1',
        name: 'name1',
        changedPaths: [],
        repeatCount: 1,
        redactionFlags: [],
        createdAt: eventTime,
        updatedAt: eventTime,
      }]
    })
    const app = createApp({ store, now: () => now })

    const response = await app.request('/api/admin/metrics', {
      headers: authenticatedHeaders,
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual({
      leadCount: 1,
      inviteSentCount: 0,
      workspaceActivatedCount: 1,
      firstAlertWithin15mCount: 1,
      workspaceRetainedDay14Count: 1,
    })
  })
})
