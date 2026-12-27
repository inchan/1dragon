import { UNAUTHORIZED_RESPONSE } from '@/shared/error-utils.js'
import type { Context, Hono } from 'hono'
import { auth } from './better-auth.js'

export function setupAuthRoutes(app: Hono): void {
	app.all('/api/auth/*', (c) => auth.handler(c.req.raw))
}

export async function requireAuth(
	c: Context,
	next: () => Promise<void>,
): Promise<Response | undefined> {
	const session = await auth.api.getSession({
		headers: c.req.raw.headers,
	})

	if (!session) {
		return c.json(UNAUTHORIZED_RESPONSE, 401)
	}

	c.set('user', session.user)
	c.set('session', session.session)

	await next()
}

// Hono 컨텍스트 타입 확장
declare module 'hono' {
	interface ContextVariableMap {
		user: typeof auth.$Infer.Session.user | null
		session: typeof auth.$Infer.Session.session | null
	}
}
