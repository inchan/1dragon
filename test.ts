import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Pool } from 'pg'
import sharp from 'sharp'
import { recognize } from './src/ocr.ts'

function labels(width: number, height: number, font: string, lines: [number, string][]) {
	const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
		<rect width="100%" height="100%" fill="white"/>
		<g font-family="${font}" font-size="64">
			${lines.map(([y, label]) => `<text x="30" y="${y}">${label}</text>`).join('')}
		</g></svg>`
	return sharp(Buffer.from(svg)).png().toBuffer()
}

test('긴 이미지의 경계 문구는 한 번만 읽고 반복 문구와 원본 좌표는 보존한다', async t => {
	const language = process.env.OCR_LANG
	t.after(() => {
		if (language === undefined) delete process.env.OCR_LANG
		else process.env.OCR_LANG = language
	})
	process.env.OCR_LANG = 'eng'
	const lines: [number, string][] = [
		[120, 'PRODUCT 200'],
		[8212, 'PRODUCT 300'],
		[16500, 'PRODUCT 200'],
	]
	const result = await recognize(await labels(640, 16600, 'DejaVu Sans', lines))
	assert.equal(result.text, lines.map(([, label]) => label).join('\n'))
	assert.equal(result.words.length, 6)
	for (const [index, word] of result.words.entries()) {
		const baseline = lines[Math.floor(index / 2)]?.[0]
		assert.ok(baseline)
		assert.ok(word.top > baseline - 65 && word.top < baseline - 30)
		assert.ok(word.top + word.height <= baseline + 5)
		assert.ok(word.left >= 30 && word.left + word.width <= 640)
		assert.ok(word.confidence >= 0 && word.confidence <= 100)
	}
})

const connectionString = process.env.CATALOG_TEST_DATABASE_URL?.trim()
test('상품 수집 재시도, 버전 구분, 상세 OCR 및 원본 복원', { skip: !connectionString }, async t => {
	const root = await mkdtemp(join(tmpdir(), 'catalog-'))
	const pool = new Pool({ connectionString })
	t.after(() => pool.end())
	t.after(() => rm(root, { recursive: true, force: true }))
	const env = {
		...process.env,
		DATABASE_URL: connectionString,
		CATALOG_STORAGE: join(root, 'storage'),
		OCR_LANG: 'kor+eng',
		OCR_REVISION: randomUUID(),
	}
	function cli(code: number, ...args: string[]) {
		const result = spawnSync(process.execPath, ['src/cli.ts', ...args], {
			env, encoding: 'utf8', timeout: 30000,
		})
		assert.ifError(result.error)
		assert.equal(result.status, code, result.stderr)
		return code === 1 ? result.stderr : JSON.parse(result.stdout)
	}

	const manifest = {
		source: 'naver',
		storeId: randomUUID(),
		productId: '101',
		url: 'https://example.org/products/101',
		name: '테스트 물병',
		salePrice: 12900,
		detailImageCount: 2,
		images: [
			{ role: 'thumbnail', file: 'cover.png' },
			{ role: 'representative', file: 'cover.png' },
			{ role: 'detail', file: 'detail.png' },
			{ role: 'detail', file: 'detail.png' },
		],
	}
	const png = await labels(1100, 490, 'Noto Sans CJK KR', [
		[125, '제품 용량 750 ml'],
		[250, '판매 가격 12,900원'],
		[375, 'SPORTS BOTTLE'],
	])
	const input = join(root, 'manifest.json')
	const cover = join(root, 'cover.png')
	const detail = join(root, 'detail.png')
	await writeFile(input, JSON.stringify(manifest))
	await sharp(png).resize(120).png().toFile(cover)
	await symlink(cover, detail)
	const partial = cli(2, 'import', root)
	assert.equal(partial.status, 'PARTIAL')
	assert.deepEqual(partial.failures, [
		{ position: 2, error: 'READ_FAILED' },
		{ position: 3, error: 'READ_FAILED' },
	])
	await rm(detail)
	await writeFile(detail, png)
	const { snapshotId, status } = cli(0, 'import', root)
	assert.equal(status, 'COMPLETE')
	assert.notEqual(snapshotId, partial.snapshotId)
	assert.equal(cli(0, 'import', root).snapshotId, snapshotId)
	await writeFile(input, JSON.stringify({ ...manifest, salePrice: 13500 }))
	assert.notEqual(cli(0, 'import', root).snapshotId, snapshotId)
	// PostgreSQL rejects null bytes in JSONB. Its error must not echo seller text.
	await writeFile(input, JSON.stringify({ ...manifest, detailText: 'PRIVATE_MARKER\u0000' }))
	assert.doesNotMatch(cli(1, 'import', root), /PRIVATE_MARKER/)
	await rm(detail)
	await rm(cover)

	const first = cli(0, 'ocr', snapshotId)
	assert.equal(first.status, 'COMPLETE')
	assert.equal(first.details.length, 2)
	const [a, b] = first.details
	assert.deepEqual([a.position, b.position], [2, 3])
	assert.match(a.text, /용량\s*750/)
	assert.match(a.text, /12,900/)
	assert.equal(a.text, b.text)
	assert.deepEqual(cli(0, 'ocr', snapshotId), first)
	const { rows } = await pool.query(
		'SELECT sha256, text, words FROM catalog_ocr WHERE engine=$1', [first.engine])
	assert.equal(rows.length, 1)
	assert.equal(rows[0].sha256, a.sha256)
	assert.equal(rows[0].text, a.text)
	assert.ok(rows[0].words.some((word: { text: string }) => word.text === '750'))

	const out = join(root, 'restore')
	cli(0, 'restore', snapshotId, out)
	assert.ok((await readFile(join(out, '0002.png'))).equals(png))
	assert.equal(cli(0, 'import', out).snapshotId, snapshotId)

	await writeFile(join(env.CATALOG_STORAGE, 'catalog', a.sha256), 'corrupt')
	assert.equal(cli(2, 'ocr', snapshotId).details[0].error, 'INVALID_ASSET')
	const broken = join(root, 'broken')
	cli(1, 'restore', snapshotId, broken)
	await assert.rejects(readFile(join(broken, 'manifest.json')), { code: 'ENOENT' })
})
