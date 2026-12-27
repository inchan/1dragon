import { sql } from 'drizzle-orm'
import {
	check,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
	uuid,
	varchar,
} from 'drizzle-orm/pg-core'
import type { CatalogManifest } from './manifest.js'
import type { OcrResult } from './ocr/tesseract.js'

export const catalogListings = pgTable(
	'catalog_listings',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		source: text('source').$type<CatalogManifest['source']>().notNull(),
		storeId: text('store_id').notNull(),
		productId: text('product_id').notNull(),
	},
	(t) => [unique().on(t.source, t.storeId, t.productId)],
)

export const catalogSnapshots = pgTable(
	'catalog_snapshots',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		listingId: uuid('listing_id')
			.notNull()
			.references(() => catalogListings.id),
		digest: varchar('digest', { length: 64 }).notNull(),
		manifest: jsonb('manifest').$type<CatalogManifest>().notNull(),
		status: text('status', { enum: ['COMPLETE', 'PARTIAL'] }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
	},
	(t) => [
		unique().on(t.listingId, t.digest),
		check('catalog_snapshot_status', sql`${t.status} in ('COMPLETE', 'PARTIAL')`),
	],
)

// Files can be shared. Source URLs, usage rights and image roles stay on the snapshot.
export const catalogAssets = pgTable('catalog_assets', {
	sha256: varchar('sha256', { length: 64 }).primaryKey(),
	key: text('key').notNull().unique(),
	mime: text('mime').notNull(),
	width: integer('width').notNull(),
	height: integer('height').notNull(),
	bytes: integer('bytes').notNull(),
})

export const catalogPlacements = pgTable(
	'catalog_placements',
	{
		snapshotId: uuid('snapshot_id')
			.notNull()
			.references(() => catalogSnapshots.id),
		position: integer('position').notNull(),
		sha256: varchar('sha256', { length: 64 }).references(() => catalogAssets.sha256),
		error: text('error'),
	},
	(t) => [
		primaryKey({ columns: [t.snapshotId, t.position] }),
		check('catalog_position_nonnegative', sql`${t.position} >= 0`),
		check('catalog_asset_or_error', sql`(${t.sha256} is null) <> (${t.error} is null)`),
	],
)

export const catalogAttempts = pgTable(
	'catalog_attempts',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		snapshotId: uuid('snapshot_id')
			.notNull()
			.references(() => catalogSnapshots.id),
		collectedAt: timestamp('collected_at', { withTimezone: true }).defaultNow().notNull(),
	},
	(t) => [index('catalog_attempts_snapshot_idx').on(t.snapshotId, t.collectedAt)],
)

// A result belongs to the original bytes and engine configuration.
// Each snapshot keeps its own source, positions, options and rights.
export const catalogOcr = pgTable(
	'catalog_ocr',
	{
		sha256: varchar('sha256', { length: 64 })
			.notNull()
			.references(() => catalogAssets.sha256),
		engine: text('engine').notNull(),
		text: text('text').notNull(),
		words: jsonb('words').$type<OcrResult['words']>().notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
	},
	(t) => [primaryKey({ columns: [t.sha256, t.engine] })],
)
