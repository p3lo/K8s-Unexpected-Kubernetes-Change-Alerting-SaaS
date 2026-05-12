import { getCookie, setCookie } from 'hono/cookie'
import type { Context } from 'hono'

export const SESSION_COOKIE_NAME = 'session'
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30

export type SessionRecord = {
  id: string
  ownerEmail: string
  workspaceId: string
  token: string
  expiresAt: Date
  createdAt: Date
}

export const createSessionCookie = (c: Context, token: string, expiresAt: Date) => {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    sameSite: 'Lax',
    secure: process.env.NODE_ENV === 'production',
    expires: expiresAt,
  })
}

export const readSessionCookie = (c: Context) => getCookie(c, SESSION_COOKIE_NAME)
