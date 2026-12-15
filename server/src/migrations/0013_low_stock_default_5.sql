-- Default low stock limit is now 5. Sellers still on the old default of 3 never picked a value
-- (the setting only just arrived), so move them to 5 as well. Sellers who chose another number keep it.
ALTER TABLE sellers ALTER COLUMN low_stock_threshold SET DEFAULT 5;
UPDATE sellers SET low_stock_threshold = 5 WHERE low_stock_threshold = 3;
