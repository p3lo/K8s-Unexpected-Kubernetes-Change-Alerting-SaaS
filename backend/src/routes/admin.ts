import { Hono } from 'hono'

import { readSessionCookie } from './sessions'
import type { TenancyStore } from './store'

type AdminRouteOptions = {
  store: TenancyStore
  appBaseUrl: string
  now?: () => Date
  randomId?: () => string
}

export const createAdminRoutes = ({
  store,
  appBaseUrl,
  now = () => new Date(),
  randomId = () => crypto.randomUUID(),
}: AdminRouteOptions) => {
  const app = new Hono()

  app.get('/self', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session || !isValidSession(session, now)) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    return c.json({ user: { id: 'owner' } })
  })

  app.get('/leads', async (c) => {
    const leads = await store.listLeads()
    return c.json({ leads })
  })

  app.post('/leads', async (c) => {
    const body = await c.req.json().catch(() => null) as { workspaceSlug?: string, email?: string } | null

    if (!body?.workspaceSlug || !body?.email) {
      return c.json({ error: 'workspaceSlug and email are required' }, 400)
    }

    const workspaceSlug = body.workspaceSlug.trim()
    const email = body.email.trim()

    if (!WORKSPACE_SLUG_PATTERN.test(workspaceSlug)) {
      return c.json({ error: 'workspaceSlug must contain only lowercase letters, numbers, and hyphens' }, 400)
    }

    if (!EMAIL_PATTERN.test(email)) {
      return c.json({ error: 'email must be a valid email address' }, 400)
    }

    const lead = await store.upsertLead({
      workspaceSlug,
      email,
      status: 'pending',
      now: now(),
    })

    return c.json({ lead }, 201)
  })

  app.post('/invites', async (c) => {
    const body = await c.req.json().catch(() => null) as { workspaceSlug?: string, email?: string } | null

    if (!body?.workspaceSlug || !body?.email) {
      return c.json({ error: 'workspaceSlug and email are required' }, 400)
    }

    const timestamp = now()
    await store.approveLead(body.workspaceSlug, body.email, timestamp)
    const workspace = await store.ensureWorkspaceForInvite({
      workspaceSlug: body.workspaceSlug,
      email: body.email,
      now: timestamp,
    })

    const inviteToken = randomId()
    await store.createInvite({
      workspaceId: workspace.id,
      email: body.email,
      token: inviteToken,
      expiresAt: new Date(timestamp.getTime() + 1000 * 60 * 60 * 24 * 7),
      now: timestamp,
    })

    return c.json({
      inviteToken,
      inviteUrl: `${appBaseUrl}/invite?token=${inviteToken}`,
      workspace,
    }, 201)
  })

  app.post('/slack', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session || !isValidSession(session, now)) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const authenticatedSession = session

    const body = await c.req.json().catch(() => null) as { webhookUrl?: string } | null

    if (!body?.webhookUrl) {
      return c.json({ error: 'webhookUrl is required' }, 400)
    }

    const webhookUrl = body.webhookUrl.trim()

    if (!isValidSlackWebhookUrl(webhookUrl)) {
      return c.json({ error: 'webhookUrl must be a valid Slack incoming webhook URL' }, 400)
    }

    const connection = await store.saveSlackConnection({
      workspaceId: authenticatedSession.workspaceId,
      webhookUrl,
      now: now(),
    })

    return c.json({ connection }, 201)
  })

  app.post('/workspaces/:slug/suppression', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session || !isValidSession(session, now)) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const authenticatedSession = session

    const slug = c.req.param('slug')
    const workspace = await store.findWorkspaceBySlug(slug)

    if (!workspace) {
      return c.json({ error: 'Workspace not found' }, 404)
    }

    if (workspace.id !== authenticatedSession.workspaceId) {
      return c.json({ error: 'Forbidden' }, 403)
    }

    const body = await c.req.json().catch(() => null) as {
      deniedNamespaces?: unknown
      deniedKinds?: unknown
    } | null

    if (!body || !isStringArray(body.deniedNamespaces) || !isStringArray(body.deniedKinds)) {
      return c.json({ error: 'deniedNamespaces and deniedKinds must be arrays of strings' }, 400)
    }

    const updatedWorkspace = await store.updateWorkspaceSuppressionSettings({
      workspaceSlug: slug,
      deniedNamespaces: normalizeDenylist(body.deniedNamespaces),
      deniedKinds: normalizeDenylist(body.deniedKinds),
      now: now(),
    })

    return c.json({
      workspace: updatedWorkspace,
      suppression: {
        deniedNamespaces: updatedWorkspace?.deniedNamespaces ?? [],
        deniedKinds: updatedWorkspace?.deniedKinds ?? [],
      },
    })
  })

  app.post('/workspaces/:slug/billing-state', async (c) => {
    const slug = c.req.param('slug')
    const workspace = await store.findWorkspaceBySlug(slug)

    if (!workspace) {
      return c.json({ error: 'Workspace not found' }, 404)
    }

    const body = await c.req.json().catch(() => null) as { state?: string } | null

    if (!body?.state || !['trialing', 'paid', 'paused'].includes(body.state)) {
      return c.json({ error: 'Invalid state. Must be one of: trialing, paid, paused' }, 400)
    }

    const billingState = await store.setBillingState({
      workspaceId: workspace.id,
      state: body.state as 'trialing' | 'paid' | 'paused',
      now: now(),
    })

    return c.json({ billingState })
  })

  app.get('/metrics', async (c) => {
    const metrics = await store.getMetrics(now())
    return c.json(metrics)
  })

  return app
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === 'string')

const normalizeDenylist = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort()

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const WORKSPACE_SLUG_PATTERN = /^[a-z0-9-]+$/

const isValidSession = (
  session: Awaited<ReturnType<TenancyStore['findSessionByToken']>>,
  now: () => Date,
) => Boolean(session && session.expiresAt.getTime() > now().getTime())

const isValidSlackWebhookUrl = (value: string) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.href.startsWith('https://hooks.slack.com/')
  } catch {
    return false
  }
}
