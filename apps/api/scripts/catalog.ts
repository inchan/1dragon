import { mkdir, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { S3Client } from '@aws-sdk/client-s3'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { z } from 'zod'
import { ingest, restore } from '../src/application/catalog/ingest.js'
import type { AssetStore, CatalogRepository } from '../src/domain/catalog/ports.js'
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

const extensions = new Map([
	['image/png', 'png'],
	['image/jpeg', 'jpg'],
	['image/webp', 'webp'],
])
const absolutePath = z.string().refine(isAbsolute)
const argumentsSchema = z.union([
	z.tuple([z.literal('import'), absolutePath]),
	z.tuple([z.literal('restore'), z.string().uuid(), absolutePath]),
])

async function run(): Promise<void> {
	const args = argumentsSchema.safeParse(process.argv.slice(2))
	if (!args.success)
		throw new Error('Usage: catalog import /bundle | catalog restore <snapshotId> /new-directory')
	const [command, arg, out] = args.data
	const pool = new Pool({ connectionString: required('DATABASE_URL') })
	try {
		const repo = new DrizzleCatalogRepository(drizzle(pool, { schema }))
		const store = assetStore()
		const result =
			command === 'import'
				? await importBundle(arg, repo, store)
				: await exportBundle(arg, out, repo, store)
		console.log(JSON.stringify(result))
		if (result.status === 'PARTIAL') process.exitCode = 2
	} finally {
		await pool.end()
	}
}

async function importBundle(directory: string, repo: CatalogRepository, store: AssetStore) {
	const read = bundleReader(directory)
	const manifest = JSON.parse((await read('manifest.json')).toString('utf8'))
	return ingest(manifest, read, store, repo)
}

async function exportBundle(id: string, out: string, repo: CatalogRepository, store: AssetStore) {
	const write = (file: string, data: string | Buffer) =>
		writeFile(join(out, file), data, { flag: 'wx', mode: 0o600 })
	await mkdir(out, { mode: 0o700 })
	try {
		const paths = new Map<number, string>()
		const record = await restore(id, repo, store, async (position, data, asset) => {
			const extension = extensions.get(asset.mime)
			if (!extension) throw new Error('Unknown stored format')
			const filename = `${String(position).padStart(4, '0')}.${extension}`
			await write(filename, data)
			paths.set(position, filename)
		})
		const images = record.manifest.images.map((image, pos) => ({
			...image,
			file: paths.get(pos) ?? `missing-${pos}`,
		}))
		// Never use seller paths as export targets. Write the verified record last.
		await write('manifest.json', JSON.stringify({ ...record.manifest, images }, null, 2))
		await write('snapshot.json', JSON.stringify({ snapshotId: id, ...record }, null, 2))
		return { snapshotId: id, status: record.status, restored: paths.size }
	} catch (error) {
		// Only clean a fresh directory created by this invocation.
		await rm(out, { recursive: true, force: true })
		throw error
	}
}

run().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : 'Catalog operation failed')
	process.exitCode = 1
})
