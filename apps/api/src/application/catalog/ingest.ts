import { createHash } from 'node:crypto'
import { type CatalogManifest, catalogManifestSchema } from '@1dragon/shared'
import sharp from 'sharp'
import type {
	AssetStore,
	CatalogAsset,
	CatalogPlacement,
	CatalogRecord,
	CatalogRepository,
} from '../../domain/catalog/ports.js'

function digest(value: Buffer | string): string {
	return createHash('sha256').update(value).digest('hex')
}

async function inspect(data: Buffer, sha256: string): Promise<CatalogAsset> {
	const image = sharp(data, { limitInputPixels: 80_000_000, failOn: 'warning' })
	const { width, height, format, pages } = await image.metadata()
	if (!width || !height || !['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) !== 1) {
		throw new Error('Unsupported image')
	}
	// Decode pixels to reject truncated files. Keep the exact input, never the preview.
	await image.resize(1, 1).raw().toBuffer()
	return {
		sha256,
		key: `catalog/${sha256}`,
		mime: `image/${format}`,
		width,
		height,
		bytes: data.length,
	}
}

type Reader = (file: string) => Promise<Buffer>

type FileResult = Omit<CatalogPlacement, 'position'>

async function collect(
	file: string,
	read: Reader,
	store: AssetStore,
	byDigest: Map<string, CatalogAsset>,
): Promise<FileResult> {
	let error = 'READ_FAILED'
	try {
		const data = await read(file)
		error = 'INVALID_IMAGE'
		const sha256 = digest(data)
		let asset = byDigest.get(sha256)
		if (!asset) {
			asset = await inspect(data, sha256)
			error = 'WRITE_FAILED'
			await store.put(asset.key, data, asset.mime)
			byDigest.set(sha256, asset)
		}
		return { asset, error: null }
	} catch {
		// Store only stage codes. The original exception can include local paths or credentials.
		return { error, asset: null }
	}
}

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

interface ImportSummary {
	snapshotId: string
	status: CatalogRecord['status']
	declared: number
	expectedDetails: number | null
	storedDetails: number
	stored: number
	failures: { position: number; error: string }[]
	issues: string[]
}

export async function ingest(
	input: unknown,
	read: Reader,
	store: AssetStore,
	repo: CatalogRepository,
): Promise<ImportSummary> {
	const manifest = catalogManifestSchema.parse(input)
	// Cache only metadata within this import. A retry reads the bundle afresh.
	const byFile = new Map<string, FileResult>()
	const byDigest = new Map<string, CatalogAsset>()
	const placements: CatalogPlacement[] = []
	for (const [position, { file }] of manifest.images.entries()) {
		const result = byFile.get(file) ?? (await collect(file, read, store, byDigest))
		byFile.set(file, result)
		placements.push({ position, ...result })
	}
	const failures = placements.flatMap(({ position, error }) => (error ? [{ position, error }] : []))
	const issues = checkManifest(manifest)
	const status = issues.length || failures.length ? 'PARTIAL' : 'COMPLETE'
	// The strict Zod schema and placement builder emit fields in a fixed order.
	// A local filename changes on export. Keep the original name on the first
	// snapshot, but identify successful placements by their content and provenance.
	const images = manifest.images.map((entry, index) =>
		placements[index]?.asset ? { ...entry, file: undefined } : entry,
	)
	const fingerprint = digest(
		JSON.stringify({ manifest: { ...manifest, images }, placements, status }),
	)
	const snapshotId = await repo.save({ manifest, placements, status, digest: fingerprint })
	return {
		snapshotId,
		status,
		declared: placements.length,
		expectedDetails: manifest.detailImageCount,
		storedDetails: placements.filter(
			(p) => p.asset && manifest.images[p.position]?.role === 'detail',
		).length,
		stored: placements.length - failures.length,
		failures,
		issues,
	}
}

export async function restore(
	snapshotId: string,
	repo: CatalogRepository,
	store: AssetStore,
	emit: (position: number, data: Buffer, asset: CatalogAsset) => Promise<void>,
): Promise<CatalogRecord> {
	const record = await repo.get(snapshotId)
	if (!record) throw new Error('Snapshot not found')
	if (record.placements.length !== record.manifest.images.length)
		throw new Error('Missing placements')
	for (const [index, { position, asset, error }] of record.placements.entries()) {
		if (index !== position || (!asset && (!error || record.status === 'COMPLETE')))
			throw new Error('Invalid placement')
		if (!asset) continue
		const bytes = await store.read(asset.key)
		if (bytes.length !== asset.bytes || digest(bytes) !== asset.sha256)
			throw new Error(`Image checksum mismatch at position ${position}`)
		await emit(position, bytes, asset)
	}
	return record
}
