CREATE TABLE store_receipts (
 order_id INTEGER PRIMARY KEY REFERENCES store_orders(id) ON DELETE RESTRICT,
 receipt_number TEXT NOT NULL UNIQUE,
 issued_at TEXT NOT NULL,
 snapshot_json TEXT NOT NULL,
 email_sent_at TEXT
);
