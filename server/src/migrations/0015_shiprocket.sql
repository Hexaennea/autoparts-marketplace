-- Courier booking through Shiprocket.
--
-- * products: packed box size in cm (weight_grams already exists). Couriers price by the larger of
--   actual weight and volumetric weight (L x B x H / 5000), so both are needed.
-- * sellers.shiprocket_pickup: the pickup location name registered in Shiprocket for this shop
--   (added automatically the first time the seller ships with Shiprocket).
-- * fulfilments: the Shiprocket order / shipment ids, the label link and the latest courier status.
--   shipping_provider is manual when the seller booked the courier and typed the tracking number.

ALTER TABLE products ADD COLUMN IF NOT EXISTS length_cm  INTEGER NOT NULL DEFAULT 20 CHECK (length_cm BETWEEN 1 AND 300);
ALTER TABLE products ADD COLUMN IF NOT EXISTS breadth_cm INTEGER NOT NULL DEFAULT 15 CHECK (breadth_cm BETWEEN 1 AND 300);
ALTER TABLE products ADD COLUMN IF NOT EXISTS height_cm  INTEGER NOT NULL DEFAULT 10 CHECK (height_cm BETWEEN 1 AND 300);

ALTER TABLE sellers ADD COLUMN IF NOT EXISTS shiprocket_pickup TEXT;

ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS shipping_provider TEXT NOT NULL DEFAULT 'manual'
    CHECK (shipping_provider IN ('manual', 'shiprocket'));
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS sr_order_id       TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS sr_shipment_id    TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS label_url         TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS courier_status    TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS courier_status_at TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS courier_checked_at TIMESTAMPTZ;

-- Webhooks look shipments up by AWB; the tracking job looks for open Shiprocket shipments.
CREATE INDEX IF NOT EXISTS idx_fulfilments_tracking ON fulfilments (tracking_number) WHERE tracking_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fulfilments_courier_open ON fulfilments (courier_checked_at)
    WHERE shipping_provider = 'shiprocket' AND status = 'shipped';
