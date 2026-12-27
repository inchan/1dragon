import { mkdir, mkdtemp, readdir, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { S3Client, S3ServiceException } from '@aws-sdk/client-s3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalAssetStore, bundleReader } from './files.js'
import { S3AssetStore } from './s3.js'

const key = `catalog/${'a'.repeat(64)}`
const bytes = Buffer.from([0, 255, 42, 1])

describe('seller bundles and private asset storage', () => {
	let root: string

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'catalog-'))
	})
	afterEach(async () => {
		await rm(root, { recursive: true, force: true })
	})

	it('reads exact bytes from relative regular files only', async () => {
		const read = bundleReader(root)
		await mkdir(join(root, 'detail'))
		const source = join(root, 'detail', '상품.png')
		await writeFile(source, bytes)
		await symlink(source, join(root, 'alias'))
		await symlink(join(root, 'detail'), join(root, 'nested'))
		expect(await read('detail/상품.png')).toEqual(bytes)
		for (const invalid of [
			source,
			'detail/../detail/상품.png',
			'alias',
			'nested/상품.png',
			'detail',
			'https://example.org/a',
		]) {
			await expect(read(invalid)).rejects.toThrow()
		}
		await truncate(source, 32 * 1024 * 1024 + 1)
		await expect(read('detail/상품.png')).rejects.toThrow(/32 MiB/)
	})

	it('publishes one private object on concurrent writes and never overwrites a collision', async () => {
		const store = new LocalAssetStore(root)
		await Promise.all([store.put(key, bytes, 'image/png'), store.put(key, bytes, 'image/png')])
		await expect(store.put(key, Buffer.from('other'), 'image/png')).rejects.toThrow()
		expect(await store.read(key)).toEqual(bytes)
		expect((await stat(join(root, key))).mode & 0o077).toBe(0)
		expect(await readdir(join(root, 'catalog'))).toEqual([key.slice(8)])
		await expect(store.read('catalog/../other')).rejects.toThrow()
		await expect(store.put('../invalid', bytes, 'image/png')).rejects.toThrow()
	})

	it('does not write through a redirected catalog directory', async () => {
		await mkdir(join(root, 'other'))
		await symlink(join(root, 'other'), join(root, 'catalog'))
		await expect(new LocalAssetStore(root).put(key, bytes, 'image/png')).rejects.toThrow()
		expect(await readdir(join(root, 'other'))).toEqual([])
	})
})

it('S3 uses conditional writes, checks existing content and surfaces other failures', async () => {
	const client = new S3Client({ region: 'us-east-1' })
	const send = vi.spyOn(client, 'send')
	const store = new S3AssetStore(client, 'private')
	const existing = new S3ServiceException({
		name: 'PreconditionFailed',
		$fault: 'client',
		$metadata: { httpStatusCode: 412 },
	})
	send
		.mockRejectedValueOnce(existing)
		.mockImplementationOnce(async () => ({ Body: Readable.from([bytes]) }))
	await store.put(key, bytes, 'image/png')
	expect(send.mock.calls[0]?.[0].input).toEqual({
		Bucket: 'private',
		Key: key,
		Body: bytes,
		ContentType: 'image/png',
		IfNoneMatch: '*',
	})
	send
		.mockRejectedValueOnce(existing)
		.mockImplementationOnce(async () => ({ Body: Readable.from(['wrong']) }))
	await expect(store.put(key, bytes, 'image/png')).rejects.toThrow()
	send.mockRejectedValueOnce(new Error('denied'))
	await expect(store.put(key, bytes, 'image/png')).rejects.toThrow('denied')
	await expect(store.read('../escape')).rejects.toThrow()
	expect(send).toHaveBeenCalledTimes(5)
	client.destroy()
})

it('bounds streamed S3 reads even when content length is absent', async () => {
	const client = new S3Client({ region: 'us-east-1' })
	const store = new S3AssetStore(client, 'private')
	const body = Readable.from(Array(33).fill(Buffer.alloc(1024 * 1024)))
	vi.spyOn(client, 'send').mockImplementationOnce(async () => ({ Body: body }))
	await expect(store.read(key)).rejects.toThrow(/32 MiB/)
	expect(body.destroyed).toBe(true)
	client.destroy()
})
