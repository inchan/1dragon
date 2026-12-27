import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AssetStore } from '../../domain/catalog/ports.js'
import { checkKey, checkSize, readBounded } from './bytes.js'

async function checkDirectory(path: string): Promise<void> {
	if (!(await lstat(path)).isDirectory()) throw new Error('Expected a directory without symlinks')
}

// The operator selects a trusted root. Every path in the bundle is untrusted.
export function bundleReader(directory: string): (file: string) => Promise<Buffer> {
	const root = resolve(directory)
	return async (file) => {
		const parts = file.split('/')
		if (/[\\:]/.test(file) || parts.some((part) => !part || part === '.' || part === '..')) {
			throw new Error('Expected a relative path within the bundle')
		}
		let parent = root
		for (const part of parts.slice(0, -1)) {
			parent = join(parent, part)
			await checkDirectory(parent)
		}
		const handle = await open(
			join(root, file),
			constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
		)
		try {
			const info = await handle.stat()
			if (!info.isFile()) throw new Error('Expected a regular file')
			checkSize(info.size)
			return await readBounded(handle.createReadStream())
		} finally {
			await handle.close()
		}
	}
}

export class LocalAssetStore implements AssetStore {
	constructor(private readonly directory: string) {}

	async put(key: string, data: Buffer, _mime: string): Promise<void> {
		checkKey(key)
		checkSize(data.length)
		const dir = join(this.directory, 'catalog')
		await mkdir(dir, { recursive: true, mode: 0o700 })
		await checkDirectory(dir)
		const temp = join(dir, `.${randomUUID()}.tmp`)
		const file = await open(temp, 'wx', 0o600)
		try {
			await file.writeFile(data).finally(() => file.close())
			// Publishing via link is atomic and never replaces a concurrent writer.
			try {
				await link(temp, join(this.directory, key))
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
				if (!(await this.read(key)).equals(data)) throw new Error('Catalog asset mismatch')
			}
		} finally {
			await unlink(temp)
		}
	}

	async read(key: string): Promise<Buffer> {
		checkKey(key)
		return bundleReader(this.directory)(key)
	}
}
