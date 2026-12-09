-- Vehicle catalogue rows that ship with the app carry a stable key.
--
-- The India vehicle catalogue (src/catalog/india_vehicles.ts) is loaded into makes / models /
-- variants by services/master_data.ts. Each catalogue variant is stored with its key here, so
-- loading the catalogue again (a new version, a second server starting) adds only what is missing
-- and never duplicates a row, even after an admin has renamed it. Variants added by hand or by the
-- original demo data have no key (NULL).
--
-- (0009 is left free for the optional reviews.order_item_id migration.)

ALTER TABLE variants ADD COLUMN IF NOT EXISTS catalog_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS variants_catalog_key ON variants (catalog_key) WHERE catalog_key IS NOT NULL;
