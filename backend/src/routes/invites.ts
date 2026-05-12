import { Hono } from 'hono'

import { SESSION_TTL_MS, createSessionCookie } from './sessions'
import type { TenancyStore } from './store'

type InviteRouteOptions = {
  store: TenancyStore
  now?: () => Date
  randomId?: () => string
}

export const createInviteRoutes = ({
  store,
  now = () => new Date(),
  randomId = () => crypto.randomUUID(),
}: InviteRouteOptions) => {
  const app = new Hono()

  app.post('/redeem', async (c) => {
    const body = await c.req.json().catch(() => null) as { inviteToken?: string } | null

    if (!body?.inviteToken) {
      return c.json({ error: 'inviteToken is required' }, 400)
    }

    const invite = await store.findInviteByToken(body.inviteToken)

    if (!invite) {
      return c.json({ error: 'Invite not found' }, 404)
    }

    const timestamp = now()

    if (invite.redeemedAt) {
      return c.json({ error: 'Invite already redeemed' }, 409)
    }

    if (invite.expiresAt.getTime() <= timestamp.getTime()) {
      return c.json({ error: 'Invite expired' }, 410)
    }

    await store.redeemInvite(invite.id, timestamp)
    const workspace = await store.activateWorkspace(invite.workspaceId, invite.email, timestamp)
    const sessionToken = randomId()
    const expiresAt = new Date(timestamp.getTime() + SESSION_TTL_MS)
    await store.createSession({
      workspaceId: workspace.id,
      ownerEmail: invite.email,
      token: sessionToken,
      expiresAt,
      now: timestamp,
    })

    createSessionCookie(c, sessionToken, expiresAt)

    return c.json({
      workspace,
      ownerEmail: invite.email,
    }, 200)
  })

  return app
}
