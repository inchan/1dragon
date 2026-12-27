import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { engineId, recognize } from './tesseract.js'

afterEach(() => {
	vi.unstubAllEnvs()
})

it(
	'keeps repeated lines in a tall image and reads a line crossing a seam once',
	{ timeout: 20_000 },
	async () => {
		vi.stubEnv('OCR_LANG', 'eng')
		const source = Buffer.from(`<svg width="640" height="16600" xmlns="http://www.w3.org/2000/svg">
		<rect width="100%" height="100%" fill="white"/>
		<g font-family="DejaVu Sans" font-size="64">
			<text x="30" y="120">PRODUCT 200</text>
			<text x="30" y="8212">PRODUCT 300</text>
			<text x="30" y="16500">PRODUCT 200</text>
		</g>
	</svg>`)
		const result = await recognize(await sharp(source).png().toBuffer())
		expect(result.text).toBe('PRODUCT 200\nPRODUCT 300\nPRODUCT 200')
		expect(result.words).toHaveLength(6)
		for (const [index, word] of result.words.entries()) {
			const baseline = [120, 8212, 16500][Math.floor(index / 2)] ?? 0
			expect(word.top).toBeGreaterThan(baseline - 65)
			expect(word.top).toBeLessThan(baseline - 30)
			expect(word.top + word.height).toBeLessThanOrEqual(baseline + 5)
			expect(word.left).toBeGreaterThanOrEqual(30)
			expect(word.left + word.width).toBeLessThanOrEqual(640)
			expect(word.confidence).toBeGreaterThanOrEqual(0)
			expect(word.confidence).toBeLessThanOrEqual(100)
		}
	},
)

it('accepts a blank WebP without inventing text', async () => {
	vi.stubEnv('OCR_LANG', 'eng')
	const bytes = await sharp({
		create: { width: 640, height: 250, channels: 3, background: 'white' },
	})
		.webp()
		.toBuffer()
	await expect(recognize(bytes)).resolves.toEqual({ text: '', words: [] })
})

it('includes the recognition settings in the cache identity and refuses partial language fallback', async () => {
	vi.stubEnv('OCR_LANG', 'eng')
	vi.stubEnv('OCR_REVISION', '1')
	const first = await engineId()
	expect(first).toContain('eng')
	vi.stubEnv('OCR_REVISION', '2')
	expect(await engineId()).not.toBe(first)
	vi.stubEnv('OCR_LANG', 'zzz+eng')
	await expect(engineId()).rejects.toThrow('Missing Tesseract language data')
})

it('reads sparse Korean product labels with a price and unit', async () => {
	vi.stubEnv('OCR_LANG', 'kor+eng')
	const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="920" height="320">
 <rect width="100%" height="100%" fill="white"/>
 <g font-family="Noto Sans CJK KR" font-size="64">
 <text x="60" y="120">장갑 100매</text>
 <text x="60" y="240">판매 가격 4,900원</text>
 </g></svg>`)
	const bytes = await sharp(svg).png().toBuffer()
	const { text } = await recognize(bytes)
	expect(text).toMatch(/100\s*매/)
	expect(text).toContain('4,900')
})
