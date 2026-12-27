import { mkdir, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { z } from 'zod'
import { LocalAssetStore, bundleReader } from './files.js'
import { ingest, restore } from './ingest.js'
import { extractDetails } from './ocr/details.js'
import type { AssetStore, CatalogRepository } from './ports.js'
import { DrizzleCatalogRepository } from './repository.js'
import * as schema from './schema.js'

class UsageError extends Error {}

function required(name: string): string {
	const value = process.env[name]
	if (!value) throw new UsageError(`Set ${name}`)
	return value
}

function assetStore(): AssetStore {
	const root = required('CATALOG_STORAGE')
	if (!isAbsolute(root))
		throw new UsageError('CATALOG_STORAGE must be an absolute private directory')
	return new LocalAssetStore(root)
}

const extensions = new Map([
	['image/png', 'png'],
	['image/jpeg', 'jpg'],
	['image/webp', 'webp'],
])
const absolutePath = z.string().refine(isAbsolute)
const argumentsSchema = z.union([
	z.tuple([z.literal('migrate')]),
	z.tuple([z.literal('ocr'), z.string().uuid()]),
	z.tuple([z.literal('import'), absolutePath]),
	z.tuple([z.literal('restore'), z.string().uuid(), absolutePath]),
])

async function run(): Promise<void> {
	const args = argumentsSchema.safeParse(process.argv.slice(2))
	if (!args.success)
		throw new UsageError(
			'Usage: catalog migrate | import /bundle | restore <snapshotId> /new-directory | ocr <snapshotId>',
		)
	const [command, arg, out] = args.data
	const pool = new Pool({ connectionString: required('DATABASE_URL') })
	try {
		const db = drizzle(pool, { schema })
		if (command === 'migrate') {
			await migrate(db, {
				migrationsFolder: fileURLToPath(new URL('../migrations/', import.meta.url)),
			})
			return
		}
		const repo = new DrizzleCatalogRepository(db)
		const store = assetStore()
		let result: { status: string }
		switch (command) {
			case 'import':
				result = await importBundle(arg, repo, store)
				break
			case 'restore':
				result = await exportBundle(arg, out, repo, store)
				break
			case 'ocr':
				result = await extractDetails(arg, repo, store)
				break
		}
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
			if (!extension) throw new UsageError('Unknown stored format')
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
	// Driver and parser errors can contain full SQL parameters or seller text.
	if (error instanceof UsageError) console.error(error.message)
	else if (error instanceof z.ZodError || error instanceof SyntaxError)
		console.error('Invalid manifest.json')
	else console.error('Operation failed. Check the database, local paths and OCR installation.')
	process.exitCode = 1
})
