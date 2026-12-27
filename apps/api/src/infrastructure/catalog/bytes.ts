import type { Readable } from 'node:stream'

const maxAssetBytes = 32 * 1024 * 1024

export function checkKey(key: string): void {
	if (!/^catalog\/[0-9a-f]{64}$/.test(key)) throw new Error('Invalid catalog asset key')
}

export function checkSize(bytes: number): void {
	if (bytes > maxAssetBytes) throw new Error('Catalog file exceeds 32 MiB')
}

// Enforce the limit while streaming too, even if the file grows or content-length is absent.
export async function readBounded(stream: Readable): Promise<Buffer> {
	const chunks: Buffer[] = []
	let size = 0
	for await (const chunk of stream) {
		const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
		size += bytes.length
		checkSize(size)
		chunks.push(bytes)
	}
	return Buffer.concat(chunks, size)
}
