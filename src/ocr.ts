import { execFile } from 'node:child_process'
import sharp from 'sharp'
import type { Client } from 'pg'
import { load } from './db.ts'
import { verified, type Asset } from './files.ts'

type OcrResult = {
	text: string
	words: {
		text: string
		left: number
		top: number
		width: number
		height: number
		confidence: number
	}[]
}

const stripHeight = 8192
const context = 256
const pageModes = ['3', '11']

function language(): string {
	const lang = process.env.OCR_LANG ?? 'kor+eng'
	if (!/^[a-z]{3}(\+[a-z]{3})*$/.test(lang)) throw new Error('Invalid OCR_LANG')
	return lang
}

function tesseract(
	args: string[],
	input?: Buffer,
	signal = AbortSignal.timeout(10_000),
): Promise<string> {
	return new Promise((resolve, reject) => {
		const fail = () => reject(new Error('Tesseract failed'))
		const child = execFile(
			'tesseract',
			args,
			{ signal, maxBuffer: 8 * 1024 * 1024 },
			(error, stdout, stderr) => {
				// Tesseract may exit successfully with only a subset of the requested languages.
				if (error || stderr.includes('Failed loading language')) fail()
				else resolve(stdout)
			},
		)
		child.stdin?.on('error', fail).end(input)
	})
}

async function engineId(): Promise<string> {
	const lang = language()
	const installed = (await tesseract(['--list-langs'])).split(/\r?\n/)
	if (!lang.split('+').every((code) => installed.includes(code))) {
		throw new Error('Missing Tesseract language data')
	}
	const version = (await tesseract(['--version'])).match(/^tesseract (\S+)/)?.[1]
	const revision = process.env.OCR_REVISION ?? '1'
	if (!version || !/^[\w.-]{1,64}$/.test(revision)) throw new Error('Invalid OCR version')
	return `tesseract:${version}:${lang}:psm${pageModes.join('+')}:r${revision}`
}

export async function recognize(bytes: Buffer): Promise<OcrResult> {
	const lang = language()
	const image = sharp(bytes, { limitInputPixels: 80_000_000, failOn: 'warning' })
	const { width, height } = await image.metadata()
	if (!width || width > 32767 || !height) throw new Error('Invalid OCR dimensions')
	const signal = AbortSignal.timeout(120_000)
	const strips: OcrResult[] = []

	for (let start = 0; start < height; start += stripHeight) {
		const end = Math.min(height, start + stripHeight)
		const offset = Math.max(0, start - context)
		const png = await image
			.clone()
			.extract({ left: 0, top: offset, width, height: Math.min(height, end + context) - offset })
			.flatten({ background: 'white' })
			.greyscale()
			.png()
			.toBuffer()
		// Sparse labels can be classified as an empty page by automatic layout.
		for (const psm of pageModes) {
			const tsv = await tesseract(
				['stdin', 'stdout', '-l', lang, '--psm', psm, '-c', 'tessedit_create_tsv=1'],
				png,
				signal,
			)
			const strip = parseStrip(tsv, offset, start, end)
			if (strip.words.length) {
				strips.push(strip)
				break
			}
		}
	}
	return {
		text: strips.map(strip => strip.text).join('\n'),
		words: strips.flatMap(strip => strip.words),
	}
}

function parseStrip(tsv: string, offset: number, start: number, end: number): OcrResult {
	const words: OcrResult['words'] = []
	const lines: string[][] = []
	if (!tsv.startsWith('level\tpage_num\t')) throw new Error('Invalid Tesseract output')

	let line: string[] | undefined
	for (const row of tsv.split(/\r?\n/)) {
		const [level, , , , , , x, y, w, h, score, text] = row.split('\t')
		const top = offset + Number(y)
		if (level === '4') {
			// Overlap gives the engine context. Only the strip containing the line center owns it.
			const center = top + Number(h) / 2
			line = center >= start && center < end ? [] : undefined
			if (line) lines.push(line)
		} else if (level === '5' && line && text?.trim()) {
			words.push({
				text,
				left: Number(x),
				top,
				width: Number(w),
				height: Number(h),
				confidence: Number(score),
			})
			line.push(text)
		}
	}
	return {
		text: lines.filter(line => line.length).map(line => line.join(' ')).join('\n'),
		words,
	}
}

async function extractOne(db: Client, root: string, asset: Asset, engine: string) {
	const { sha256 } = asset
	const bytes = await verified(root, asset).catch(() => null)
	if (!bytes) return { sha256, text: null, error: 'INVALID_ASSET' }

	const key = [sha256, engine]
	const readText = async () => (await db.query<{ text: string }>(
		'SELECT text FROM catalog_ocr WHERE sha256=$1 AND engine=$2', key)).rows[0]?.text
	const detail = (text: string) => ({ sha256, text, error: text.trim() ? null : 'NO_TEXT' })
	const cached = await readText()
	if (cached !== undefined) return detail(cached)

	// Only one CLI process should recognize a new image for this engine.
	const lock = [sha256 + engine]
	await db.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', lock)
	try {
		const existing = await readText()
		if (existing !== undefined) return detail(existing)
		const result = await recognize(bytes).catch(() => null)
		if (!result) return { sha256, text: null, error: 'OCR_FAILED' }
		await db.query(`INSERT INTO catalog_ocr(sha256, engine, text, words)
			VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
			[...key, result.text, JSON.stringify(result.words)])
		return detail(result.text)
	} finally {
		await db.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', lock)
	}
}

export async function extractDetails(db: Client, root: string, snapshotId: string) {
	const { placements, manifest, status } = await load(db, snapshotId)
	const details = []
	const seen = new Map<string, Awaited<ReturnType<typeof extractOne>>>()
	let engine: string | null = null
	for (const { position, asset, error } of placements) {
		if (manifest.images[position]?.role !== 'detail') continue
		if (!asset) {
			details.push({ position, sha256: null, text: null, error })
			continue
		}
		engine ??= await engineId()
		const result = seen.get(asset.sha256) ?? await extractOne(db, root, asset, engine)
		seen.set(asset.sha256, result)
		details.push({ position, ...result })
	}
	return {
		snapshotId, engine, details,
		status: details.some(d => d.error) ? 'PARTIAL' : status,
		detailText: manifest.detailText ?? null,
	}
}
