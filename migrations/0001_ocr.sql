CREATE TABLE "catalog_ocr" (
  "sha256" varchar(64) NOT NULL REFERENCES "catalog_assets"("sha256"),
  "engine" text NOT NULL,
  "text" text NOT NULL,
  "words" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("sha256", "engine")
);
