-- One review per purchase (order line), instead of one per product per shopper.
--
-- api/catalog.ts reads and writes reviews.order_item_id: a shopper who bought the same part twice can
-- review each purchase, and a review is tied to the order it came from. This file was applied to the
-- test database under the name 0007_review_per_order.sql but was missing from the repository, so other
-- databases (production) never got it. Every statement is idempotent, so running it where the change is
-- already in place does nothing.

ALTER TABLE reviews ADD COLUMN IF NOT EXISTS order_item_id BIGINT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_order_item_id_fkey') THEN
        ALTER TABLE reviews ADD CONSTRAINT reviews_order_item_id_fkey
            FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE SET NULL;
    END IF;
END $$;

-- The old rule (one review per product per shopper) now applies only to reviews not tied to an order.
ALTER TABLE reviews DROP CONSTRAINT IF EXISTS reviews_product_id_user_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS reviews_order_item_key ON reviews (order_item_id) WHERE order_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reviews_unlinked_product_user_key ON reviews (product_id, user_id) WHERE order_item_id IS NULL;
