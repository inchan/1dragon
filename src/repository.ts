import { and, asc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { OcrResult } from './ocr/tesseract.js'
import type { CatalogAsset, CatalogRecord, CatalogRepository, OcrCache } from './ports.js'
import {
	catalogAssets,
	catalogAttempts,
	catalogListings,
	catalogOcr,
	catalogPlacements,
	catalogSnapshots,
} from './schema.js'
import type * as schema from './schema.js'

type Database = NodePgDatabase<typeof schema>

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

async function savePlacements(
	tx: Transaction,
	snapshotId: string,
	placements: CatalogRecord['placements'],
): Promise<void> {
	const unique = new Map<string, CatalogAsset>()
	for (const { asset } of placements) {
		if (asset) unique.set(asset.sha256, asset)
	}
	if (unique.size) {
		// Use the same lock order across imports that share multiple image files.
		const assets = [...unique.values()].sort((a, b) => a.sha256.localeCompare(b.sha256))
		await tx
			.insert(catalogAssets)
			.values(assets)
			.onConflictDoNothing({ target: catalogAssets.sha256 })
	}
	if (placements.length) {
		await tx.insert(catalogPlacements).values(
			placements.map(({ position, asset, error }) => ({
				snapshotId,
				position,
				sha256: asset?.sha256 ?? null,
				error,
			})),
		)
	}
}

export class DrizzleCatalogRepository implements CatalogRepository, OcrCache {
	public constructor(private readonly db: Database) {}

	public async save(record: CatalogRecord): Promise<string> {
		const { manifest, placements, digest, status } = record
		const { source, storeId, productId } = manifest
		return this.db.transaction(async (tx) => {
			await tx.insert(catalogListings).values({ source, storeId, productId }).onConflictDoNothing()
			const [listing] = await tx
				.select({ id: catalogListings.id })
				.from(catalogListings)
				.where(
					and(
						eq(catalogListings.source, source),
						eq(catalogListings.storeId, storeId),
						eq(catalogListings.productId, productId),
					),
				)
			if (!listing) throw new Error('Missing catalog listing after insert')

			const [created] = await tx
				.insert(catalogSnapshots)
				.values({ listingId: listing.id, digest, manifest, status })
				.onConflictDoNothing()
				.returning({ id: catalogSnapshots.id })
			let snapshotId = created?.id
			if (snapshotId) {
				await savePlacements(tx, snapshotId, placements)
			} else {
				// A separate SELECT sees the winning concurrent transaction under READ COMMITTED.
				const [existing] = await tx
					.select({ id: catalogSnapshots.id })
					.from(catalogSnapshots)
					.where(
						and(eq(catalogSnapshots.listingId, listing.id), eq(catalogSnapshots.digest, digest)),
					)
				if (!existing) throw new Error('Missing catalog snapshot after insert')
				snapshotId = existing.id
			}
			await tx.insert(catalogAttempts).values({ snapshotId })
			return snapshotId
		})
	}

	public async get(snapshotId: string): Promise<CatalogRecord | null> {
		const [snapshot] = await this.db
			.select({
				manifest: catalogSnapshots.manifest,
				digest: catalogSnapshots.digest,
				status: catalogSnapshots.status,
			})
			.from(catalogSnapshots)
			.where(eq(catalogSnapshots.id, snapshotId))
		if (!snapshot) return null

		const placements = await this.db
			.select({
				position: catalogPlacements.position,
				error: catalogPlacements.error,
				asset: catalogAssets,
			})
			.from(catalogPlacements)
			.leftJoin(catalogAssets, eq(catalogPlacements.sha256, catalogAssets.sha256))
			.where(eq(catalogPlacements.snapshotId, snapshotId))
			.orderBy(asc(catalogPlacements.position))
		return { ...snapshot, placements }
	}

	async findText(sha256: string, engine: string) {
		const [row] = await this.db
			.select({ text: catalogOcr.text, words: catalogOcr.words })
			.from(catalogOcr)
			.where(and(eq(catalogOcr.sha256, sha256), eq(catalogOcr.engine, engine)))
		return row
	}

	async saveText(sha256: string, engine: string, result: OcrResult) {
		const [created] = await this.db
			.insert(catalogOcr)
			.values({ sha256, engine, ...result })
			.onConflictDoNothing()
			.returning({ sha256: catalogOcr.sha256 })
		if (created) return result
		const existing = await this.findText(sha256, engine)
		if (!existing) throw new Error('Missing OCR result after concurrent insert')
		return existing
	}
}
