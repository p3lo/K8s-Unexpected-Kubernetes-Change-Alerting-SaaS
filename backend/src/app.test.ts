import { readFileSync } from 'node:fs'

import { describe, expect, test } from 'bun:test'

import { createApp } from './app'
import { createMemoryTenancyStore } from './routes/store'

const now = new Date('2026-04-26T12:00:00.000Z')
const fixtureUrl = new URL('../test/fixtures/change-event.acme-dev.kind-local.payments.deployment-api.json', import.meta.url)
const adminSessionToken = 'admin-session-token'

const createBackgroundTaskHarness = () => {
  const tasks: Promise<unknown>[] = []

  return {
    scheduleBackgroundTask(task: Promise<unknown>) {
      tasks.push(task)
    },
    flush: async () => {
      await Promise.allSettled(tasks)
    },
  }
}

const createIdGenerator = (...values: string[]) => {
  let index = 0

  return () => {
    const value = values[index]
    index += 1
    return value ?? `generated-${index}`
  }
}

const loadFixture = async () => JSON.parse(readFileSync(fixtureUrl, 'utf8')) as Record<string, unknown>

const createWebhookStore = () => createMemoryTenancyStore({
  workspaces: [{
    id: 'workspace_acme_dev',
    slug: 'acme-dev',
    name: 'Acme Dev',
    ownerEmail: 'founder@example.com',
    status: 'active',
    deniedNamespaces: [],
    deniedKinds: [],
    createdAt: now,
    updatedAt: now,
  }],
  clusters: [{
    id: 'cluster_kind_local',
    workspaceId: 'workspace_acme_dev',
    name: 'kind-local',
    createdAt: now,
    updatedAt: now,
  }],
  clusterTokens: [{
    id: 'cluster_token_kind_local_dev',
    clusterId: 'cluster_kind_local',
    token: 'kind-local-token-dev',
    revokedAt: null,
    createdAt: now,
  }],
  sessions: [{
    id: 'session-1',
    workspaceId: 'workspace_acme_dev',
    ownerEmail: 'founder@example.com',
    token: 'session-fixed',
    expiresAt: new Date('2026-05-26T12:00:00.000Z'),
    createdAt: now,
  }],
})

describe('invite-only tenancy routes', () => {
  test('creates lead, invite, session, cluster token, and helm command', async () => {
    const store = createMemoryTenancyStore({
      sessions: [{
        id: 'session-admin',
        workspaceId: 'workspace-admin',
        ownerEmail: 'admin@example.com',
        token: adminSessionToken,
        expiresAt: new Date('2026-05-26T12:00:00.000Z'),
        createdAt: now,
      }],
    })
    const app = createApp({
      store,
      now: () => now,
      randomId: createIdGenerator('invite-fixed', 'session-fixed', 'token-dev'),
    })

    const leadResponse = await app.request('/api/admin/leads', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `session=${adminSessionToken}`,
      },
      body: JSON.stringify({ workspaceSlug: 'acme-dev', email: 'founder@example.com' }),
    })

    expect(leadResponse.status).toBe(201)
    expect((await leadResponse.json()).lead.status).toBe('pending')

    const inviteResponse = await app.request('/api/admin/invites', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `session=${adminSessionToken}`,
      },
      body: JSON.stringify({ workspaceSlug: 'acme-dev', email: 'founder@example.com' }),
    })

    expect(inviteResponse.status).toBe(201)
    expect(await inviteResponse.json()).toEqual({
      inviteToken: 'invite-fixed',
      inviteUrl: 'http://localhost:5173/invite?token=invite-fixed',
      workspace: expect.objectContaining({
        slug: 'acme-dev',
        status: 'invited',
      }),
    })

    const redeemResponse = await app.request('/api/invites/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteToken: 'invite-fixed' }),
    })

    expect(redeemResponse.status).toBe(200)
    expect(redeemResponse.headers.get('set-cookie')).toContain('session=session-fixed')
    expect(redeemResponse.headers.get('set-cookie')).toContain('HttpOnly')

    const clusterResponse = await app.request('/api/clusters', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'session=session-fixed',
      },
      body: JSON.stringify({ name: 'kind-local' }),
    })

    expect(clusterResponse.status).toBe(201)
    expect(await clusterResponse.json()).toEqual({
      cluster: expect.objectContaining({
        name: 'kind-local',
        workspaceId: expect.any(String),
      }),
      token: 'kind-local-token-dev',
      helmInstallCommand: 'helm install drift-agent ./charts/k8s-drift-agent --set clusterId=kind-local --set api.webhookUrl=http://localhost:3001/api/webhooks/drift --set api.apiKey=kind-local-token-dev',
    })
  })

  test('rejects invalid and expired invite tokens', async () => {
    const validNow = new Date('2026-04-26T12:00:00.000Z')
    const expiredInviteTime = new Date('2026-04-18T12:00:00.000Z')
    const store = createMemoryTenancyStore({
      workspaces: [{
        id: 'workspace-1',
        slug: 'acme-dev',
        name: 'Acme Dev',
        ownerEmail: 'founder@example.com',
        status: 'invited',
        deniedNamespaces: [],
        deniedKinds: [],
        createdAt: expiredInviteTime,
        updatedAt: expiredInviteTime,
      }],
      invites: [{
        id: 'invite-1',
        workspaceId: 'workspace-1',
        email: 'founder@example.com',
        token: 'expired-token',
        expiresAt: new Date('2026-04-25T12:00:00.000Z'),
        redeemedAt: null,
        createdAt: expiredInviteTime,
      }],
    })
    const app = createApp({
      store,
      now: () => validNow,
    })

    const missingResponse = await app.request('/api/invites/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteToken: 'missing-token' }),
    })

    expect(missingResponse.status).toBe(404)

    const expiredResponse = await app.request('/api/invites/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteToken: 'expired-token' }),
    })

    expect(expiredResponse.status).toBe(410)
  })

  test('rejects unauthorized cluster creation', async () => {
    const app = createApp({
      store: createMemoryTenancyStore(),
      now: () => now,
    })

    const response = await app.request('/api/clusters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'kind-local' }),
    })

    expect(response.status).toBe(401)
  })
})

describe('drift webhook ingest', () => {
  test('returns 401 without a bearer token', async () => {
    const app = createApp({
      store: createWebhookStore(),
      now: () => now,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(await loadFixture()),
    })

    expect(response.status).toBe(401)
  })

  test('returns 401 for an invalid bearer token', async () => {
    const app = createApp({
      store: createWebhookStore(),
      now: () => now,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token',
      },
      body: JSON.stringify(await loadFixture()),
    })

    expect(response.status).toBe(401)
  })

  test('accepts a valid fixture with a valid bearer token', async () => {
    const store = createWebhookStore()
    const tasks = createBackgroundTaskHarness()
    const fetchCalls: Array<{ url: string, body: string }> = []
    const app = createApp({
      store,
      now: () => now,
      fetchImpl: async (url, init) => {
        fetchCalls.push({ url: String(url), body: String(init?.body ?? '') })
        return new Response('ok', { status: 200 })
      },
      scheduleBackgroundTask: tasks.scheduleBackgroundTask,
    })

    store.findSlackConnectionByWorkspaceId = async () => ({
      id: 'slack-1',
      workspaceId: 'workspace_acme_dev',
      webhookUrl: 'https://hooks.slack.test/services/T1',
      createdAt: now,
      updatedAt: now,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer kind-local-token-dev',
      },
      body: JSON.stringify(await loadFixture()),
    })

    expect(response.status).toBe(202)
    await tasks.flush()

    const events = await store.listChangeEvents()
    expect(events).toHaveLength(1)
    expect(events[0]).toEqual(expect.objectContaining({
      workspaceId: 'workspace_acme_dev',
      clusterId: 'cluster_kind_local',
      namespace: 'payments',
      kind: 'Deployment',
      name: 'api',
      repeatCount: 1,
      changedPaths: [
        '/spec/replicas',
        '/spec/template/spec/containers/0/env/0/value',
        '/spec/template/spec/containers/0/image',
      ],
    }))

    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.url).toBe('https://hooks.slack.test/services/T1')
    expect(fetchCalls[0]?.body).toContain('Unexpected Kubernetes Change Alert')
    expect(fetchCalls[0]?.body).toContain('workspace_acme_dev')

    const deliveries = await store.listAlertDeliveries()
    expect(deliveries).toEqual([expect.objectContaining({
      eventId: events[0]?.id,
      status: 'delivered',
      attempts: 1,
      lastAttemptAt: now,
    })])
  })

  test('deduplicates identical payloads within five minutes', async () => {
    const store = createWebhookStore()
    const tasks = createBackgroundTaskHarness()
    let fetchCalls = 0
    const app = createApp({
      store,
      now: () => now,
      fetchImpl: async () => {
        fetchCalls += 1
        return new Response('ok', { status: 200 })
      },
      scheduleBackgroundTask: tasks.scheduleBackgroundTask,
    })

    store.findSlackConnectionByWorkspaceId = async () => ({
      id: 'slack-1',
      workspaceId: 'workspace_acme_dev',
      webhookUrl: 'https://hooks.slack.test/services/T1',
      createdAt: now,
      updatedAt: now,
    })

    const body = JSON.stringify(await loadFixture())

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await app.request('/api/webhooks/drift', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer kind-local-token-dev',
        },
        body,
      })

      expect(response.status).toBe(202)
    }

    await tasks.flush()

    const events = await store.listChangeEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.repeatCount).toBe(3)
    expect(fetchCalls).toBe(1)
  })

  test('suppresses Slack delivery for denied namespaces and kinds', async () => {
    const store = createWebhookStore()
    const tasks = createBackgroundTaskHarness()
    let fetchCalls = 0

    await store.updateWorkspaceSuppressionSettings({
      workspaceSlug: 'acme-dev',
      deniedNamespaces: ['payments'],
      deniedKinds: ['StatefulSet'],
      now,
    })

    store.findSlackConnectionByWorkspaceId = async () => ({
      id: 'slack-1',
      workspaceId: 'workspace_acme_dev',
      webhookUrl: 'https://hooks.slack.test/services/T1',
      createdAt: now,
      updatedAt: now,
    })

    const app = createApp({
      store,
      now: () => now,
      fetchImpl: async () => {
        fetchCalls += 1
        return new Response('ok', { status: 200 })
      },
      scheduleBackgroundTask: tasks.scheduleBackgroundTask,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer kind-local-token-dev',
      },
      body: JSON.stringify(await loadFixture()),
    })

    expect(response.status).toBe(202)
    await tasks.flush()

    expect(fetchCalls).toBe(0)
    expect(await store.listAlertDeliveries()).toEqual([])
  })

  test('retries Slack delivery on transient failures', async () => {
    const store = createWebhookStore()
    const tasks = createBackgroundTaskHarness()
    const sleepCalls: number[] = []
    let attempt = 0

    store.findSlackConnectionByWorkspaceId = async () => ({
      id: 'slack-1',
      workspaceId: 'workspace_acme_dev',
      webhookUrl: 'https://hooks.slack.test/services/T1',
      createdAt: now,
      updatedAt: now,
    })

    const app = createApp({
      store,
      now: () => now,
      fetchImpl: async () => {
        attempt += 1

        if (attempt === 1) {
          return new Response('bad gateway', { status: 502 })
        }

        if (attempt === 2) {
          throw new Error('network error')
        }

        return new Response('ok', { status: 200 })
      },
      sleep: async (ms) => {
        sleepCalls.push(ms)
      },
      scheduleBackgroundTask: tasks.scheduleBackgroundTask,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer kind-local-token-dev',
      },
      body: JSON.stringify(await loadFixture()),
    })

    expect(response.status).toBe(202)
    await tasks.flush()

    expect(attempt).toBe(3)
    expect(sleepCalls).toEqual([1000, 2000])

    const deliveries = await store.listAlertDeliveries()
    expect(deliveries).toEqual([expect.objectContaining({
      status: 'delivered',
      attempts: 3,
      lastAttemptAt: now,
    })])
  })

  test('returns 400 for an invalid payload shape', async () => {
    const app = createApp({
      store: createWebhookStore(),
      now: () => now,
    })

    const response = await app.request('/api/webhooks/drift', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer kind-local-token-dev',
      },
      body: JSON.stringify({ namespace: 'payments', kind: 'Deployment', name: 'api' }),
    })

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual(expect.objectContaining({
      error: 'Invalid change event payload',
      details: expect.arrayContaining(['workspaceId must be a string']),
    }))
  })
})

describe('slack integration management', () => {
  test('updates workspace suppression settings for the authenticated owner', async () => {
    const store = createWebhookStore()
    const app = createApp({
      store,
      now: () => now,
    })

    const response = await app.request('/api/admin/workspaces/acme-dev/suppression', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'session=session-fixed',
      },
      body: JSON.stringify({
        deniedNamespaces: ['payments', 'payments', ' ops '],
        deniedKinds: ['Deployment', 'deployment'],
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(expect.objectContaining({
      suppression: {
        deniedNamespaces: ['ops', 'payments'],
        deniedKinds: ['Deployment', 'deployment'],
      },
    }))

    await expect(store.getWorkspaceSuppressionSettings('workspace_acme_dev')).resolves.toEqual({
      deniedNamespaces: ['ops', 'payments'],
      deniedKinds: ['Deployment', 'deployment'],
    })
  })

  test('sends a synthetic Slack connectivity test', async () => {
    const store = createWebhookStore()
    const fetchCalls: string[] = []
    store.findSlackConnectionByWorkspaceId = async () => ({
      id: 'slack-1',
      workspaceId: 'workspace_acme_dev',
      webhookUrl: 'https://hooks.slack.test/services/T1',
      createdAt: now,
      updatedAt: now,
    })

    const app = createApp({
      store,
      now: () => now,
      fetchImpl: async (_url, init) => {
        fetchCalls.push(String(init?.body ?? ''))
        return new Response('ok', { status: 200 })
      },
    })

    const response = await app.request('/api/slack/test', {
      method: 'POST',
      headers: {
        Cookie: 'session=session-fixed',
      },
    })

    expect(response.status).toBe(202)
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]).toContain('Connectivity Test')
    expect(fetchCalls[0]).toContain('This is a test message from DriftAlert. Your Slack integration is working!')
  })
})

describe('observability', () => {
  test('GET /health returns 200', async () => {
    const app = createApp({
      store: createMemoryTenancyStore(),
      now: () => now,
    })

    const response = await app.request('/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'healthy',
      version: '1.0.0',
      timestamp: now.toISOString(),
    })
  })

  test('GET /ready returns 200 when store is healthy', async () => {
    const app = createApp({
      store: createMemoryTenancyStore(),
      now: () => now,
    })

    const response = await app.request('/ready')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      status: 'ready',
      timestamp: now.toISOString(),
    })
  })

  test('GET /ready returns 503 when store is unhealthy', async () => {
    const store = createMemoryTenancyStore()
    store.checkHealth = async () => false

    const app = createApp({
      store,
      now: () => now,
    })

    const response = await app.request('/ready')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      status: 'not_ready',
      reason: 'database unavailable',
      timestamp: now.toISOString(),
    })
  })
})
