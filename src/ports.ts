import type { CatalogManifest } from './manifest.js'
import type { OcrResult } from './ocr/tesseract.js'

export interface CatalogAsset {
	sha256: string
	key: string
	mime: string
	width: number
	height: number
	bytes: number
}

export interface CatalogPlacement {
	/** Zero-based index in the immutable manifest, including failed reads. */
	position: number
	asset: CatalogAsset | null
	error: string | null
}

export interface CatalogRecord {
	manifest: CatalogManifest
	placements: CatalogPlacement[]
	status: 'COMPLETE' | 'PARTIAL'
	digest: string
}

export interface CatalogRepository {
	save(record: CatalogRecord): Promise<string>
	get(snapshotId: string): Promise<CatalogRecord | null>
}

export interface AssetStore {
	put(key: string, data: Buffer): Promise<void>
	read(key: string): Promise<Buffer>
}

export interface OcrCache {
	findText(sha256: string, engine: string): Promise<OcrResult | undefined>
	saveText(sha256: string, engine: string, result: OcrResult): Promise<OcrResult>
}
