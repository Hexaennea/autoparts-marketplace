-- Return pickup through Shiprocket.
--
-- When a buyer asks to return a shipment, the seller (or an admin) can book a Shiprocket return:
-- the courier collects the parts from the buyer and brings them to the seller shop. The seller
-- checks the parts when they arrive and then accepts the return (which refunds the buyer).
--
-- * return_sr_order_id / return_sr_shipment_id  the Shiprocket return order and shipment
-- * return_awb / return_carrier                 the return courier and its tracking number
-- * return_courier_status (+ _at)               the latest courier status of the return parcel
-- * return_checked_at                           when the tracking job last asked Shiprocket
-- * return_booked_at / return_received_at       booked, and delivered back to the seller

ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_sr_order_id      TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_sr_shipment_id   TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_awb              TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_carrier          TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_courier_status   TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_courier_status_at TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_checked_at       TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_booked_at        TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS return_received_at      TIMESTAMPTZ;

-- Webhooks look return parcels up by AWB; the tracking job looks for open return pickups.
CREATE INDEX IF NOT EXISTS idx_fulfilments_return_awb ON fulfilments (return_awb) WHERE return_awb IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fulfilments_return_open ON fulfilments (return_checked_at)
    WHERE return_awb IS NOT NULL AND return_received_at IS NULL;
