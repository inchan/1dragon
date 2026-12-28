import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Client } from 'pg'
import { load, save, type Placement } from './db.ts'
import { digest, inspect, publish, read, verified, type Asset } from './files.ts'
import { catalogManifestSchema, type CatalogManifest } from './manifest.ts'

function checkManifest(manifest: CatalogManifest): string[] {
	const issues: string[] = []
	for (const role of ['thumbnail', 'representative']) {
		if (!manifest.images.some((image) => image.role === role))
			issues.push(`MISSING_${role.toUpperCase()}`)
	}
	const details = manifest.images.filter((image) => image.role === 'detail').length
	if (manifest.detailImageCount === null) issues.push('DETAILS_UNKNOWN')
	else if (details !== manifest.detailImageCount) issues.push('DETAIL_COUNT_MISMATCH')
	else if (!details && !manifest.detailText?.trim()) issues.push('NO_DETAIL_TEXT')
	return issues
}

export async function ingest(db: Client, root: string, directory: string) {
	const input = await read(directory, 'manifest.json')
	const manifest = catalogManifestSchema.parse(JSON.parse(input.toString('utf8')))
	const byFile = new Map<string, Omit<Placement, 'position'>>()
	const byDigest = new Map<string, Asset>()
	const placements: Placement[] = []

	async function collect(file: string) {
		let error = 'READ_FAILED'
		try {
			const data = await read(directory, file)
			const sha256 = digest(data)
			let asset = byDigest.get(sha256)
			if (!asset) {
				error = 'INVALID_IMAGE'
				asset = await inspect(data, sha256)
				error = 'WRITE_FAILED'
				await publish(root, asset, data)
				byDigest.set(sha256, asset)
			}
			return { asset, error: null }
		} catch {
			return { error, asset: null }
		}
	}

	for (const [position, { file }] of manifest.images.entries()) {
		const result = byFile.get(file) ?? await collect(file)
		byFile.set(file, result)
		placements.push({ position, ...result })
	}
	const failures = placements.flatMap(({ position, error }) => error ? [{ position, error }] : [])
	const issues = checkManifest(manifest)
	const status = issues.length || failures.length ? 'PARTIAL' : 'COMPLETE'
	// A restored bundle may use different filenames for the same content.
	const images = manifest.images.map(entry => ({ ...entry, file: undefined }))
	const fingerprint = digest(JSON.stringify({ manifest: { ...manifest, images }, placements, status }))
	const snapshotId = await save(db, { manifest, placements, status, digest: fingerprint })
	return {
		snapshotId, status, issues, failures,
		declared: placements.length,
		stored: placements.length - failures.length,
		expectedDetails: manifest.detailImageCount,
		storedDetails: placements.filter(p => p.asset && images[p.position]?.role === 'detail').length,
	}
}

const extensions = new Map([['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp']])

export async function restore(db: Client, root: string, snapshotId: string, out: string) {
	const record = await load(db, snapshotId)
	const write = (file: string, data: string | Buffer) =>
		writeFile(join(out, file), data, { flag: 'wx', mode: 0o600 })
	await mkdir(out, { mode: 0o700 })
	try {
		const images = record.manifest.images.map((image, i) => ({ ...image, file: `missing-${i}` }))
		let restored = 0
		for (const { position, asset } of record.placements) {
			if (!asset) continue
			const ext = extensions.get(asset.mime)
			const entry = images[position]
			if (!entry || !ext) throw new Error('Invalid image')
			entry.file = `${String(position).padStart(4, '0')}.${ext}`
			await write(entry.file, await verified(root, asset))
			restored++
		}
		await write('manifest.json', JSON.stringify({ ...record.manifest, images }, null, 2))
		await write('snapshot.json', JSON.stringify({ snapshotId, ...record }, null, 2))
		return { snapshotId, status: record.status, restored }
	} catch (error) {
		await rm(out, { recursive: true, force: true })
		throw error
	}
}
