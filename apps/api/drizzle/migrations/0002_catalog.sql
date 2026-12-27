CREATE TABLE "catalog_assets" (
	"sha256" varchar(64) PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"mime" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	CONSTRAINT "catalog_assets_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "catalog_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"store_id" text NOT NULL,
	"product_id" text NOT NULL,
	CONSTRAINT "catalog_listings_source_store_id_product_id_unique" UNIQUE("source","store_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "catalog_placements" (
	"snapshot_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"sha256" varchar(64),
	"error" text,
	CONSTRAINT "catalog_placements_snapshot_id_position_pk" PRIMARY KEY("snapshot_id","position"),
	CONSTRAINT "catalog_position_nonnegative" CHECK ("catalog_placements"."position" >= 0),
	CONSTRAINT "catalog_asset_or_error" CHECK (("catalog_placements"."sha256" is null) <> ("catalog_placements"."error" is null))
);
--> statement-breakpoint
CREATE TABLE "catalog_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"digest" varchar(64) NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_snapshots_listing_id_digest_unique" UNIQUE("listing_id","digest"),
	CONSTRAINT "catalog_snapshot_status" CHECK ("catalog_snapshots"."status" in ('COMPLETE', 'PARTIAL'))
);
--> statement-breakpoint
ALTER TABLE "catalog_attempts" ADD CONSTRAINT "catalog_attempts_snapshot_id_catalog_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."catalog_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_placements" ADD CONSTRAINT "catalog_placements_snapshot_id_catalog_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."catalog_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_placements" ADD CONSTRAINT "catalog_placements_sha256_catalog_assets_sha256_fk" FOREIGN KEY ("sha256") REFERENCES "public"."catalog_assets"("sha256") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_snapshots" ADD CONSTRAINT "catalog_snapshots_listing_id_catalog_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."catalog_listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_attempts_snapshot_idx" ON "catalog_attempts" USING btree ("snapshot_id","collected_at");