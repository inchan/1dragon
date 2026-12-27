import { Readable } from 'node:stream'
import {
	GetObjectCommand,
	PutObjectCommand,
	type S3Client,
	S3ServiceException,
} from '@aws-sdk/client-s3'
import type { AssetStore } from '../../domain/catalog/ports.js'
import { checkKey, checkSize, readBounded } from './bytes.js'

export class S3AssetStore implements AssetStore {
	constructor(
		private readonly client: S3Client,
		private readonly bucket: string,
	) {}

	async put(key: string, data: Buffer, mime: string): Promise<void> {
		checkKey(key)
		checkSize(data.length)
		try {
			await this.client.send(
				new PutObjectCommand({
					Bucket: this.bucket,
					Key: key,
					Body: data,
					ContentType: mime,
					IfNoneMatch: '*',
				}),
			)
		} catch (error) {
			if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412)
				throw error
			if (!(await this.read(key)).equals(data)) throw new Error('Catalog asset mismatch')
		}
	}

	async read(key: string): Promise<Buffer> {
		checkKey(key)
		const { Body } = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))
		if (!(Body instanceof Readable)) throw new Error('Missing S3 object stream')
		return readBounded(Body)
	}
}
