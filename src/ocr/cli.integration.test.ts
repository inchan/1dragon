import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Pool } from 'pg'
import sharp from 'sharp'
import { expect, it } from 'vitest'

const connectionString = process.env.CATALOG_TEST_DATABASE_URL?.trim()

it.skipIf(!connectionString)(
	'imports, recognizes the original only once, and restores it without seller files',
	async () => {
		const root = await mkdtemp(join(tmpdir(), 'ocr-cli-'))
		const pool = new Pool({ connectionString })
		const env = { ...process.env }
		env.DATABASE_URL = connectionString
		env.CATALOG_STORAGE = join(root, 'storage')
		env.OCR_LANG = 'kor+eng'
		env.OCR_REVISION = randomUUID()
		async function cli(...args: string[]) {
			const { stdout } = await promisify(execFile)(
				process.execPath,
				['--import', 'tsx', 'src/cli.ts', ...args],
				{ env },
			)
			return JSON.parse(stdout)
		}
		try {
			const manifest = JSON.parse(await readFile('docs/examples/catalog/manifest.json', 'utf8'))
			manifest.storeId = `fixture-${randomUUID()}`
			manifest.detailImageCount = 2
			manifest.images.push({ ...manifest.images[2] })
			const image = Buffer.from(`<svg width="1100" height="490" xmlns="http://www.w3.org/2000/svg">
 <rect width="100%" height="100%" fill="white"/>
 <g font-size="64" font-family="Noto Sans CJK KR">
 <text x="65" y="125">제품 용량 750 ml</text>
 <text x="65" y="250">판매 가격 12,900원</text>
 <text x="65" y="375">SPORTS BOTTLE</text>
 </g></svg>`)
			const png = await sharp(image).png().toBuffer()
			await writeFile(join(root, 'manifest.json'), JSON.stringify(manifest))
			await writeFile(join(root, 'detail.png'), png)
			await sharp(png).resize(120).png().toFile(join(root, 'cover.png'))
			const { snapshotId } = await cli('import', root)
			await rm(join(root, 'detail.png'))
			await rm(join(root, 'cover.png'))
			const first = await cli('ocr', snapshotId)
			expect(first.status).toBe('COMPLETE')
			expect(first.details).toMatchObject([
				{ position: 2, error: null },
				{ position: 3, error: null },
			])
			expect(first.details[0].text).toMatch(/용량\s*750/)
			expect(first.details[0].text).toContain('12,900')
			expect(await cli('ocr', snapshotId)).toEqual(first)
			const { rows } = await pool.query(
				'SELECT sha256,text,words FROM catalog_ocr WHERE engine=$1',
				[first.engine],
			)
			expect(rows).toHaveLength(1)
			expect(rows[0]).toMatchObject({
				sha256: first.details[0].sha256,
				text: first.details[0].text,
			})
			expect(rows[0].words).toContainEqual(
				expect.objectContaining({
					text: '750',
					top: expect.any(Number),
					confidence: expect.any(Number),
				}),
			)
			const out = join(root, 'restore')
			await cli('restore', snapshotId, out)
			expect((await readFile(join(out, '0002.png'))).equals(png)).toBe(true)
			expect((await cli('import', out)).snapshotId).toBe(snapshotId)
			// A null byte is valid JSON but cannot be stored by PostgreSQL JSONB.
			manifest.detailText = 'SENSITIVE-TEST-MARKER\u0000'
			await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest))
			await expect(cli('import', out)).rejects.toMatchObject({
				code: 1,
				stderr: expect.not.stringContaining('SENSITIVE-TEST-MARKER'),
			})
		} finally {
			await pool.end()
			await rm(root, { recursive: true, force: true })
		}
	},
	30000,
)
