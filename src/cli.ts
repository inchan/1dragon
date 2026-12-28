import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Client } from 'pg'
import { z } from 'zod'
import { ingest, restore } from './catalog.ts'
import { extractDetails } from './ocr.ts'

const path = z.string().refine(isAbsolute)
const id = z.string().uuid()
const args = z.union([
	z.tuple([z.literal('migrate')]),
	z.tuple([z.literal('import'), path]),
	z.tuple([z.literal('restore'), id, path]),
	z.tuple([z.literal('ocr'), id]),
]).safeParse(process.argv.slice(2))

async function run() {
	if (!args.success) {
		console.error('pnpm catalog migrate | import /bundle | restore <snapshotId> /new-directory | ocr <snapshotId>')
		process.exitCode = 1
		return
	}
	const [command, arg, out] = args.data
	const { DATABASE_URL, CATALOG_STORAGE: root = '' } = process.env
	if (!DATABASE_URL || (command !== 'migrate' && !isAbsolute(root))) {
		console.error('Set DATABASE_URL and use an absolute private directory for CATALOG_STORAGE.')
		process.exitCode = 1
		return
	}
	const db = new Client({ connectionString: DATABASE_URL })
	try {
		await db.connect()
		if (command === 'migrate') {
			await db.query(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'))
			return
		}
		let result
		switch (command) {
			case 'import': result = await ingest(db, root, arg); break
			case 'restore': result = await restore(db, root, arg, out); break
			case 'ocr': result = await extractDetails(db, root, arg); break
		}
		console.log(JSON.stringify(result))
		if (result.status === 'PARTIAL') process.exitCode = 2
	} finally {
		await db.end()
	}
}

run().catch((error: unknown) => {
	// Driver and parser errors can include credentials or seller data.
	if (error instanceof z.ZodError || error instanceof SyntaxError) console.error('Invalid manifest.json')
	else console.error('Operation failed. Check the database, local paths and OCR installation.')
	process.exitCode = 1
})
