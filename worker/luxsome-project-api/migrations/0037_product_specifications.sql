ALTER TABLE store_products ADD COLUMN specifications_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE store_product_variants ADD COLUMN internal_dimensions TEXT;
