import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { ingest, restore } from './ingest.js'
import { extractDetails } from './ocr/details.js'
import type { OcrResult } from './ocr/tesseract.js'
import type { CatalogRecord } from './ports.js'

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
		const exported = {
			...sample,
			images: sample.images.map((entry, i) => (i === 2 ? { ...entry, file: 'missing-2' } : entry)),
		}
		const retry = await ingest(
			exported,
			(name) => (name === 'missing-2' ? Promise.reject(new Error('missing')) : read(name)),
			store,
			repo,
		)
		expect(retry.snapshotId).toBe(partial.snapshotId)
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

describe('detail image OCR', () => {
	const reader = {
		engineId: async () => 'test:1',
		recognize: vi.fn(async (_bytes: Buffer) => ({ text: '100매', words: [] })),
	}
	function setup() {
		const { repo, store, read, files } = fixture()
		const cache = new Map<string, OcrResult>()
		return {
			store,
			read,
			files,
			repo: {
				...repo,
				async findText(hash: string, engine: string) {
					return cache.get(hash + engine)
				},
				async saveText(hash: string, engine: string, result: OcrResult) {
					cache.set(hash + engine, result)
					return result
				},
			},
		}
	}
	it('uses details only, preserves repeated positions and invalidates by engine revision', async () => {
		const { repo, store, read } = setup()
		const input = {
			...sample,
			images: [...sample.images.slice(0, 3), { role: 'detail', file: 'long.png' }],
		}
		const { snapshotId } = await ingest(input, read, store, repo)
		const report = await extractDetails(snapshotId, repo, store, reader)
		expect(report.status).toBe('COMPLETE')
		expect(report.details.map((d) => d.position)).toEqual([2, 3])
		expect(report.details.map((d) => d.text)).toEqual(['100매', '100매'])
		expect(reader.recognize).toHaveBeenCalledTimes(1)
		const other = await ingest({ ...input, salePrice: 4901 }, read, store, repo)
		await extractDetails(other.snapshotId, repo, store, reader)
		expect(reader.recognize).toHaveBeenCalledTimes(1)
		await extractDetails(snapshotId, repo, store, { ...reader, engineId: async () => 'test:2' })
		expect(reader.recognize).toHaveBeenCalledTimes(2)
	})
	it('reports missing, damaged and failed inputs without caching failures', async () => {
		const { repo, store, read, files } = setup()
		const { snapshotId } = await ingest(
			sample,
			(name) => (name === 'long.png' ? Promise.reject(new Error()) : read(name)),
			store,
			repo,
		)
		const ocr = {
			...reader,
			recognize: vi.fn(reader.recognize).mockRejectedValueOnce(new Error('private')),
		}
		const partial = await extractDetails(snapshotId, repo, store, ocr)
		expect(partial.status).toBe('PARTIAL')
		expect(partial.details.map((d) => d.error)).toEqual(['READ_FAILED', 'OCR_FAILED'])
		const retry = await extractDetails(snapshotId, repo, store, ocr)
		expect(retry.details[1]?.text).toBe('100매')
		files.clear()
		const damaged = await extractDetails(snapshotId, repo, store, ocr)
		expect(damaged.details[1]?.error).toBe('INVALID_ASSET')
	})
	it('skips the engine for a text-only description', async () => {
		const { repo, store, read } = setup()
		const { snapshotId } = await ingest(
			{ ...sample, detailText: '100매', detailImageCount: 0, images: sample.images.slice(0, 2) },
			read,
			store,
			repo,
		)
		const engineId = vi.fn(reader.engineId)
		expect(await extractDetails(snapshotId, repo, store, { ...reader, engineId })).toMatchObject({
			status: 'COMPLETE',
			details: [],
			detailText: '100매',
		})
		expect(engineId).not.toHaveBeenCalled()
	})
})
