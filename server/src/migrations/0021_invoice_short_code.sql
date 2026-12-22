-- The buyer copy of an invoice names the seller by short code and city ("LAKS, Chennai").
-- Keep the code in the invoice's seller snapshot, so an invoice never changes when an admin later
-- gives the seller a new code. Invoices issued before this read the seller's current code.

CREATE OR REPLACE FUNCTION assign_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    d   DATE;
    y   INTEGER;
    v_fy TEXT;
    n   INTEGER;
BEGIN
    IF NEW.shipped_at IS NULL OR NEW.invoice_number IS NOT NULL THEN
        RETURN NEW;
    END IF;
    d := (NEW.shipped_at AT TIME ZONE 'Asia/Kolkata')::date;
    y := EXTRACT(YEAR FROM d)::INTEGER - CASE WHEN EXTRACT(MONTH FROM d) < 4 THEN 1 ELSE 0 END;
    v_fy := lpad((y % 100)::text, 2, '0') || lpad(((y + 1) % 100)::text, 2, '0');
    -- The upsert locks the series row, so concurrent shipments of one seller get distinct numbers.
    INSERT INTO invoice_series (seller_id, fy, last_no) VALUES (NEW.seller_id, v_fy, 1)
    ON CONFLICT (seller_id, fy) DO UPDATE SET last_no = invoice_series.last_no + 1
    RETURNING last_no INTO n;
    NEW.invoice_number := 'S' || NEW.seller_id || '/' || v_fy || '/' || lpad(n::text, 5, '0');
    NEW.invoice_date := d;
    NEW.invoice_seller := (
        SELECT jsonb_build_object(
            'business_name', s.business_name, 'display_name', s.display_name, 'gstin', s.gstin,
            'address_line', s.address_line, 'city', s.city, 'state', s.state, 'pincode', s.pincode,
            'phone', s.phone, 'short_code', s.short_code)
        FROM sellers s WHERE s.id = NEW.seller_id
    );
    RETURN NEW;
END
$$;
