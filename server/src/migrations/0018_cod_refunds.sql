-- Cash on delivery returns: the buyer paid cash, so the refund is sent by Partzit by UPI.
-- The buyer gives a UPI ID when asking for the return; when the return is accepted the amount
-- becomes due (refund_due_paise) and an admin records the payment with its reference.
-- refund_paise is only set once the money has actually been sent. (No apostrophes in comments.)
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_upi TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_due_paise BIGINT NOT NULL DEFAULT 0;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_due_at TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_reference TEXT;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_paid_at TIMESTAMPTZ;
ALTER TABLE fulfilments ADD COLUMN IF NOT EXISTS refund_paid_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_fulfilments_refund_due ON fulfilments(refund_due_at) WHERE refund_due_paise > 0 AND refund_paid_at IS NULL;
