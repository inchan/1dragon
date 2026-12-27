import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { CatalogRecord } from '../../domain/catalog/ports.js'
import { ingest, restore } from './ingest.js'

const sample = {
	source: 'naver',
	storeId: 'fixture',
	productId: '101',
	url: 'https://smartstore.naver.com/fixture/products/101',
	name: '장갑 100매',
	salePrice: 4900,
	detailImageCount: 2,
	images: [
		{ role: 'thumbnail', file: 'cover.png' },
		{ role: 'representative', file: 'cover.png' },
		{ role: 'detail', file: 'long.png' },
		{ role: 'detail', file: 'cover.png' },
	],
}

function fixture() {
	const db = new Map<string, CatalogRecord>()
	const files = new Map<string, Buffer>()
	const repo = {
		async save(record: CatalogRecord) {
			db.set(record.digest, record)
			return record.digest
		},
		async get(id: string) {
			return db.get(id) ?? null
		},
	}
	const store = {
		async put(key: string, data: Buffer) {
			files.set(key, data)
		},
		async read(key: string) {
			return files.get(key) ?? Buffer.alloc(0)
		},
	}
	const read = (name: string) =>
		sharp({
			create: {
				width: 10,
				height: name === 'long.png' ? 5000 : 10,
				channels: 3,
				background: 'blue',
			},
		})
			.png()
			.toBuffer()
	return { db, files, repo, store, read }
}

describe('seller catalog import', () => {
	it('retains bytes, order and repeated placements across replay and price changes', async () => {
		const { db, files, repo, store, read } = fixture()
		const first = await ingest(sample, read, store, repo)
		expect(first.status).toBe('COMPLETE')
		const renamed = {
			...sample,
			images: sample.images.map((i) => ({ ...i, file: `folder/${i.file}` })),
		}
		expect((await ingest(renamed, (file) => read(file.slice(7)), store, repo)).snapshotId).toBe(
			first.snapshotId,
		)
		expect((await ingest(sample, read, store, repo)).snapshotId).toBe(first.snapshotId)
		await ingest({ ...sample, salePrice: 4901 }, read, store, repo)
		expect(db.size).toBe(2)
		expect(files.size).toBe(2)
		const output: Buffer[] = []
		const original = await restore(first.snapshotId, repo, store, async (_, bytes) => {
			output.push(bytes)
		})
		expect(original.manifest.salePrice).toBe(4900)
		expect(output).toEqual(await Promise.all(sample.images.map((i) => read(i.file))))
	})
	it('reads each file once per import and reuses identical content across filenames', async () => {
		const { repo, store, read } = fixture()
		const reader = vi.fn(read)
		const put = vi.spyOn(store, 'put')
		const input = {
			...sample,
			images: [...sample.images, { role: 'additional', file: 'alias.png' }],
		}
		const result = await ingest(input, reader, store, repo)
		expect(reader.mock.calls.flat()).toEqual(['cover.png', 'long.png', 'alias.png'])
		expect(put).toHaveBeenCalledTimes(2)
		const record = await repo.get(result.snapshotId)
		expect(record?.placements.map((p) => p.position)).toEqual([0, 1, 2, 3, 4])
		expect(record?.placements[4]?.asset).toBe(record?.placements[0]?.asset)
		await ingest(input, reader, store, repo)
		expect(reader).toHaveBeenCalledTimes(6)
	})
	it('keeps failed positions, retries with a new version and rejects corrupted stored bytes', async () => {
		const { files, repo, store, read } = fixture()
		const partial = await ingest(
			sample,
			(name) => (name === 'long.png' ? Promise.reject(new Error('missing')) : read(name)),
			store,
			repo,
		)
		expect(partial.status).toBe('PARTIAL')
		expect(partial.failures).toEqual([{ position: 2, error: 'READ_FAILED' }])
		const complete = await ingest(sample, read, store, repo)
		expect(complete.status).toBe('COMPLETE')
		expect(complete.snapshotId).not.toBe(partial.snapshotId)
		for (const key of files.keys()) files.set(key, Buffer.from('corrupt'))
		await expect(restore(complete.snapshotId, repo, store, vi.fn())).rejects.toThrow(/checksum/)
	})
	it('distinguishes a confirmed text-only description from missing details or just a thumbnail', async () => {
		const { repo, store, read } = fixture()
		const text = {
			...sample,
			images: sample.images.slice(0, 2),
			detailImageCount: 0,
			detailText: '면 100%',
		}
		expect((await ingest(text, read, store, repo)).status).toBe('COMPLETE')
		for (const input of [
			{ ...text, detailImageCount: null },
			{ ...text, detailImageCount: 1 },
			{ ...text, images: text.images.slice(0, 1) },
		]) {
			expect((await ingest(input, read, store, repo)).status).toBe('PARTIAL')
		}
	})
	it('records unreadable and invalid assets without treating metadata as a full image', async () => {
		const { repo, store, read } = fixture()
		const damaged = (await read('long.png')).subarray(0, 50)
		const partial = await ingest(sample, async () => damaged, store, repo)
		expect(partial.status).toBe('PARTIAL')
		expect(partial.failures).toEqual(
			sample.images.map((_, position) => ({ position, error: 'INVALID_IMAGE' })),
		)
		const offline = await ingest(
			sample,
			read,
			{
				...store,
				put: async () => {
					throw new Error('offline')
				},
			},
			repo,
		)
		expect(offline.failures[0]?.error).toBe('WRITE_FAILED')
	})
	it('rejects invalid metadata, URLs and missing option or license references before writing', async () => {
		const { read, repo, store } = fixture()
		const put = vi.spyOn(store, 'put')
		for (const wrong of [
			{ token: 'not metadata' },
			{ images: [{ role: 'option', file: 'a', optionId: 'unknown' }] },
			{ salePrice: -1 },
			{ url: 'invalid' },
			{ url: 'file:///example' },
			{ url: 'https://user:password@example.com' },
			{ images: [{ role: 'thumbnail', file: 'cover.png', rights: 'licensed' }] },
		]) {
			await expect(ingest({ ...sample, ...wrong }, read, store, repo)).rejects.toThrow()
		}
		expect(put).not.toHaveBeenCalled()
	})
})
