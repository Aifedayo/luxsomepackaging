-- Apply through D1 migrations after resolving migration history.
-- Pause payment writers during migration. Preserve all legacy records.
CREATE TABLE payment_gateway_transactions_v2 (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 invoice_id INTEGER NOT NULL,
 provider TEXT NOT NULL DEFAULT 'paystack',
 provider_reference TEXT NOT NULL,
 provider_transaction_id TEXT,
 access_code TEXT,
 authorization_url TEXT,
 status TEXT NOT NULL DEFAULT 'initialized' CHECK(status IN ('initializing','initialized','pending','success','failed','abandoned','ongoing','processing','queued','reversed','superseded','manual_review')),
 amount REAL NOT NULL CHECK(amount > 0),
 amount_subunit INTEGER NOT NULL CHECK(amount_subunit > 0),
 currency TEXT NOT NULL DEFAULT 'NGN',
 customer_email TEXT NOT NULL,
 channel TEXT,
 fees_subunit INTEGER,
 gateway_response TEXT,
 metadata_json TEXT,
 provider_payload_json TEXT,
 invoice_payment_id INTEGER,
 paid_at TEXT,
 verified_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 payment_option TEXT CHECK(payment_option IN ('deposit','full')),
 expires_at TEXT,
 review_reason TEXT,
 reconciled_at TEXT,
 reconciliation_attempts INTEGER NOT NULL DEFAULT 0 CHECK(reconciliation_attempts >= 0),
 FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT,
 FOREIGN KEY(invoice_payment_id) REFERENCES invoice_payments(id) ON DELETE SET NULL,
 UNIQUE(provider, provider_reference)
);
INSERT INTO payment_gateway_transactions_v2 (id,invoice_id,provider,provider_reference,provider_transaction_id,access_code,authorization_url,status,amount,amount_subunit,currency,customer_email,channel,fees_subunit,gateway_response,metadata_json,provider_payload_json,invoice_payment_id,paid_at,verified_at,created_at,updated_at)
SELECT id,invoice_id,provider,provider_reference,provider_transaction_id,access_code,authorization_url,status,amount,amount_subunit,currency,customer_email,channel,fees_subunit,gateway_response,metadata_json,provider_payload_json,invoice_payment_id,paid_at,verified_at,created_at,updated_at FROM payment_gateway_transactions;
DROP TABLE payment_gateway_transactions;
ALTER TABLE payment_gateway_transactions_v2 RENAME TO payment_gateway_transactions;
CREATE INDEX idx_gateway_transactions_invoice ON payment_gateway_transactions(invoice_id,created_at DESC);
CREATE INDEX idx_gateway_transactions_status ON payment_gateway_transactions(provider,status,updated_at DESC);
-- Separate reservation avoids imposing new uniqueness on legacy attempts.
CREATE TABLE payment_gateway_checkout_reservations (
 invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
 provider TEXT NOT NULL DEFAULT 'paystack',
 provider_reference TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(invoice_id,provider),
 FOREIGN KEY(provider,provider_reference) REFERENCES payment_gateway_transactions(provider,provider_reference) ON DELETE RESTRICT
);
CREATE TABLE payment_gateway_receipt_outbox (
 invoice_payment_id INTEGER PRIMARY KEY REFERENCES invoice_payments(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed')),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 next_attempt_at TEXT,
 lease_until TEXT,
 lease_token TEXT,
 last_error TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX idx_gateway_receipt_outbox_due ON payment_gateway_receipt_outbox(status,next_attempt_at);
