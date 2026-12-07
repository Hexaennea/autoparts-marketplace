-- Category picture shown on the store home page tiles. Uploaded by an admin (Admin -> Vehicles &
-- catalogue -> Categories -> Edit); stored like listing photos (WebP, random name) under
-- categories/. NULL = the built-in drawing for that category is shown.

ALTER TABLE categories ADD COLUMN image_path TEXT;
