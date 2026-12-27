import { z } from 'zod'

const identifier = z.string().trim().min(1).max(200)
const won = z.number().int().nonnegative().safe()
const sourceUrl = z
	.string()
	.url()
	.max(4096)
	.refine((value) => {
		if (!URL.canParse(value)) return false
		const url = new URL(value)
		return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
	}, 'Expected an HTTP(S) source without credentials')

const option = z
	.object({
		id: identifier,
		name: identifier,
		salePrice: won.optional(),
	})
	.strict()

const image = z
	.object({
		role: z.enum(['thumbnail', 'representative', 'additional', 'detail', 'option']),
		file: z.string().min(1).max(1024),
		sourceUrl: sourceUrl.optional(),
		optionId: identifier.optional(),
		rights: z.enum(['unknown', 'restricted', 'licensed']).default('unknown'),
		rightsEvidence: z.string().trim().min(1).max(2048).optional(),
	})
	.strict()

// A seller describes the expected placements before any file is read.
// Array order belongs to the listing, even for two copies of the same image.
export const catalogManifestSchema = z
	.object({
		source: z.enum(['naver', 'domeggook']),
		storeId: identifier,
		productId: identifier,
		originProductId: identifier.optional(),
		url: sourceUrl,
		name: z.string().trim().min(1).max(1000),
		salePrice: won,
		discountPrice: won.optional(),
		supplyPrice: won.optional(),
		category: identifier.optional(),
		brand: identifier.optional(),
		manufacturer: identifier.optional(),
		saleStatus: identifier.optional(),
		options: z.array(option).max(10000).default([]),
		detailHtml: z.string().optional(),
		detailText: z.string().optional(),
		detailImageCount: z.number().int().min(0).max(1000).nullable(),
		images: z.array(image).max(1000),
	})
	.strict()
	.superRefine((input, ctx) => {
		const ids = new Set(input.options.map((o) => o.id))
		if (ids.size !== input.options.length)
			ctx.addIssue({ code: 'custom', path: ['options'], message: 'Duplicate option id' })
		input.images.forEach((entry, index) => {
			if (
				(entry.role === 'option' || entry.optionId !== undefined) &&
				!ids.has(entry.optionId ?? '')
			) {
				ctx.addIssue({
					code: 'custom',
					path: ['images', index, 'optionId'],
					message: 'Missing or unknown option',
				})
			}
			if (entry.rights === 'licensed' && !entry.rightsEvidence) {
				ctx.addIssue({
					code: 'custom',
					path: ['images', index, 'rightsEvidence'],
					message: 'Missing license reference',
				})
			}
		})
	})

export type CatalogManifest = z.infer<typeof catalogManifestSchema>
