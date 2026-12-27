import { mkdir, mkdtemp, readdir, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalAssetStore, bundleReader } from './files.js'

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
		await Promise.all([store.put(key, bytes), store.put(key, bytes)])
		await expect(store.put(key, Buffer.from('other'))).rejects.toThrow()
		expect(await store.read(key)).toEqual(bytes)
		expect((await stat(join(root, key))).mode & 0o077).toBe(0)
		expect(await readdir(join(root, 'catalog'))).toEqual([key.slice(8)])
		await expect(store.read('catalog/../other')).rejects.toThrow()
		await expect(store.put('../invalid', bytes)).rejects.toThrow()
	})

	it('does not write through a redirected catalog directory', async () => {
		await mkdir(join(root, 'other'))
		await symlink(join(root, 'other'), join(root, 'catalog'))
		await expect(new LocalAssetStore(root).put(key, bytes)).rejects.toThrow()
		expect(await readdir(join(root, 'other'))).toEqual([])
	})
})
