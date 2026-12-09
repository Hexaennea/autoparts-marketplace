-- Each seller picks when shoppers see "Only N left" and when the seller is warned about low stock.
-- 0 turns the low-stock notice off. Default 3 keeps the behaviour from before this setting.
ALTER TABLE sellers ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NOT NULL DEFAULT 3
  CHECK (low_stock_threshold BETWEEN 0 AND 100);
