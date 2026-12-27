import { describe, expect, it } from 'vitest'
import { router } from './App'

describe('page routes', () => {
	it.each([
		'/dashboard',
		'/login',
		'/onboarding',
		'/pricing',
		'/products/analyze',
		'/settings',
		'/settings/billing',
		'/settings/profile',
		'/studio/create',
	])('matches the existing %s URL with or without a trailing slash', (path) => {
		for (const url of [path, `${path}/`]) {
			expect(router.matchRoutes(url).at(-1)?.routeId).toBe(path)
		}
	})
	it('keeps the job id in the result URL', () => {
		const match = router.matchRoutes('/studio/result/job_7').at(-1)
		expect(match?.params).toMatchObject({ jobId: 'job_7' })
	})
})
