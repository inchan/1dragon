CREATE TABLE IF NOT EXISTS catalog_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL, store_id text NOT NULL, product_id text NOT NULL,
  UNIQUE (source, store_id, product_id)
);

CREATE TABLE IF NOT EXISTS catalog_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id uuid NOT NULL REFERENCES catalog_listings,
  digest varchar(64) NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('COMPLETE', 'PARTIAL')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (listing_id, digest)
);

CREATE TABLE IF NOT EXISTS catalog_assets (
  sha256 varchar(64) PRIMARY KEY,
  key text NOT NULL UNIQUE,
  mime text NOT NULL,
  width integer NOT NULL, height integer NOT NULL, bytes integer NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_placements (
  snapshot_id uuid NOT NULL REFERENCES catalog_snapshots,
  position integer NOT NULL CHECK (position >= 0),
  sha256 varchar(64) REFERENCES catalog_assets,
  error text,
  PRIMARY KEY (snapshot_id, position),
  CHECK ((sha256 IS NULL) <> (error IS NULL))
);

CREATE TABLE IF NOT EXISTS catalog_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id uuid NOT NULL REFERENCES catalog_snapshots,
  collected_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS catalog_attempts_snapshot_idx ON catalog_attempts (snapshot_id, collected_at);

CREATE TABLE IF NOT EXISTS catalog_ocr (
  sha256 varchar(64) NOT NULL REFERENCES catalog_assets,
  engine text NOT NULL,
  text text NOT NULL,
  words jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sha256, engine)
);
