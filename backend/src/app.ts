import { createHash } from 'node:crypto'

import { isChangeEvent, type ChangeEvent } from '../../packages/types/index'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'

import { createAdminRoutes } from './routes/admin'
import { createClusterRoutes } from './routes/clusters'
import { createEventsRoutes } from './routes/events'
import { createInviteRoutes } from './routes/invites'
import { readSessionCookie } from './routes/sessions'
import { createDrizzleTenancyStore, type ChangeEventRecord, type TenancyStore } from './routes/store'

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
type SlackPayload = {
  text: string
  blocks: Array<{
    type: 'section'
    text: {
      type: 'mrkdwn'
      text: string
    }
  }>
}

type CreateAppOptions = {
  store: TenancyStore
  appBaseUrl?: string
  webhookUrl?: string
  now?: () => Date
  randomId?: () => string
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
  scheduleBackgroundTask?: (task: Promise<void>) => void
}

const changeEventKeys = [
  'workspaceId',
  'clusterId',
  'eventId',
  'fingerprint',
  'namespace',
  'kind',
  'name',
  'timestamp',
  'changedPaths',
  'repeatCount',
  'sourceVersion',
  'redactionFlags',
  'diff',
] as const

const resourceDiffKeys = ['hasChanges', 'jsonPatch'] as const
const jsonPatchOperationKeys = ['op', 'path', 'value', 'from'] as const

export const createApp = ({
  store,
  appBaseUrl = 'http://localhost:5173',
  webhookUrl = 'http://localhost:3001/api/webhooks/drift',
  now,
  randomId,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  scheduleBackgroundTask = (task) => {
    void task.catch(() => {
      // Background task failures are handled within the task lifecycle.
    })
  },
}: CreateAppOptions) => {
  const app = new Hono()
  const getNow = now ?? (() => new Date())

  app.use('*', requestId())
  app.use('*', logger())

  app.use('/api/*', cors({
    origin: appBaseUrl,
    credentials: true,
  }))

  app.get('/', (c) => c.text('K8s Drift Alerting API is running!'))

  app.get('/health', (c) => c.json({
    status: 'healthy',
    version: '1.0.0',
    timestamp: getNow().toISOString(),
  }))

  app.get('/ready', async (c) => {
    const isHealthy = await store.checkHealth()

    if (!isHealthy) {
      return c.json({
        status: 'not_ready',
        reason: 'database unavailable',
        timestamp: getNow().toISOString(),
      }, 503)
    }

    return c.json({
      status: 'ready',
      timestamp: getNow().toISOString(),
    })
  })

  app.post('/api/webhooks/drift', async (c) => {
    const token = extractBearerToken(c.req.header('Authorization'))

    if (!token) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const clusterToken = await store.findActiveClusterToken(token)

    if (!clusterToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    let body: unknown

    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }

    const validation = validateChangeEventPayload(body)

    if (!validation.ok) {
      return c.json({ error: 'Invalid change event payload', details: validation.errors }, 400)
    }

    const event = validation.value
    const acceptedAt = getNow()

    const result = await store.saveChangeEvent({
      workspaceId: clusterToken.workspaceId,
      clusterId: clusterToken.clusterId,
      fingerprint: computeFingerprint({
        clusterId: clusterToken.clusterId,
        namespace: event.namespace,
        kind: event.kind,
        name: event.name,
        changedPaths: event.changedPaths,
      }),
      namespace: event.namespace,
      kind: event.kind,
      name: event.name,
      changedPaths: [...event.changedPaths].sort(),
      redactionFlags: event.redactionFlags,
      now: acceptedAt,
    })

    if (result.status === 'created') {
      scheduleBackgroundTask(deliverSlackAlertForEvent({
        event: result.event,
        store,
        appBaseUrl,
        fetchImpl,
        sleep,
        now: getNow,
      }))
    }

    return c.json({ status: 'accepted' }, 202)
  })

  app.post('/api/slack/test', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const connection = await store.findSlackConnectionByWorkspaceId(session.workspaceId)

    if (!connection) {
      return c.json({ error: 'Slack connection not configured' }, 404)
    }

    const delivery = await sendSlackMessageWithRetry({
      webhookUrl: connection.webhookUrl,
      payload: buildSlackConnectivityTestPayload({
        workspaceId: session.workspaceId,
        appBaseUrl,
      }),
      fetchImpl,
      sleep,
    })

    if (delivery.status === 'failed') {
      return c.json({ error: 'Slack test failed' }, 502)
    }

    return c.json({ status: 'accepted' }, 202)
  })

  app.post('/api/leads', async (c) => {
    const body = await c.req.json().catch(() => null) as { workspaceSlug?: string, email?: string } | null

    if (!body?.workspaceSlug || !body?.email) {
      return c.json({ error: 'workspaceSlug and email are required' }, 400)
    }

    const workspaceSlug = body.workspaceSlug.trim()
    const email = body.email.trim()

    if (!/^[a-z0-9-]+$/.test(workspaceSlug)) {
      return c.json({ error: 'workspaceSlug must contain only lowercase letters, numbers, and hyphens' }, 400)
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ error: 'email must be a valid email address' }, 400)
    }

    const lead = await store.upsertLead({
      workspaceSlug,
      email,
      status: 'pending',
      now: getNow(),
    })

    return c.json({ lead }, 201)
  })

  app.use('/api/admin/*', async (c, next) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session || session.expiresAt.getTime() <= getNow().getTime()) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    await next()
  })

  app.route('/api/admin', createAdminRoutes({ store, appBaseUrl, now, randomId }))
  app.route('/api/invites', createInviteRoutes({ store, now, randomId }))
  app.route('/api/clusters', createClusterRoutes({ store, webhookUrl, now, randomId }))
  app.route('/api/events', createEventsRoutes({ store }))

  return app
}

export { createDrizzleTenancyStore }

const extractBearerToken = (authorization: string | undefined) => {
  if (!authorization) {
    return null
  }

  const match = authorization.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() || null
}

const computeFingerprint = ({
  clusterId,
  namespace,
  kind,
  name,
  changedPaths,
}: {
  clusterId: string
  namespace: string
  kind: string
  name: string
  changedPaths: string[]
}) => createHash('sha256')
  .update([clusterId, namespace, kind, name, [...changedPaths].sort().join(',')].join('|'))
  .digest('hex')

const validateChangeEventPayload = (value: unknown): { ok: true, value: ChangeEvent } | { ok: false, errors: string[] } => {
  const errors = collectChangeEventValidationErrors(value)

  if (!isChangeEvent(value) || errors.length > 0) {
    return {
      ok: false,
      errors: errors.length > 0 ? errors : ['Payload does not satisfy ChangeEvent schema'],
    }
  }

  return { ok: true, value }
}

const collectChangeEventValidationErrors = (value: unknown): string[] => {
  if (!isRecord(value)) {
    return ['Payload must be an object']
  }

  const errors: string[] = []

  errors.push(...findUnexpectedKeys(value, changeEventKeys, 'payload'))

  if (!isString(value.workspaceId)) errors.push('workspaceId must be a string')
  if (!isString(value.clusterId)) errors.push('clusterId must be a string')
  if (!isString(value.eventId)) errors.push('eventId must be a string')
  if (!isString(value.fingerprint)) errors.push('fingerprint must be a string')
  if (!isString(value.namespace)) errors.push('namespace must be a string')
  if (!isString(value.kind)) errors.push('kind must be a string')
  if (!isString(value.name)) errors.push('name must be a string')
  if (!isString(value.timestamp)) errors.push('timestamp must be a string')
  if (!isStringArray(value.changedPaths)) errors.push('changedPaths must be an array of strings')
  if (!Number.isInteger(value.repeatCount)) errors.push('repeatCount must be an integer')
  if (!isString(value.sourceVersion)) errors.push('sourceVersion must be a string')
  if (!isStringArray(value.redactionFlags)) errors.push('redactionFlags must be an array of strings')

  if (value.diff !== undefined) {
    errors.push(...collectResourceDiffErrors(value.diff))
  }

  return errors
}

const collectResourceDiffErrors = (value: unknown): string[] => {
  if (!isRecord(value)) {
    return ['diff must be an object']
  }

  const errors = findUnexpectedKeys(value, resourceDiffKeys, 'diff')

  if (typeof value.hasChanges !== 'boolean') {
    errors.push('diff.hasChanges must be a boolean')
  }

  if (value.jsonPatch !== undefined) {
    if (!Array.isArray(value.jsonPatch)) {
      errors.push('diff.jsonPatch must be an array')
    } else {
      value.jsonPatch.forEach((operation, index) => {
        errors.push(...collectJsonPatchOperationErrors(operation, index))
      })
    }
  }

  return errors
}

const collectJsonPatchOperationErrors = (value: unknown, index: number): string[] => {
  if (!isRecord(value)) {
    return [`diff.jsonPatch[${index}] must be an object`]
  }

  const errors = findUnexpectedKeys(value, jsonPatchOperationKeys, `diff.jsonPatch[${index}]`)

  if (!isString(value.op)) {
    errors.push(`diff.jsonPatch[${index}].op must be a string`)
  }

  if (!isString(value.path)) {
    errors.push(`diff.jsonPatch[${index}].path must be a string`)
  }

  if (value.from !== undefined && !isString(value.from)) {
    errors.push(`diff.jsonPatch[${index}].from must be a string when present`)
  }

  return errors
}

const findUnexpectedKeys = <Key extends string>(
  record: Record<string, unknown>,
  allowedKeys: readonly Key[],
  label: string,
) => Object.keys(record)
  .filter((key) => !allowedKeys.includes(key as Key))
  .map((key) => `${label} contains unexpected key: ${key}`)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isString = (value: unknown): value is string => typeof value === 'string'
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)

const deliverSlackAlertForEvent = async ({
    event,
    store,
    appBaseUrl,
    fetchImpl,
    sleep,
    now,
  }: {
    event: ChangeEventRecord
    store: TenancyStore
    appBaseUrl: string
    fetchImpl: FetchLike
    sleep: (ms: number) => Promise<void>
    now: () => Date
  }) => {
    const suppression = await store.getWorkspaceSuppressionSettings(event.workspaceId)

    if (matchesSuppression(event, suppression)) {
      return
    }

    const connection = await store.findSlackConnectionByWorkspaceId(event.workspaceId)

    if (!connection) {
      return
    }

    await sendSlackMessageWithRetry({
      webhookUrl: connection.webhookUrl,
      payload: buildSlackAlertPayload({ event, appBaseUrl }),
      fetchImpl,
      sleep,
      onAttempt: async (attempt) => {
        const timestamp = now()
        await store.recordAlertDelivery({
          eventId: event.id,
          status: 'pending',
          attempts: attempt,
          lastAttemptAt: timestamp,
          now: timestamp,
        })
      },
      onSettled: async ({ attempt, status }) => {
        const timestamp = now()
        await store.recordAlertDelivery({
          eventId: event.id,
          status,
          attempts: attempt,
          lastAttemptAt: timestamp,
          now: timestamp,
        })
      },
    })
  }


const buildSlackAlertPayload = ({ event, appBaseUrl }: { event: ChangeEventRecord, appBaseUrl: string }): SlackPayload => ({
  text: 'K8s Change Alert',
  blocks: [{
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: [
        '*Unexpected Kubernetes Change Alert*',
        '',
        `Workspace: \`${event.workspaceId}\``,
        `Cluster: \`${event.clusterId}\``,
        `Namespace: \`${event.namespace}\``,
        `Resource: \`${event.kind}/${event.name}\``,
        `Changed paths: \`${event.changedPaths.join(', ')}\``,
        '',
        `<${appBaseUrl}/dashboard/events/${event.id}|View in Dashboard>`,
      ].join('\n'),
    },
  }],
})

const buildSlackConnectivityTestPayload = ({ workspaceId, appBaseUrl }: { workspaceId: string, appBaseUrl: string }): SlackPayload => ({
  text: 'DriftAlert Slack connectivity test',
  blocks: [{
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: [
        '*Connectivity Test*',
        '',
        'This is a test message from DriftAlert. Your Slack integration is working!',
        `Workspace: \`${workspaceId}\``,
        '',
        `<${appBaseUrl}/dashboard|Open Dashboard>`,
      ].join('\n'),
    },
  }],
})

const matchesSuppression = (
  event: Pick<ChangeEventRecord, 'namespace' | 'kind'>,
  suppression: { deniedNamespaces: string[], deniedKinds: string[] },
) => {
  const deniedNamespaces = new Set(suppression.deniedNamespaces.map(normalizeSuppressionValue))
  const deniedKinds = new Set(suppression.deniedKinds.map(normalizeSuppressionValue))

  return deniedNamespaces.has(normalizeSuppressionValue(event.namespace))
    || deniedKinds.has(normalizeSuppressionValue(event.kind))
}

const normalizeSuppressionValue = (value: string) => value.trim().toLowerCase()

const sendSlackMessageWithRetry = async ({
  webhookUrl,
  payload,
  fetchImpl,
  sleep,
  onAttempt,
  onSettled,
}: {
  webhookUrl: string
  payload: SlackPayload
  fetchImpl: FetchLike
  sleep: (ms: number) => Promise<void>
  onAttempt?: (attempt: number) => Promise<void>
  onSettled?: (result: { attempt: number, status: 'delivered' | 'failed' }) => Promise<void>
}) => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await onAttempt?.(attempt)

    try {
      const response = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (response.ok) {
        await onSettled?.({ attempt, status: 'delivered' })
        return { status: 'delivered' as const, attempts: attempt }
      }

      if (response.status < 500 || attempt === 3) {
        await onSettled?.({ attempt, status: 'failed' })
        return { status: 'failed' as const, attempts: attempt }
      }
    } catch {
      // Network errors are retried up to the configured attempt limit.
      if (attempt === 3) {
        await onSettled?.({ attempt, status: 'failed' })
        return { status: 'failed' as const, attempts: attempt }
      }
    }

    await sleep(2 ** (attempt - 1) * 1000)
  }

  await onSettled?.({ attempt: 3, status: 'failed' })
  return { status: 'failed' as const, attempts: 3 }
}
