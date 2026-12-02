CREATE TABLE gift_product_settings (
  product_type text PRIMARY KEY, catalog boolean NOT NULL, demo boolean NOT NULL,
  creation boolean NOT NULL, checkout boolean NOT NULL,
  price_kopecks integer NOT NULL CHECK(price_kopecks>0),
  retention_months integer NOT NULL CHECK(retention_months BETWEEN 1 AND 120)
);
ALTER TABLE personal_gifts ADD COLUMN retention_months integer NOT NULL DEFAULT 12 CHECK(retention_months BETWEEN 1 AND 120);
ALTER TABLE personal_gift_facts ADD COLUMN scene_at timestamptz, ADD COLUMN read_at timestamptz, ADD COLUMN finale_end_at timestamptz;
