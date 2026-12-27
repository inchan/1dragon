import { loadSnapshot, readVerified } from '../ingest.js'
import type { AssetStore, CatalogAsset, CatalogRepository, OcrCache } from '../ports.js'
import * as tesseract from './tesseract.js'

type Detail = { position: number; sha256: string | null; text: string | null; error: string | null }

async function extractOne(
	asset: CatalogAsset,
	position: number,
	store: AssetStore,
	cache: OcrCache,
	engine: string,
	recognize: typeof tesseract.recognize,
): Promise<Omit<Detail, 'position'>> {
	const { sha256 } = asset
	// Validate even on cache hits. A missing original must be visible to the operator.
	const bytes = await readVerified(store, asset, position).catch(() => null)
	if (!bytes) return { sha256, text: null, error: 'INVALID_ASSET' }
	let result = await cache.findText(sha256, engine)
	if (!result) {
		const recognized = await recognize(bytes).catch(() => null)
		if (!recognized) return { sha256, text: null, error: 'OCR_FAILED' }
		result = await cache.saveText(sha256, engine, recognized)
	}
	return { sha256, text: result.text, error: result.text.trim() ? null : 'NO_TEXT' }
}

export async function extractDetails(
	snapshotId: string,
	repo: CatalogRepository & OcrCache,
	store: AssetStore,
	ocr = tesseract,
) {
	const { placements, manifest, status } = await loadSnapshot(snapshotId, repo)
	const details: Detail[] = []
	const seen = new Map<string, Omit<Detail, 'position'>>()
	let engine: string | null = null
	for (const { position, asset, error } of placements) {
		if (manifest.images[position]?.role !== 'detail') continue
		if (!asset) {
			details.push({ position, sha256: null, text: null, error })
			continue
		}
		engine ??= await ocr.engineId()
		const result =
			seen.get(asset.sha256) ??
			(await extractOne(asset, position, store, repo, engine, ocr.recognize))
		seen.set(asset.sha256, result)
		details.push({ position, ...result })
	}
	return {
		snapshotId,
		engine,
		status: details.some((d) => d.error) ? 'PARTIAL' : status,
		detailText: manifest.detailText ?? null,
		details,
	}
}
