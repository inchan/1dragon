import { PlanTier } from '@1dragon/shared'
import { describe, expect, it, vi } from 'vitest'
import { RoyaltyFreeBgmLibrary } from './royalty-free-library.js'

describe('RoyaltyFreeBgmLibrary', () => {
	it('provides 20 tracks for free and 200+ for starter', () => {
		const library = new RoyaltyFreeBgmLibrary()

		expect(library.listByTier(PlanTier.FREE)).toHaveLength(20)
		expect(library.listByTier(PlanTier.STARTER).length).toBeGreaterThanOrEqual(200)
	})

	it('selects a best match track by mood/style', () => {
		const library = new RoyaltyFreeBgmLibrary()
		const selected = library.selectBestMatch({
			planTier: PlanTier.FREE,
			mood: 'ENERGETIC',
			style: 'DYNAMIC',
			durationSec: 30,
			allowUdio: false,
		})

		expect(selected.tier).toBe(PlanTier.FREE)
		expect(selected.source).toBe('LIBRARY')
		expect(selected.id).toBe('free_bgm_1')
	})

	it('tracks have valid SoundHelix CDN URLs', () => {
		const library = new RoyaltyFreeBgmLibrary()
		const tracks = library.listByTier(PlanTier.FREE)

		for (const track of tracks) {
			expect(track.url).toMatch(
				/^https:\/\/www\.soundhelix\.com\/examples\/mp3\/SoundHelix-Song-\d+\.mp3$/,
			)
		}
	})

	it('uses the configured CDN for generated track URLs', async () => {
		vi.stubEnv('BGM_CDN_BASE_URL', 'https://my-cdn.example.com/bgm')
		vi.resetModules()
		try {
			const { RoyaltyFreeBgmLibrary: Library } = await import('./royalty-free-library.js')
			const [track] = new Library().listByTier(PlanTier.FREE)
			expect(track?.url).toBe('https://my-cdn.example.com/bgm/SoundHelix-Song-1.mp3')
		} finally {
			vi.unstubAllEnvs()
			vi.resetModules()
		}
	})

	it('tracks have required fields with valid values', () => {
		const library = new RoyaltyFreeBgmLibrary()
		const tracks = library.listByTier(PlanTier.FREE)

		for (const track of tracks) {
			expect(track.id).toBeTruthy()
			expect(track.title).toBeTruthy()
			expect(track.mood).toBeTruthy()
			expect(track.style).toBeTruthy()
			expect(track.bpm).toBeGreaterThan(0)
			expect(track.durationSec).toBeGreaterThan(0)
			expect(track.source).toBe('LIBRARY')
			expect(track.url).toMatch(/^https?:\/\//)
		}
	})
})
