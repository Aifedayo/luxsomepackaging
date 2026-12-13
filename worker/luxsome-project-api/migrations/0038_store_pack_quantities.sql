ALTER TABLE store_product_variants ADD COLUMN pack_quantity INTEGER NOT NULL DEFAULT 1 CHECK(pack_quantity IN (1,3,6,12));
ALTER TABLE store_order_items ADD COLUMN pack_quantity INTEGER NOT NULL DEFAULT 1 CHECK(pack_quantity IN (1,3,6,12));
CREATE TRIGGER store_pack_reserved_guard BEFORE UPDATE OF pack_quantity ON store_product_variants
WHEN OLD.pack_quantity <> NEW.pack_quantity AND (OLD.reserved_quantity > 0 OR EXISTS (SELECT 1 FROM store_order_items i JOIN store_orders o ON o.id=i.order_id WHERE i.variant_id=OLD.id AND o.payment_status IN ('pending','manual_review')))
BEGIN SELECT RAISE(ABORT, 'Cannot change pack quantity with outstanding orders or reservations'); END;
