import { mkdir, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { S3Client } from '@aws-sdk/client-s3'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { z } from 'zod'
import { ingest, restore } from '../src/application/catalog/ingest.js'
import type { AssetStore } from '../src/domain/catalog/ports.js'
import { LocalAssetStore, bundleReader } from '../src/infrastructure/catalog/files.js'
import { S3AssetStore } from '../src/infrastructure/catalog/s3.js'
import { DrizzleCatalogRepository } from '../src/infrastructure/persistence/repositories/catalog.repository.js'
import * as schema from '../src/infrastructure/persistence/schema.js'

function required(name: string): string {
	const value = process.env[name]
	if (!value) throw new Error(`Set ${name}`)
	return value
}

function assetStore(): AssetStore {
	const root = required('CATALOG_STORAGE')
	if (root === 's3') {
		const s3 = new S3Client({
			endpoint: required('S3_ENDPOINT'),
			region: process.env.S3_REGION ?? 'auto',
			forcePathStyle: true,
			credentials: {
				accessKeyId: required('S3_ACCESS_KEY'),
				secretAccessKey: required('S3_SECRET_KEY'),
			},
		})
		return new S3AssetStore(s3, required('S3_BUCKET'))
	}
	if (!isAbsolute(root))
		throw new Error('CATALOG_STORAGE must be an absolute private directory or s3')
	return new LocalAssetStore(root)
}

async function run(): Promise<void> {
	const [command, arg, out] = process.argv.slice(2)
	const importing = command === 'import' && arg && isAbsolute(arg) && !out
	const exporting = command === 'restore' && arg && out && isAbsolute(out)
	if (!importing && !exporting)
		throw new Error('Usage: catalog import /bundle | catalog restore <snapshotId> /new-directory')
	const pool = new Pool({ connectionString: required('DATABASE_URL') })
	try {
		const repo = new DrizzleCatalogRepository(drizzle(pool, { schema }))
		const store = assetStore()
		if (command === 'import' && arg) {
			const read = bundleReader(arg)
			const manifest = JSON.parse((await read('manifest.json')).toString('utf8'))
			const result = await ingest(manifest, read, store, repo)
			console.log(JSON.stringify(result))
			if (result.status === 'PARTIAL') process.exitCode = 2
			return
		}
		if (!out) throw new Error('Missing output directory')
		const id = z.string().uuid().parse(arg)
		await mkdir(out, { mode: 0o700 })
		try {
			await exportBundle(id, out, repo, store)
		} catch (error) {
			// Only clean a fresh directory created by this invocation.
			await rm(out, { recursive: true, force: true })
			throw error
		}
	} finally {
		await pool.end()
	}
}

async function exportBundle(
	id: string,
	out: string,
	repo: DrizzleCatalogRepository,
	store: AssetStore,
): Promise<void> {
	const paths = new Map<number, string>()
	const record = await restore(id, repo, store, async (position, data, asset) => {
		const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[asset.mime]
		if (!extension) throw new Error('Unknown stored format')
		const filename = `${String(position).padStart(4, '0')}.${extension}`
		await writeFile(join(out, filename), data, { flag: 'wx', mode: 0o600 })
		paths.set(position, filename)
	})
	const images = record.manifest.images.map((image, pos) => ({
		...image,
		file: paths.get(pos) ?? `missing-${pos}`,
	}))
	// Never use seller paths as export targets. Write the verified record last.
	await writeFile(
		join(out, 'manifest.json'),
		JSON.stringify({ ...record.manifest, images }, null, 2),
		{ flag: 'wx', mode: 0o600 },
	)
	await writeFile(
		join(out, 'snapshot.json'),
		JSON.stringify({ snapshotId: id, ...record }, null, 2),
		{ flag: 'wx', mode: 0o600 },
	)
	console.log(JSON.stringify({ snapshotId: id, status: record.status, restored: paths.size }))
	if (record.status === 'PARTIAL') process.exitCode = 2
}

run().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : 'Catalog operation failed')
	process.exitCode = 1
})
