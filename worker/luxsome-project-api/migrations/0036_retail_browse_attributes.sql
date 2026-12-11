ALTER TABLE store_products ADD COLUMN colour_group TEXT NOT NULL DEFAULT '';
ALTER TABLE store_products ADD COLUMN styles_json TEXT NOT NULL DEFAULT '[]';
CREATE INDEX idx_store_products_colour_group ON store_products(colour_group, status);
