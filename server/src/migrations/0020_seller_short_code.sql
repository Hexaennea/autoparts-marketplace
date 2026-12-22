-- Seller short code.
--
-- Shoppers and mechanics see a seller by a 4-character code and city ("LAKS, Chennai"), never by
-- the shop name or phone, so they keep ordering through Partzit. Admins set the code; a code is made
-- from the shop name when the seller applies, and the admin can change it at any time.
--
-- Existing sellers get a code from their shop name now: the first 4 letters/digits, upper case,
-- padded with X. When that code is taken, the 4th character becomes 0-9 then A-Z.

ALTER TABLE sellers ADD COLUMN IF NOT EXISTS short_code TEXT;

DO $$
DECLARE
  r RECORD;
  base TEXT;
  code TEXT;
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  i INT;
BEGIN
  FOR r IN SELECT id, display_name FROM sellers WHERE short_code IS NULL ORDER BY id LOOP
    base := rpad(left(upper(regexp_replace(r.display_name, '[^A-Za-z0-9]', '', 'g')), 4), 4, 'X');
    code := base;
    i := 1;
    WHILE EXISTS (SELECT 1 FROM sellers WHERE short_code = code) LOOP
      IF i <= 36 THEN
        code := left(base, 3) || substr(alphabet, i, 1);
      ELSE
        code := upper(substr(md5(random()::text), 1, 4));
      END IF;
      i := i + 1;
    END LOOP;
    UPDATE sellers SET short_code = code WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE sellers ALTER COLUMN short_code SET NOT NULL;
ALTER TABLE sellers ADD CONSTRAINT sellers_short_code_format CHECK (short_code ~ '^[A-Z0-9]{4}$');
CREATE UNIQUE INDEX IF NOT EXISTS uq_sellers_short_code ON sellers(short_code);
