import { Hono } from 'hono'

import { readSessionCookie } from './sessions'
import type { TenancyStore } from './store'

type EventsRouteOptions = {
  store: TenancyStore
}

export const createEventsRoutes = ({ store }: EventsRouteOptions) => {
  const app = new Hono()

  app.get('/recent', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const kind = c.req.query('kind')
    const namespace = c.req.query('namespace')

    const events = await store.listRecentEventsByWorkspace(session.workspaceId, {
      kind,
      namespace,
    })

    return c.json({ events })
  })

  app.get('/:id', async (c) => {
    const sessionToken = readSessionCookie(c)

    if (!sessionToken) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const session = await store.findSessionByToken(sessionToken)

    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    const eventId = c.req.param('id')
    const event = await store.getEventById(eventId)

    if (!event) {
      return c.json({ error: 'Not Found' }, 404)
    }

    if (event.workspaceId !== session.workspaceId) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    return c.json({ event })
  })

  return app
}
