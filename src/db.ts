import type { Client } from 'pg'
import type { Asset } from './files.ts'
import type { CatalogManifest } from './manifest.ts'

export type Placement = { position: number; asset: Asset | null; error: string | null }
type Snapshot = {
	manifest: CatalogManifest
	placements: Placement[]
	digest: string
	status: 'COMPLETE' | 'PARTIAL'
}

export async function save(db: Client, record: Snapshot) {
	const { manifest, placements, digest, status } = record
	const listing = [manifest.source, manifest.storeId, manifest.productId]
	await db.query('BEGIN')
	try {
		await db.query(`INSERT INTO catalog_listings(source, store_id, product_id)
			VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, listing)
		const { rows: [item] } = await db.query<{ id: string }>(
			'SELECT id FROM catalog_listings WHERE source=$1 AND store_id=$2 AND product_id=$3', listing)
		if (!item) throw new Error('Missing listing')
		const { rows: [created] } = await db.query<{ id: string }>(
			`INSERT INTO catalog_snapshots(listing_id, digest, manifest, status)
			 VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
			[item.id, digest, manifest, status])
		let snapshotId = created?.id
		if (snapshotId) {
			const assets = placements.flatMap(p => p.asset ? [p.asset] : [])
			await db.query(`INSERT INTO catalog_assets(sha256, key, mime, width, height, bytes)
				SELECT DISTINCT a.sha256, a.key, a.mime, a.width, a.height, a.bytes
				FROM jsonb_populate_recordset(NULL::catalog_assets, $1) a
				ORDER BY a.sha256 ON CONFLICT DO NOTHING`, [JSON.stringify(assets)])
			await db.query(`INSERT INTO catalog_placements(snapshot_id, position, sha256, error)
				SELECT $2, (p->>'position')::int, p->'asset'->>'sha256', p->>'error'
				FROM jsonb_array_elements($1) p`, [JSON.stringify(placements), snapshotId])
		} else {
			// A separate statement sees the winner of a concurrent import.
			const previous = await db.query<{ id: string }>(
				'SELECT id FROM catalog_snapshots WHERE listing_id=$1 AND digest=$2', [item.id, digest])
			snapshotId = previous.rows[0]?.id
		}
		if (!snapshotId) throw new Error('Missing snapshot')
		await db.query('INSERT INTO catalog_attempts(snapshot_id) VALUES ($1)', [snapshotId])
		await db.query('COMMIT')
		return snapshotId
	} catch (error) {
		await db.query('ROLLBACK')
		throw error
	}
}

export async function load(db: Client, id: string): Promise<Snapshot> {
	const { rows: [snapshot] } = await db.query<Omit<Snapshot, 'placements'>>(
		'SELECT manifest, digest, status FROM catalog_snapshots WHERE id=$1', [id])
	if (!snapshot) throw new Error('Unknown snapshot')
	const { rows: placements } = await db.query<Placement>(
		`SELECT p.position, p.error, to_jsonb(a) AS asset
		 FROM catalog_placements p LEFT JOIN catalog_assets a USING (sha256)
		 WHERE p.snapshot_id=$1 ORDER BY p.position`, [id])
	if (placements.length !== snapshot.manifest.images.length ||
		placements.some((p, i) => p.position !== i || (!p.asset && (!p.error || snapshot.status === 'COMPLETE')))) {
		throw new Error('Invalid placements')
	}
	return { ...snapshot, placements }
}
