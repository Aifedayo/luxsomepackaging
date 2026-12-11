
-- 0035_ecommerce_foundation.sql

-- ==========================================
-- 1. PRODUCTS
-- ==========================================

CREATE TABLE IF NOT EXISTS store_products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT,

    category TEXT NOT NULL,
    collection TEXT NOT NULL,

    color TEXT,
    images_json TEXT NOT NULL DEFAULT '[]',

    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'active', 'archived')),

    featured INTEGER NOT NULL DEFAULT 0
        CHECK (featured IN (0, 1)),

    sort_order INTEGER NOT NULL DEFAULT 0,

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_store_products_catalogue
ON store_products(status, category, collection, sort_order);


-- ==========================================
-- 2. PRODUCT VARIANTS
-- ==========================================

CREATE TABLE IF NOT EXISTS store_product_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    product_id INTEGER NOT NULL
        REFERENCES store_products(id) ON DELETE RESTRICT,

    sku TEXT NOT NULL UNIQUE,
    size_label TEXT NOT NULL,

    width_cm REAL NOT NULL CHECK (width_cm > 0),
    height_cm REAL NOT NULL CHECK (height_cm > 0),
    depth_cm REAL NOT NULL CHECK (depth_cm > 0),

    weight_grams INTEGER NOT NULL DEFAULT 0
        CHECK (weight_grams >= 0),

    price_subunit INTEGER NOT NULL
        CHECK (price_subunit > 0),

    stock_quantity INTEGER NOT NULL DEFAULT 0
        CHECK (stock_quantity >= 0),

    reserved_quantity INTEGER NOT NULL DEFAULT 0
        CHECK (
            reserved_quantity >= 0
            AND reserved_quantity <= stock_quantity
        ),

    fulfilment_type TEXT NOT NULL DEFAULT 'in_stock'
        CHECK (
            fulfilment_type IN ('in_stock', 'made_to_order')
        ),

    lead_time_days INTEGER NOT NULL DEFAULT 0
        CHECK (lead_time_days >= 0),

    active INTEGER NOT NULL DEFAULT 1
        CHECK (active IN (0, 1)),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE(product_id, size_label)
);

CREATE INDEX IF NOT EXISTS idx_store_variants_product
ON store_product_variants(product_id, active);


-- ==========================================
-- 3. ORDERS
-- ==========================================

CREATE TABLE IF NOT EXISTS store_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    order_reference TEXT NOT NULL UNIQUE,
    public_token TEXT NOT NULL UNIQUE,
    checkout_key TEXT NOT NULL UNIQUE,

    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_phone TEXT NOT NULL,

    delivery_method TEXT NOT NULL DEFAULT 'delivery'
        CHECK (delivery_method IN ('delivery', 'pickup')),

    delivery_address TEXT,
    delivery_city TEXT,
    delivery_state TEXT,

    customer_note TEXT,
    internal_note TEXT,

    currency TEXT NOT NULL DEFAULT 'NGN'
        CHECK (currency = 'NGN'),

    subtotal_subunit INTEGER NOT NULL
        CHECK (subtotal_subunit > 0),

    delivery_fee_subunit INTEGER NOT NULL DEFAULT 0
        CHECK (delivery_fee_subunit >= 0),

    total_subunit INTEGER NOT NULL
        CHECK (
            total_subunit =
                subtotal_subunit + delivery_fee_subunit
        ),

    payment_status TEXT NOT NULL DEFAULT 'unpaid'
        CHECK (
            payment_status IN (
                'unpaid',
                'pending',
                'paid',
                'failed',
                'manual_review',
                'refunded'
            )
        ),

    fulfilment_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (
            fulfilment_status IN (
                'pending',
                'processing',
                'ready',
                'dispatched',
                'completed',
                'cancelled'
            )
        ),

    stock_status TEXT NOT NULL DEFAULT 'none'
        CHECK (
            stock_status IN (
                'none',
                'reserved',
                'committed',
                'released'
            )
        ),

    reservation_expires_at TEXT,

    paid_at TEXT,
    confirmation_sent_at TEXT,
    completed_at TEXT,

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_store_orders_status
ON store_orders(payment_status, fulfilment_status);

CREATE INDEX IF NOT EXISTS idx_store_orders_created
ON store_orders(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_store_orders_reservations
ON store_orders(stock_status, reservation_expires_at);


-- ==========================================
-- 4. ORDER ITEMS
-- ==========================================

CREATE TABLE IF NOT EXISTS store_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    order_id INTEGER NOT NULL
        REFERENCES store_orders(id) ON DELETE RESTRICT,

    product_id INTEGER NOT NULL
        REFERENCES store_products(id) ON DELETE RESTRICT,

    variant_id INTEGER NOT NULL
        REFERENCES store_product_variants(id) ON DELETE RESTRICT,

    product_name TEXT NOT NULL,
    sku TEXT NOT NULL,
    size_label TEXT NOT NULL,
    image_url TEXT,

    fulfilment_type TEXT NOT NULL
        CHECK (
            fulfilment_type IN ('in_stock', 'made_to_order')
        ),

    lead_time_days INTEGER NOT NULL DEFAULT 0
        CHECK (lead_time_days >= 0),

    quantity INTEGER NOT NULL CHECK (quantity > 0),

    unit_price_subunit INTEGER NOT NULL
        CHECK (unit_price_subunit > 0),

    line_total_subunit INTEGER NOT NULL
        CHECK (
            line_total_subunit =
                quantity * unit_price_subunit
        ),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    UNIQUE(order_id, variant_id)
);

CREATE INDEX IF NOT EXISTS idx_store_order_items_order
ON store_order_items(order_id);


-- ==========================================
-- 5. PAYMENTS
-- ==========================================

CREATE TABLE IF NOT EXISTS store_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    order_id INTEGER NOT NULL
        REFERENCES store_orders(id) ON DELETE RESTRICT,

    provider TEXT NOT NULL DEFAULT 'paystack',

    provider_reference TEXT NOT NULL UNIQUE,
    provider_transaction_id TEXT,

    authorization_url TEXT,
    access_code TEXT,

    amount_subunit INTEGER NOT NULL
        CHECK (amount_subunit > 0),

    currency TEXT NOT NULL DEFAULT 'NGN'
        CHECK (currency = 'NGN'),

    status TEXT NOT NULL DEFAULT 'initializing'
        CHECK (
            status IN (
                'initializing',
                'initialized',
                'pending',
                'ongoing',
                'processing',
                'queued',
                'success',
                'failed',
                'abandoned',
                'reversed',
                'superseded',
                'manual_review'
            )
        ),

    channel TEXT,
    gateway_response TEXT,
    provider_payload_json TEXT,
    review_reason TEXT,

    paid_at TEXT,
    verified_at TEXT,

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_store_payments_order
ON store_payments(order_id);

CREATE INDEX IF NOT EXISTS idx_store_payments_status
ON store_payments(status, updated_at);

-- Prevent multiple active payment attempts per order.

CREATE UNIQUE INDEX IF NOT EXISTS idx_store_payment_active
ON store_payments(order_id)
WHERE status IN (
    'initializing',
    'initialized',
    'pending',
    'ongoing',
    'processing',
    'queued',
    'manual_review',
    'success'
);

