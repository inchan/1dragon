import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { ingest, restore } from '../../../application/catalog/ingest.js'
import { LocalAssetStore, bundleReader } from '../../catalog/files.js'
import * as schema from '../schema.js'
import { DrizzleCatalogRepository } from './catalog.repository.js'

// An explicitly selected, migrated test DB. Keep the run's rows for inspection.
const connectionString = process.env.CATALOG_TEST_DATABASE_URL?.trim()

it.skipIf(!connectionString)(
	'round-trips ten products and retains independent revisions in PostgreSQL',
	async () => {
		const root = await mkdtemp(join(tmpdir(), 'catalog-db-'))
		const pool = new Pool({ connectionString })
		const repository = new DrizzleCatalogRepository(drizzle(pool, { schema }))
		const store = new LocalAssetStore(join(root, 'objects'))
		const read = bundleReader(root)
		const storeId = `fixture-${randomUUID()}`
		const sample = (id: number) => ({
			source: 'naver',
			storeId,
			productId: String(id),
			url: `https://example.org/products/${id}`,
			name: `테스트 상품 ${id}`,
			salePrice: 4900,
			detailImageCount: 2,
			options: [{ id: 'blue', name: '파랑' }],
			images: [
				{ role: 'thumbnail', file: 'cover.png' },
				{ role: 'representative', file: 'cover.png' },
				{ role: 'detail', file: 'long.png' },
				{ role: 'detail', file: 'cover.png' },
				{ role: 'option', optionId: 'blue', file: 'cover.png' },
			],
		})
		const save = (input: unknown) => ingest(input, read, store, repository)
		const png = (height: number) =>
			sharp({ create: { width: 12, height, channels: 3, background: 'blue' } })
				.png()
				.toBuffer()
		try {
			const [cover, long, changed] = await Promise.all([png(12), png(5000), png(5001)])
			await writeFile(join(root, 'cover.png'), cover)
			const first = sample(1)
			const partial = await save(first)
			expect(partial.status).toBe('PARTIAL')
			await writeFile(join(root, 'long.png'), long)
			const [complete, concurrent] = await Promise.all([save(first), save(first)])
			expect(complete.status).toBe('COMPLETE')
			expect(complete.snapshotId).not.toBe(partial.snapshotId)
			expect(concurrent.snapshotId).toBe(complete.snapshotId)
			expect((await save(first)).snapshotId).toBe(complete.snapshotId)
			expect((await repository.get(partial.snapshotId))?.placements[2]).toEqual({
				position: 2,
				asset: null,
				error: 'READ_FAILED',
			})
			for (let id = 2; id <= 10; id++) {
				const saved = await save(sample(id))
				expect(saved).toMatchObject({ status: 'COMPLETE', stored: 5 })
				expect((await repository.get(saved.snapshotId))?.manifest.productId).toBe(String(id))
			}

			const repriced = await save({ ...first, salePrice: 3900 })
			expect((await repository.get(repriced.snapshotId))?.manifest.salePrice).toBe(3900)
			expect(await readdir(join(root, 'objects/catalog'))).toHaveLength(2)
			await writeFile(join(root, 'long.png'), changed)
			const replaced = await save(first)
			const wholesale = await save({ ...first, source: 'domeggook', supplyPrice: 2000 })
			expect((await repository.get(wholesale.snapshotId))?.manifest.source).toBe('domeggook')
			expect(await readdir(join(root, 'objects/catalog'))).toHaveLength(3)

			// Restore from persisted bytes after deleting all input files.
			await rm(join(root, 'long.png'))
			await rm(join(root, 'cover.png'))
			for (const [version, expected] of [
				[complete, long],
				[replaced, changed],
			] as const) {
				const output: Buffer[] = []
				const restored = await restore(
					version.snapshotId,
					repository,
					store,
					async (position, bytes) => {
						output[position] = bytes
					},
				)
				expect(restored.manifest).toMatchObject(first)
				expect(output).toEqual([cover, cover, expected, cover, cover])
			}
			const { rows } = await pool.query(
				`SELECT count(DISTINCT l.id)::int listings, count(DISTINCT s.id)::int snapshots, count(*)::int attempts
			 FROM catalog_listings l JOIN catalog_snapshots s ON s.listing_id = l.id
			 JOIN catalog_attempts a ON a.snapshot_id = s.id WHERE l.store_id = $1`,
				[storeId],
			)
			expect(rows).toEqual([{ listings: 11, snapshots: 14, attempts: 16 }])
		} finally {
			await pool.end()
			await rm(root, { recursive: true, force: true })
		}
	},
	30000,
)
