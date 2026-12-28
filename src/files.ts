import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'

const maxBytes = 32 * 1024 * 1024
export const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

async function checkDir(path: string) {
	if (!(await lstat(path)).isDirectory()) throw new Error('Invalid directory')
}

// The selected root is trusted. Seller paths may not escape it or follow symlinks.
export async function read(root: string, file: string) {
	const parts = file.split('/')
	if (/[\\:]/.test(file) || parts.some(p => !p || p === '.' || p === '..')) {
		throw new Error('Invalid relative path')
	}
	let dir = root
	for (const part of parts.slice(0, -1)) {
		dir = join(dir, part)
		await checkDir(dir)
	}
	const handle = await open(join(root, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
	try {
		const info = await handle.stat()
		if (!info.isFile() || info.size > maxBytes) throw new Error('Invalid file')
		const data = Buffer.alloc(info.size)
		let offset = 0
		while (offset < data.length) {
			const { bytesRead } = await handle.read(data, offset, data.length - offset)
			if (!bytesRead) throw new Error('Unexpected end of file')
			offset += bytesRead
		}
		if ((await handle.stat()).size !== info.size) throw new Error('File changed')
		return data
	} finally {
		await handle.close()
	}
}

export async function inspect(data: Buffer, sha256: string) {
	const image = sharp(data, { limitInputPixels: 80_000_000, failOn: 'warning' })
	const { width, height, format, pages } = await image.metadata()
	if (!width || !height || !['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) !== 1) {
		throw new Error('Unsupported image')
	}
	await image.resize(1, 1).raw().toBuffer()
	return { sha256, key: `catalog/${sha256}`, mime: `image/${format}`, width, height, bytes: data.length }
}

export type Asset = Awaited<ReturnType<typeof inspect>>

export async function verified(root: string, asset: Asset) {
	if (asset.key !== `catalog/${asset.sha256}` || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
		throw new Error('Invalid asset')
	}
	const data = await read(root, asset.key)
	if (data.length !== asset.bytes || digest(data) !== asset.sha256) throw new Error('Asset mismatch')
	return data
}

export async function publish(root: string, asset: Asset, data: Buffer) {
	const dir = join(root, 'catalog')
	await mkdir(dir, { recursive: true, mode: 0o700 })
	await checkDir(dir)
	const temp = join(dir, randomUUID())
	const handle = await open(temp, 'wx', 0o600)
	try {
		await handle.writeFile(data).finally(() => handle.close())
		// Linking a complete file never overwrites a concurrent writer.
		await link(temp, join(root, asset.key)).catch(async (e: NodeJS.ErrnoException) => {
			if (e.code !== 'EEXIST') throw e
			await verified(root, asset)
		})
	} finally {
		await unlink(temp)
	}
}
