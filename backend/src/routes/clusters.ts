import { Hono } from 'hono'

import { readSessionCookie } from './sessions'
import type { TenancyStore } from './store'

type ClusterRouteOptions = {
  store: TenancyStore
  webhookUrl: string
  now?: () => Date
  randomId?: () => string
}

export const createClusterRoutes = ({
  store,
  webhookUrl,
  now = () => new Date(),
  randomId = () => crypto.randomUUID(),
}: ClusterRouteOptions) => {
  const app = new Hono()

  app.post('/', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session || session.expiresAt.getTime() <= now().getTime()) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const body = await c.req.json().catch(() => null) as { name?: string } | null

    if (!body?.name) {
      return c.json({ error: 'name is required' }, 400)
    }

    const normalizedName = body.name.trim()

    if (!CLUSTER_NAME_PATTERN.test(normalizedName)) {
      return c.json({ error: 'name must contain only lowercase letters, numbers, and hyphens' }, 400)
    }

    const timestamp = now()
    const cluster = await store.createCluster({
      workspaceId: session.workspaceId,
      name: normalizedName,
      now: timestamp,
    })

    await store.revokeActiveClusterTokens(cluster.id, timestamp)
    const token = `${cluster.name}-${randomId()}`
    await store.createClusterToken({
      clusterId: cluster.id,
      token,
      now: timestamp,
    })

    return c.json({
      cluster,
      token,
      helmInstallCommand: `helm install drift-agent ./charts/k8s-drift-agent --set clusterId=${cluster.name} --set api.webhookUrl=${webhookUrl} --set api.apiKey=${token}`,
    }, 201)
  })

  return app
}

const CLUSTER_NAME_PATTERN = /^[a-z0-9-]+$/
