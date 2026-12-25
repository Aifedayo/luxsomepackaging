import { TAXONOMY, canonicalColour, canonicalStyles, standardDimensions } from './catalogue-taxonomy.js';
import {ensureReceipt,receiptPdf} from './store-receipts.js';

const COLOUR_GROUPS = TAXONOMY.families.map(r=>r[0]);
const BOX_STYLES = TAXONOMY.styles.map(r=>r[0]);
const COLLECTIONS = {
    gift_boxes: ["single_colour", "two_colour", "band", "center_sleeve"],
    gift_bags: ["blank", "brown_paper"],
    accessories: ["band", "center_sleeve", "ribbon", "tassel"],
    samples: ["swatches", "discovery_kit", "packaging_sample"]
};

const SIZES = {
    gift_boxes: Object.fromEntries(TAXONOMY.sizes.map(r=>[r[0],standardDimensions(r[0])])),
    gift_bags: {
        landscape: [31, 25, 12],
        portrait: [26, 32, 10]
    }
};

class StoreError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

function clean(value) {
    return String(value ?? "").trim();
}

function slugify(value) {
    return clean(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
}

function integer(value, label, minimum = 0) {
    const number = Number(value);

    if (
        value === null ||
        value === undefined ||
        value === "" ||
        !Number.isSafeInteger(number) ||
        number < minimum
    ) {
        throw new StoreError(`Invalid ${label}.`);
    }

    return number;
}

function positiveDimension(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > 10000) throw new StoreError("Enter valid actual dimensions in cm.");
    return n;
}

function parseImages(value) {
    try {
        const images = JSON.parse(value || "[]");
        return Array.isArray(images) ? images : [];
    } catch {
        return [];
    }
}

function normalizeProduct(product, variants, admin = false) {
    const { images_json, styles_json, specifications_json, ...data } = product;
    let specifications = {};
    try { specifications = JSON.parse(specifications_json || "{}"); } catch {}

    return {
        ...data,
        specifications,
        images: parseImages(images_json),
        styles: parseImages(styles_json),
        variants: variants.map(variant => {
            const {
                stock_quantity,
                reserved_quantity,
                ...details
            } = variant;

            return {
                ...details,
                available_quantity: Math.max(
                    0,
                    stock_quantity - reserved_quantity
                ),
                ...(admin
                    ? { stock_quantity, reserved_quantity }
                    : {})
            };
        })
    };
}


// ==========================================
// PRODUCT CATALOGUE
// ==========================================

async function listProducts(db, admin = false) {
    const [products, variants] = await db.batch([
        db.prepare(`
            SELECT *
            FROM store_products
            ${admin ? "" : "WHERE status = 'active'"}
            ORDER BY featured DESC, sort_order ASC, id DESC
        `),

        db.prepare(`
            SELECT *
            FROM store_product_variants
            ${admin ? "" : "WHERE active = 1"}
            ORDER BY id ASC
        `)
    ]);

    const grouped = new Map();

    for (const variant of variants.results || []) {
        if (!grouped.has(variant.product_id)) {
            grouped.set(variant.product_id, []);
        }

        grouped.get(variant.product_id).push(variant);
    }

    return (products.results || [])
        .map(product => normalizeProduct(
            product,
            grouped.get(product.id) || [],
            admin
        ))
        .filter(product =>
            admin || product.variants.length > 0
        );
}

async function getProduct(db, slug, admin = false) {
    const product = await db.prepare(`
        SELECT *
        FROM store_products
        WHERE slug = ?
        ${admin ? "" : "AND status = 'active'"}
    `).bind(slug).first();

    if (!product) {
        throw new StoreError("Product not found.", 404);
    }

    const variants = await db.prepare(`
        SELECT *
        FROM store_product_variants
        WHERE product_id = ?
        ${admin ? "" : "AND active = 1"}
        ORDER BY id ASC
    `).bind(product.id).all();

    return normalizeProduct(
        product,
        variants.results || [],
        admin
    );
}


// ==========================================
// PRODUCT VALIDATION
// ==========================================

function validateProduct(data, existing = null, existingVariants = []) {
    const name = clean(data.name);
    const slug = slugify(data.slug || name);
    const category = clean(data.category);
    const collection = clean(data.collection);
    const status = clean(data.status || "draft");

    if (!name || !slug || name.length > 200 || slug.length > 200) {
        throw new StoreError("A valid product name is required.");
    }

    if (!Object.hasOwn(COLLECTIONS, category) || !COLLECTIONS[category].includes(collection)) {
        throw new StoreError("Invalid product category or collection.");
    }

    if (!["draft", "active", "archived"].includes(status)) {
        throw new StoreError("Invalid product status.");
    }

    const images = Array.isArray(data.images)
        ? data.images.map(clean).filter(Boolean)
        : [];

    if (
        images.length > 10 ||
        images.some(image =>
            !/^\/(?!\/)[a-zA-Z0-9/_\-.%]+\.(jpg|jpeg|png|webp|avif)$/i.test(image) ||
            image.includes("..")
        )
    ) {
        throw new StoreError(
            "Use valid local product image paths."
        );
    }

    if (status === "active" && images.length === 0) {
        throw new StoreError(
            "Add a product image before publishing."
        );
    }

    if (
        !Array.isArray(data.variants) ||
        (data.variants.length !== 1 && !(existing && ["gift_boxes","accessories"].includes(category) && existingVariants.length > 1 && data.variants.length === existingVariants.length && data.variants.every(v=>existingVariants.some(old=>old.size_label===clean(v.size_label).toLowerCase()))))
    ) {
        throw new StoreError("Provide exactly one size per product. Create separate products for other sizes.");
    }

    const seenSizes = new Set();
    const seenSkus = new Set();

    const variants = data.variants.map(variant => {
        const size = clean(variant.size_label).toLowerCase();
        const saved=existingVariants.find(v=>v.size_label===size);
        const dimensions = saved ? [saved.width_cm,saved.height_cm,saved.depth_cm] : category === "accessories"
            ? (collection === "tassel" ? (size === "standard" ? [1, 1, 1] : null) : SIZES.gift_boxes[size])
            : category === "samples" ? (size === "standard" ? [1, 1, 1] : null) : SIZES[category]?.[size];

        if ((existing && ["gift_boxes","accessories"].includes(category) && !saved) || !dimensions || seenSizes.has(size)) {
            throw new StoreError("Invalid or duplicate product size.");
        }

        seenSizes.add(size);

        const sku = clean(variant.sku).toUpperCase();

        if (
            !/^[A-Z0-9_-]{1,80}$/.test(sku) ||
            seenSkus.has(sku)
        ) {
            throw new StoreError("Invalid or duplicate SKU.");
        }

        seenSkus.add(sku);

        const fulfilment = clean(
            variant.fulfilment_type || "in_stock"
        );

        if (!["in_stock", "made_to_order"].includes(fulfilment)) {
            throw new StoreError("Invalid fulfilment type.");
        }

        const pack = integer(variant.pack_quantity ?? 1, "pack quantity", 1);
        if (![1,3,6,12].includes(pack) || (category === "samples" && pack !== 1)) throw new StoreError("Invalid pack quantity.");
        return {
            pack_quantity: pack,
            internal_dimensions: variant.internal_dimensions == null ? null : clean(variant.internal_dimensions).slice(0, 100),
            sku,
            size_label: size,
            width_cm: ["accessories", "samples"].includes(category) ? positiveDimension(variant.width_cm) : dimensions[0],
            height_cm: ["accessories", "samples"].includes(category) ? positiveDimension(variant.height_cm) : dimensions[1],
            depth_cm: ["accessories", "samples"].includes(category) ? positiveDimension(variant.depth_cm) : dimensions[2],
            weight_grams: integer(
                variant.weight_grams ?? 0,
                "weight"
            ),
            price_subunit: integer(
                variant.price_subunit,
                "price",
                1
            ),
            expected_stock_quantity: variant.expected_stock_quantity == null ? null : integer(variant.expected_stock_quantity, "expected stock"),
            stock_quantity: integer(
                variant.stock_quantity ?? 0,
                "stock quantity"
            ),
            fulfilment_type: fulfilment,
            lead_time_days: integer(
                variant.lead_time_days ?? 0,
                "lead time"
            ),
            active:
                variant.active === false ||
                variant.active === 0
                    ? 0
                    : 1
        };
    });

    if (
        status === "active" &&
        !variants.some(variant => variant.active)
    ) {
        throw new StoreError(
            "At least one active size is required."
        );
    }

    const colour_group = clean(data.colour_group);
    const inputColour=clean(data.color);
    const normalizedColour=canonicalColour(colour_group,inputColour);
    const styles = canonicalStyles(Array.isArray(data.styles) ? [...new Set(data.styles.map(clean))] : []);
    const oldStyles=canonicalStyles(parseImages(existing?.styles_json));
    if ((colour_group && !COLOUR_GROUPS.includes(colour_group) && colour_group!==existing?.colour_group) || styles.some(x=>!BOX_STYLES.includes(x)&&!oldStyles.includes(x))) throw new StoreError("Invalid colour group or style.");
    if(category==="gift_boxes"){
        const unchanged=existing && existing.colour_group===colour_group && existing.color===inputColour;
        if(!normalizedColour&&!unchanged)throw new StoreError("Choose an approved colour in the selected collection.");
        if(!styles.length&&!existing)throw new StoreError("Choose a box construction.");
        if(styles.includes("magnetic_closure")&&styles.includes("no_magnet")||styles.includes("changeable_ribbon")&&styles.includes("fixed_ribbon"))throw new StoreError("Conflicting box constructions.");
    }
    let savedSpecifications={};
    try { savedSpecifications=JSON.parse(existing?.specifications_json||"{}")||{}; } catch {}
    const specs={...savedSpecifications,...(data.specifications||{})};
    if(category==="gift_boxes"&&!Object.hasOwn(specs,"branding_style"))specs.branding_style=({band:"band",center_sleeve:"sleeve"})[collection]||"";
    const brandingStyle=clean(specs.branding_style);
    if(brandingStyle&&(category!=="gift_boxes"||!TAXONOMY.branding.some(r=>r[0]===brandingStyle)))throw new StoreError("Invalid packaging / branding style.");
    const sampleSku = clean(data.specifications?.sample_for_sku);
    if (category === "samples" && collection === "packaging_sample") {
        if (!/^[A-Z0-9_-]{1,80}$/i.test(sampleSku)) throw new StoreError("Enter the exact source packaging SKU.");
    } else if (sampleSku) throw new StoreError("Source SKU is only for packaging samples.");
    const family = clean(data.specifications?.family);
    const handle = clean(data.specifications?.handle);
    const retailFinish = clean(data.specifications?.retail_finish);
    if (family && !/^[a-zA-Z0-9_-]{1,80}$/.test(family)) throw new StoreError("Invalid product family code.");
    if (handle && (category !== "gift_bags" || !["twisted_rope", "grosgrain"].includes(handle))) throw new StoreError("Invalid handle style.");
    if (retailFinish && (!["gift_boxes", "gift_bags"].includes(category) || !["plain", "blind_embossed", "blind_debossed"].includes(retailFinish))) throw new StoreError("Invalid retail finish.");
    return {
        colour_group, styles,
        specifications: {...savedSpecifications,...Object.fromEntries(["board", "paper", "finish", "closure", "construction", "packing", "branding", "family", "handle", "retail_finish", "sample_for_sku", "branding_style", "catalogue_standard"].map(k => [k, clean(specs[k]).slice(0, 1000)]))},
        name,
        slug,
        category,
        collection,
        description: clean(data.description).slice(0, 5000),
        color: (category==="gift_boxes"&&normalizedColour?normalizedColour:inputColour).slice(0,100),
        images,
        status,
        featured: data.featured === true || data.featured === 1
            ? 1
            : 0,
        sort_order: integer(data.sort_order ?? 0, "sort order"),
        variants
    };
}


// ==========================================
// ADMIN PRODUCT SAVE
// ==========================================

async function saveProduct(db, data) {
    const existingId=data.id ? integer(data.id,"product ID",1) : null;
    const savedProduct=existingId?await db.prepare("SELECT * FROM store_products WHERE id = ?").bind(existingId).first():null;
    if(existingId&&!savedProduct)throw new StoreError("Product not found.",404);
    const savedVariants=existingId?(await db.prepare("SELECT * FROM store_product_variants WHERE product_id = ?").bind(existingId).all()).results:[];
    const product = validateProduct(data,savedProduct,savedVariants);
    if(product.category==="accessories"&&!existingId)product.specifications.catalogue_standard="2027";
    if(product.category==="accessories"&&savedProduct){try{product.specifications.catalogue_standard=JSON.parse(savedProduct.specifications_json||"{}").catalogue_standard||"";}catch{product.specifications.catalogue_standard="";}}
    const now = new Date().toISOString();

    const id = data.id
        ? integer(data.id, "product ID", 1)
        : null;

    const statements = [];

    if (id) {
        const existing = await db.prepare(`
            SELECT *
            FROM store_products
            WHERE id = ?
        `).bind(id).first();

        if (!existing) {
            throw new StoreError("Product not found.", 404);
        }

        if (existing.category !== product.category) {
            throw new StoreError(
                "The category of an existing product cannot be changed."
            );
        }

        statements.push(db.prepare(`
            UPDATE store_products
            SET name = ?,
                slug = ?,
                description = ?,
                category = ?,
                collection = ?,
                color = ?,
                images_json = ?,
                status = ?,
                featured = ?,
                sort_order = ?,
                updated_at = ?
            WHERE id = ?
        `).bind(
            product.name,
            product.slug,
            product.description,
            product.category,
            product.collection,
            product.color,
            JSON.stringify(product.images),
            product.status,
            product.featured,
            product.sort_order,
            now,
            id
        ));
    } else {
        statements.push(db.prepare(`
            INSERT INTO store_products (
                name, slug, description,
                category, collection, color,
                images_json, status, featured,
                sort_order, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            product.name,
            product.slug,
            product.description,
            product.category,
            product.collection,
            product.color,
            JSON.stringify(product.images),
            product.status,
            product.featured,
            product.sort_order,
            now,
            now
        ));
    }

    statements.push(db.prepare(`UPDATE store_products SET colour_group = ?, styles_json = ? WHERE slug = ?`).bind(product.colour_group, JSON.stringify(product.styles), product.slug));

    if (data.specifications !== undefined) statements.push(db.prepare(`UPDATE store_products SET specifications_json = ? WHERE slug = ?`).bind(JSON.stringify(product.specifications), product.slug));

    // Retain existing variant records for historical orders.
    // Variants omitted from the save request become inactive.

    statements.push(db.prepare(`
        UPDATE store_product_variants
        SET active = 0,
            updated_at = ?
        WHERE product_id = (
            SELECT id FROM store_products WHERE slug = ?
        )
    `).bind(now, product.slug));

    for (const variant of product.variants) {
        statements.push(db.prepare(`
            INSERT INTO store_product_variants (
                product_id,
                sku,
                size_label,
                width_cm,
                height_cm,
                depth_cm,
                weight_grams,
                price_subunit,
                pack_quantity,
                stock_quantity,
                fulfilment_type,
                lead_time_days,
                active,
                created_at,
                updated_at
            )
            VALUES (
                (SELECT id FROM store_products WHERE slug = ?),
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
            ON CONFLICT(product_id, size_label)
            DO UPDATE SET
                sku = excluded.sku,
                width_cm = excluded.width_cm,
                height_cm = excluded.height_cm,
                depth_cm = excluded.depth_cm,
                weight_grams = excluded.weight_grams,
                price_subunit = excluded.price_subunit,
                pack_quantity = excluded.pack_quantity,
                stock_quantity = CASE WHEN store_product_variants.stock_quantity = ? THEN excluded.stock_quantity ELSE NULL END,
                fulfilment_type = excluded.fulfilment_type,
                lead_time_days = excluded.lead_time_days,
                active = excluded.active,
                updated_at = excluded.updated_at
        `).bind(
            product.slug,
            variant.sku,
            variant.size_label,
            variant.width_cm,
            variant.height_cm,
            variant.depth_cm,
            variant.weight_grams,
            variant.price_subunit,
            variant.pack_quantity,
            variant.stock_quantity,
            variant.fulfilment_type,
            variant.lead_time_days,
            variant.active,
            now,
            now,
            variant.expected_stock_quantity
        ));
        if (variant.internal_dimensions !== null) statements.push(db.prepare(`UPDATE store_product_variants SET internal_dimensions = ? WHERE product_id = (SELECT id FROM store_products WHERE slug = ?) AND size_label = ?`).bind(variant.internal_dimensions, product.slug, variant.size_label));
    }

    try {
        await db.batch(statements);
    } catch (error) {
        const message = String(error.message || "");

        if (message.includes("Cannot change pack quantity")) throw new StoreError("Cannot change pack quantity with outstanding orders or reservations.", 409);
        if (message.includes("UNIQUE constraint failed")) {
            throw new StoreError(
                "The product slug or SKU already exists.",
                409
            );
        }

        if (message.includes("CHECK constraint failed") || message.includes("NOT NULL constraint failed")) {
            throw new StoreError(
                "Stock changed or is below reserved quantity. Refresh the product and retry.",
                409
            );
        }

        throw error;
    }

    return getProduct(db, product.slug, true);
}


const MAX_CART_ITEMS = 20;
const MAX_ITEM_QUANTITY = 100;

function validateCheckout(data) {
    const customer = data.customer || {};

    const name = clean(customer.name);
    const email = clean(customer.email).toLowerCase();
    const phone = clean(customer.phone);

    if (!name || name.length > 200) {
        throw new StoreError("Enter your full name.");
    }

    if (
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        throw new StoreError("Enter a valid email address.");
    }

    if (
        !/^[+\d\s()-]{7,25}$/.test(phone) ||
        phone.replace(/\D/g, "").length < 7
    ) {
        throw new StoreError("Enter a valid phone number.");
    }

    const deliveryMethod = clean(data.delivery_method);

    if (!["delivery", "pickup"].includes(deliveryMethod)) {
        throw new StoreError("Select a delivery method.");
    }

    const address = clean(data.delivery_address);
    const city = clean(data.delivery_city);
    const state = clean(data.delivery_state);

    if (
        deliveryMethod === "delivery" &&
        (!address || !city || !state)
    ) {
        throw new StoreError(
            "Complete your delivery address."
        );
    }

    const areaId = deliveryMethod === 'delivery' ? integer(data.shipping_area_id, 'delivery area', 1) : null;
    const expectedFee = deliveryMethod === 'delivery' ? integer(data.shipping_fee_subunit, 'shipping fee', 0) : 0;

    // Transfer remains unavailable until the verification lifecycle is installed.
    if (data.payment_method && data.payment_method !== 'paystack') throw new StoreError('Payment method unavailable.', 409);
    const billing = data.billing_address;
    let billingJson = null;
    if (billing != null) {
        if (typeof billing !== 'object' || Array.isArray(billing)) throw new StoreError('Invalid billing address.');
        const fields = Object.fromEntries(['name','address','city','state'].map(k => [k, clean(billing[k])]));
        if (Object.values(fields).some(v => !v || v.length > 250)) throw new StoreError('Complete your billing address.');
        billingJson = JSON.stringify({...fields, country:'Nigeria'});
    }
    const checkoutKey = clean(data.checkout_key);

    if (!/^[a-zA-Z0-9_-]{20,100}$/.test(checkoutKey)) {
        throw new StoreError("Invalid checkout session.");
    }

    if (
        !Array.isArray(data.items) ||
        !data.items.length ||
        data.items.length > MAX_CART_ITEMS
    ) {
        throw new StoreError("Invalid shopping cart.");
    }

    const grouped = new Map();

    for (const item of data.items) {
        const variantId = integer(
            item.variant_id,
            "product variant",
            1
        );

        const quantity = integer(
            item.quantity,
            "quantity",
            1
        );

        const total = (grouped.get(variantId) || 0) + quantity;

        if (total > MAX_ITEM_QUANTITY) {
            throw new StoreError(
                `Maximum quantity is ${MAX_ITEM_QUANTITY} per size.`
            );
        }

        grouped.set(variantId, total);
    }

    return {
        billing_address_json: billingJson,
        checkout_key: checkoutKey,
        customer_name: name,
        customer_email: email,
        customer_phone: phone,

        delivery_method: deliveryMethod,
        delivery_address:
            deliveryMethod === "delivery"
                ? address.slice(0, 1000)
                : null,

        delivery_city:
            deliveryMethod === "delivery"
                ? city.slice(0, 100)
                : null,

        delivery_state:
            deliveryMethod === "delivery"
                ? state.slice(0, 100)
                : null,

        shipping_area_id: areaId,
        shipping_fee_subunit: expectedFee,
        customer_note: clean(data.customer_note).slice(0, 1000),

        items: Array.from(grouped, ([variant_id, quantity]) => ({
            variant_id,
            quantity
        }))
    };
}

function generateStoreOrderReference() {
    const date = new Date()
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, "");

    const suffix = crypto.randomUUID()
        .replace(/-/g, "")
        .slice(0, 12)
        .toUpperCase();

    return `LXS-${date}-${suffix}`;
}

function generateStorePublicToken() {
    return crypto.randomUUID().replace(/-/g, "") +
        crypto.randomUUID().replace(/-/g, "");
}

async function priceStoreCart(db, items) {
    const placeholders = items.map(() => "?").join(",");

    const result = await db.prepare(`
        SELECT
            v.id AS variant_id,
            v.product_id,
            v.sku,
            v.size_label,
            v.price_subunit,
            v.pack_quantity,
            v.stock_quantity,
            v.reserved_quantity,
            v.fulfilment_type,
            v.lead_time_days,
            p.name AS product_name,
            p.images_json
        FROM store_product_variants v
        INNER JOIN store_products p
            ON p.id = v.product_id
        WHERE v.id IN (${placeholders})
          AND v.active = 1
          AND p.status = 'active'
    `).bind(
        ...items.map(item => item.variant_id)
    ).all();

    const variants = new Map(
        (result.results || []).map(row => [
            row.variant_id,
            row
        ])
    );

    let subtotal = 0;

    const pricedItems = items.map(item => {
        const variant = variants.get(item.variant_id);

        if (!variant) {
            throw new StoreError(
                "A product in your cart is no longer available.",
                409
            );
        }

        const available =
            variant.stock_quantity - variant.reserved_quantity;

        if (
            variant.fulfilment_type === "in_stock" &&
            available < item.quantity
        ) {
            throw new StoreError(
                `Insufficient stock for ${variant.product_name} (${variant.size_label}).`,
                409
            );
        }

        const lineTotal =
            variant.price_subunit * item.quantity;

        subtotal += lineTotal;

        if (
            !Number.isSafeInteger(lineTotal) ||
            !Number.isSafeInteger(subtotal)
        ) {
            throw new StoreError("Invalid order total.");
        }

        return {
            ...variant,
            quantity: item.quantity,
            image_url: parseImages(variant.images_json)[0] || null,
            line_total_subunit: lineTotal
        };
    });

    return {
        items: pricedItems,
        subtotal_subunit: subtotal,
        delivery_fee_subunit: 0,
        total_subunit: subtotal
    };
}


async function createStoreOrder(db, data) {
    const checkout = validateCheckout(data);

    const existing = await db.prepare(`
        SELECT id
        FROM store_orders
        WHERE checkout_key = ?
    `).bind(checkout.checkout_key).first();

    if (existing) {
        throw new StoreError(
            "This checkout already exists. Resume your existing order.",
            409
        );
    }

    const cart = await priceStoreCart(db, checkout.items);

    if (checkout.delivery_method === 'delivery') {
        const area = await db.prepare(`SELECT a.*, s.name AS state_name FROM store_shipping_areas a JOIN store_shipping_states s ON s.id=a.state_id WHERE a.id=? AND a.active=1`).bind(checkout.shipping_area_id).first();
        if (!area || area.fee_subunit === null || area.name !== checkout.delivery_city || area.state_name !== checkout.delivery_state || area.fee_subunit !== checkout.shipping_fee_subunit) throw new StoreError('Delivery rate unavailable or changed. Refresh checkout and review your total.', 409);
        cart.delivery_fee_subunit = area.fee_subunit;
        cart.total_subunit = cart.subtotal_subunit + area.fee_subunit;
    }
    const reference = generateStoreOrderReference();
    const publicToken = generateStorePublicToken();

    const now = new Date().toISOString();

    const expiresAt = new Date(
        Date.now() + 30 * 60 * 1000
    ).toISOString();

    const hasStockItems = cart.items.some(
        item => item.fulfilment_type === "in_stock"
    );

    const statements = [];

    statements.push(db.prepare(`
        INSERT INTO store_orders (
            order_reference,
            public_token,
            checkout_key,
            customer_name,
            customer_email,
            customer_phone,
            delivery_method,
            delivery_address,
            delivery_city,
            delivery_state,
            customer_note,
            billing_address_json,
            currency,
            subtotal_subunit,
            delivery_fee_subunit,
            total_subunit,
            payment_status,
            fulfilment_status,
            stock_status,
            reservation_expires_at,
            created_at,
            updated_at
        )
        VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            'NGN', ?, ?, ?,
            'unpaid', 'pending', ?, ?, ?, ?
        )
    `).bind(
        reference,
        publicToken,
        checkout.checkout_key,
        checkout.customer_name,
        checkout.customer_email,
        checkout.customer_phone,
        checkout.delivery_method,
        checkout.delivery_address,
        checkout.delivery_city,
        checkout.delivery_state,
        checkout.customer_note,
        checkout.billing_address_json,
        cart.subtotal_subunit,
        cart.delivery_fee_subunit,
        cart.total_subunit,
        hasStockItems ? "reserved" : "none",
        hasStockItems ? expiresAt : null,
        now,
        now
    ));

    for (const item of cart.items) {
        // A missing or changed variant causes the NOT NULL
        // constraint on product_id to fail, rolling back the batch.

        statements.push(db.prepare(`
            INSERT INTO store_order_items (
                order_id,
                product_id,
                variant_id,
                product_name,
                sku,
                size_label,
                image_url,
                fulfilment_type,
                lead_time_days,
                quantity,
                pack_quantity,
                unit_price_subunit,
                line_total_subunit,
                created_at
            )
            VALUES (
                (
                    SELECT id
                    FROM store_orders
                    WHERE order_reference = ?
                ),
                (
                    SELECT v.product_id
                    FROM store_product_variants v
                    INNER JOIN store_products p
                        ON p.id = v.product_id
                    WHERE v.id = ?
                      AND v.active = 1
                      AND p.status = 'active'
                      AND v.price_subunit = ?
                      AND v.pack_quantity = ?
                      AND v.fulfilment_type = ?
                      AND v.sku = ?
                      AND v.lead_time_days = ?
                ),
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
        `).bind(
            reference,
            item.variant_id,
            item.price_subunit,
            item.pack_quantity,
            item.fulfilment_type,
            item.sku,
            item.lead_time_days,
            item.variant_id,
            item.product_name,
            item.sku,
            item.size_label,
            item.image_url,
            item.fulfilment_type,
            item.lead_time_days,
            item.quantity,
            item.pack_quantity,
            item.price_subunit,
            item.line_total_subunit,
            now
        ));

        if (item.fulfilment_type === "in_stock") {
            statements.push(db.prepare(`
                UPDATE store_product_variants
                SET reserved_quantity = reserved_quantity + ?,
                    updated_at = ?
                WHERE id = ?
            `).bind(
                item.quantity,
                now,
                item.variant_id
            ));
        }
    }

    try {
        await db.batch(statements);
    } catch (error) {
        const message = String(error.message || "");

        if (
            message.includes("CHECK constraint failed") ||
            message.includes("NOT NULL constraint failed")
        ) {
            throw new StoreError(
                "Product availability or pricing has changed. Refresh your cart.",
                409
            );
        }

        if (message.includes("UNIQUE constraint failed")) {
            throw new StoreError(
                "This checkout already exists.",
                409
            );
        }

        throw error;
    }

    return db.prepare(`
        SELECT *
        FROM store_orders
        WHERE order_reference = ?
    `).bind(reference).first();
}


// Retail payment lifecycle. Uses the existing store.js helpers.
async function storeOrderDetail(db, token) {
    const order = await db.prepare(`SELECT id, order_reference, payment_status,
        fulfilment_status, delivery_method, subtotal_subunit, delivery_fee_subunit,
        total_subunit, currency, paid_at, created_at
        FROM store_orders WHERE public_token = ?`).bind(token).first();
    if (!order) throw new StoreError('Order not found.', 404);
    const items = await db.prepare(`SELECT product_name, sku, size_label, image_url,
        quantity, pack_quantity, unit_price_subunit, line_total_subunit, lead_time_days
        FROM store_order_items WHERE order_id = ?`).bind(order.id).all();
    return {...order, items: items.results || []};
}

async function startStoreCheckout(env, data, paystackRequest) {
    const db = env.DB;
    const input = validateCheckout(data);
    let order = await db.prepare('SELECT * FROM store_orders WHERE checkout_key = ?')
        .bind(input.checkout_key).first();
    if (!order) {
        try { order = await createStoreOrder(db, data); }
        catch (error) {
            order = await db.prepare('SELECT * FROM store_orders WHERE checkout_key = ?')
                .bind(input.checkout_key).first();
            if (!order) throw error;
        }
    }
    const items = await db.prepare('SELECT variant_id, quantity FROM store_order_items WHERE order_id = ?')
        .bind(order.id).all();
    const canonical = rows => JSON.stringify(rows.map(x => [x.variant_id, x.quantity]).sort((a,b) => a[0]-b[0]));
    if (order.delivery_fee_subunit !== input.shipping_fee_subunit || canonical(items.results || []) !== canonical(input.items) ||
        ['customer_name','customer_email','customer_phone','delivery_method','delivery_address','delivery_city','delivery_state','customer_note','billing_address_json']
            .some(key => (order[key] ?? '') !== (input[key] ?? ''))) {
        throw new StoreError('Checkout details changed. Start a new checkout.', 409);
    }
    const result = {order_reference: order.order_reference, public_token: order.public_token,
        total_subunit: order.total_subunit};
    if (order.payment_status === 'paid') return {...result, payment_status: 'paid'};
    if (order.fulfilment_status === 'cancelled' || order.stock_status === 'released' ||
        order.payment_status === 'manual_review' || order.payment_status === 'failed' ||
        Date.now() - Date.parse(order.created_at) >= 30*60*1000) {
        throw new StoreError('Checkout expired or unavailable. Check your previous payment before starting again.', 409);
    }
    const reference = `LXS-STORE-${order.order_reference}`;
    const now = new Date().toISOString();
    const claim = await db.prepare(`INSERT INTO store_payments
        (order_id, provider_reference, amount_subunit, currency, status, created_at, updated_at)
        SELECT id, ?, total_subunit, currency, 'initializing', ?, ? FROM store_orders
        WHERE id = ? AND payment_status = 'unpaid' AND fulfilment_status = 'pending'
        AND stock_status IN ('none','reserved') AND created_at > ?
        ON CONFLICT(provider_reference) DO NOTHING`)
        .bind(reference, now, now, order.id, new Date(Date.now()-1800000).toISOString()).run();
    if (!claim.meta.changes) {
        const payment = await db.prepare('SELECT * FROM store_payments WHERE provider_reference = ?').bind(reference).first();
        if (payment?.status === 'initialized' && payment.authorization_url &&
            new URL(payment.authorization_url).origin === 'https://checkout.paystack.com') {
            return {...result, payment_status:'pending', authorization_url:payment.authorization_url};
        }
        return {...result, payment_status:'pending', message:'Payment is being checked. Do not pay again.'};
    }
    const callback = `${env.PUBLIC_SITE_URL.replace(/\/$/, '')}/store/confirmation/?token=${encodeURIComponent(order.public_token)}`;
    try {
        const response = await paystackRequest(env, '/transaction/initialize', {method:'POST', body:{
            email:order.customer_email, amount:String(order.total_subunit), currency:'NGN', reference,
            callback_url:callback, metadata:JSON.stringify({source:'luxsome_store', order_reference:order.order_reference})
        }});
        const payment = response.data;
        if (payment?.reference !== reference || !payment.access_code ||
            new URL(payment.authorization_url).origin !== 'https://checkout.paystack.com') throw new Error('Invalid Paystack checkout response');
        const saved = await db.prepare(`UPDATE store_payments SET status='initialized', authorization_url=?, access_code=?, updated_at=?
            WHERE provider_reference=? AND status='initializing' AND EXISTS(SELECT 1 FROM store_orders
            WHERE id=store_payments.order_id AND fulfilment_status='pending' AND stock_status IN ('none','reserved'))`)
            .bind(payment.authorization_url,payment.access_code,new Date().toISOString(),reference).run();
        if (!saved.meta.changes) return {...result,payment_status:'pending'};
        return {...result,payment_status:'pending',authorization_url:payment.authorization_url};
    } catch(error) {
        console.error('Store initialization uncertain', reference, error);
        return {...result,payment_status:'pending',message:'Payment initialization could not be confirmed. Do not pay again yet.'};
    }
}

export async function verifyStorePayment(env, reference, paystackRequest) {
    const db=env.DB;
    const payment=await db.prepare('SELECT * FROM store_payments WHERE provider_reference=?').bind(reference).first();
    if (!payment) throw new StoreError('Payment not found.',404);
    const response=await paystackRequest(env, `/transaction/verify/${encodeURIComponent(reference)}`);
    const verified=response.data || {};
    const now=new Date().toISOString();
    if (verified.status !== 'success') {
        if (verified.status === 'reversed') {
            await db.batch([
                db.prepare("UPDATE store_payments SET status='manual_review',review_reason='Provider reported reversal',updated_at=? WHERE id=?").bind(now,payment.id),
                db.prepare("UPDATE store_orders SET payment_status='manual_review',updated_at=? WHERE id=?").bind(now,payment.order_id)
            ]);
        }
        return;
    }
    const valid=verified.reference===reference && verified.currency===payment.currency &&
        Number.isSafeInteger(verified.amount) && verified.amount===payment.amount_subunit;
    const eligible=`EXISTS (SELECT 1 FROM store_orders o JOIN store_payments p ON p.order_id=o.id
        WHERE o.id=? AND p.id=? AND o.payment_status IN ('unpaid','pending')
        AND o.fulfilment_status='pending' AND o.stock_status IN ('reserved','none')
        AND o.total_subunit=p.amount_subunit AND p.status IN ('initializing','initialized','pending','ongoing','processing','queued'))`;
    const statements=[];
    if (valid) {
        statements.push(db.prepare(`UPDATE store_product_variants SET
            stock_quantity=stock_quantity-(SELECT quantity FROM store_order_items WHERE order_id=? AND variant_id=store_product_variants.id),
            reserved_quantity=reserved_quantity-(SELECT quantity FROM store_order_items WHERE order_id=? AND variant_id=store_product_variants.id), updated_at=?
            WHERE id IN (SELECT variant_id FROM store_order_items WHERE order_id=? AND fulfilment_type='in_stock')
            AND ${eligible} AND EXISTS(SELECT 1 FROM store_orders WHERE id=? AND stock_status='reserved')`)
            .bind(payment.order_id,payment.order_id,now,payment.order_id,payment.order_id,payment.id,payment.order_id));
        statements.push(db.prepare(`UPDATE store_orders SET payment_status='paid',stock_status=CASE WHEN stock_status='reserved' THEN 'committed' ELSE stock_status END,
            paid_at=?,updated_at=? WHERE id=? AND ${eligible}`).bind(verified.paid_at || now,now,payment.order_id,payment.order_id,payment.id));
    }
    statements.push(db.prepare(`UPDATE store_payments SET status=CASE WHEN ?=1 AND EXISTS(SELECT 1 FROM store_orders WHERE id=? AND payment_status='paid') THEN 'success' ELSE 'manual_review' END,
        review_reason=CASE WHEN ?=1 AND EXISTS(SELECT 1 FROM store_orders WHERE id=? AND payment_status='paid') THEN NULL ELSE 'Payment mismatch or expired checkout' END,
        provider_transaction_id=?,channel=?,provider_payload_json=?,paid_at=?,verified_at=?,updated_at=?
        WHERE id=? AND status NOT IN ('success','manual_review')`)
        .bind(valid?1:0,payment.order_id,valid?1:0,payment.order_id,String(verified.id??''),verified.channel||null,JSON.stringify(verified),verified.paid_at||now,now,now,payment.id));
    statements.push(db.prepare(`UPDATE store_orders SET payment_status='manual_review',updated_at=? WHERE id=?
        AND EXISTS(SELECT 1 FROM store_payments WHERE id=? AND status='manual_review') AND payment_status<>'paid'`).bind(now,payment.order_id,payment.id));
    await db.batch(statements);
    await ensureReceipt(db,payment.order_id);
}

async function expireStoreOrder(db,id) {
    const now=new Date().toISOString(), cutoff=new Date(Date.now()-1800000).toISOString();
    const guard="EXISTS(SELECT 1 FROM store_orders WHERE id=? AND created_at<=? AND payment_status IN ('unpaid','pending','failed') AND fulfilment_status='pending' AND stock_status='reserved')";
    await db.batch([
        db.prepare(`UPDATE store_product_variants SET reserved_quantity=reserved_quantity-(SELECT quantity FROM store_order_items WHERE order_id=? AND variant_id=store_product_variants.id),updated_at=?
            WHERE id IN(SELECT variant_id FROM store_order_items WHERE order_id=? AND fulfilment_type='in_stock') AND ${guard}`).bind(id,now,id,id,cutoff),
        db.prepare(`UPDATE store_orders SET stock_status=CASE WHEN stock_status='reserved' THEN 'released' ELSE stock_status END,
            payment_status='failed',fulfilment_status='cancelled',updated_at=? WHERE id=? AND created_at<=?
            AND payment_status IN ('unpaid','pending','failed') AND fulfilment_status='pending'`).bind(now,id,cutoff)
    ]);
}

async function sendStoreConfirmation(env,order,resend=false) {
    const receipt=await ensureReceipt(env.DB,order.id);
    if(!receipt || order.payment_status!=='paid') throw new StoreError('Verified payment required.',409);
    const link=`${env.PUBLIC_SITE_URL.replace(/\/$/,'')}/store/confirmation/?token=${encodeURIComponent(order.public_token)}`;
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json',
        'Idempotency-Key':`luxsome-${env.ENVIRONMENT}-store-${order.order_reference}-${resend?crypto.randomUUID():"receipt-v1"}`},signal:AbortSignal.timeout(15000),body:JSON.stringify({
        attachments:[{filename:receipt.receipt_number+".pdf",content:receiptPdf(receipt)}],from:env.FROM_EMAIL,to:[order.customer_email],subject:`Order confirmed | ${order.order_reference}`,
        text:`Thank you for shopping with Luxsome Packaging. Your payment of NGN ${(order.total_subunit/100).toFixed(2)} has been confirmed.\nOrder: ${order.order_reference}\n${order.delivery_method==='delivery'?'Your delivery fee is included in your order total.':'We will contact you when your order is ready for pickup.'}\nView your order: ${link}`
    })});
    if(!response.ok) throw new Error(`Order email failed: ${response.status}`);
    await env.DB.prepare('UPDATE store_receipts SET email_sent_at=? WHERE order_id=?').bind(new Date().toISOString(),order.id).run();
    await env.DB.prepare('UPDATE store_orders SET confirmation_sent_at=? WHERE id=? AND confirmation_sent_at IS NULL').bind(new Date().toISOString(),order.id).run();
}

export async function processStoreMaintenance(env,paystackRequest) {
    const db=env.DB;
    const expired=await db.prepare(`SELECT id FROM store_orders WHERE created_at<=? AND fulfilment_status='pending' AND payment_status IN ('unpaid','pending','failed') LIMIT 30`).bind(new Date(Date.now()-1800000).toISOString()).all();
    const pending=await db.prepare(`SELECT provider_reference FROM store_payments WHERE status IN ('initializing','initialized','pending','ongoing','processing','queued') AND updated_at<=? ORDER BY updated_at LIMIT 10`).bind(new Date(Date.now()-300000).toISOString()).all();
    for(const payment of pending.results||[]) {
        await db.prepare('UPDATE store_payments SET updated_at=? WHERE provider_reference=?').bind(new Date().toISOString(),payment.provider_reference).run();
        try {await verifyStorePayment(env,payment.provider_reference,paystackRequest);} catch(error){console.error('Store reconciliation',payment.provider_reference,error);}
    }
    for(const order of expired.results||[]) await expireStoreOrder(db,order.id);
    const emails=await db.prepare("SELECT * FROM store_orders WHERE payment_status='paid' AND confirmation_sent_at IS NULL ORDER BY id LIMIT 10").all();
    for(const order of emails.results||[]) {try{await sendStoreConfirmation(env,order);}catch(error){console.error('Store email',order.order_reference,error);}}
}

// ==========================================
// STORE ROUTER
// ==========================================

export async function handleStoreRequest(
    request,
    env,
    url,
    helpers
) {
    const {
        jsonResponse,
        isAdminAuthorised,
        isAllowedOrigin,
        paystackRequest
    } = helpers;

    const respond = (data, status = 200) =>
        jsonResponse(data, status, request, env);

    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method;

    if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
        return respond({
            success: false,
            message: "Origin not allowed."
        }, 403);
    }

    const admin = path.startsWith("/admin/store/");

    if (admin && !isAdminAuthorised(request, env)) {
        return respond({
            success: false,
            message: "Unauthorised."
        }, 401);
    }

    try {
        if (path === '/admin/store/bank-settings' && method === 'GET') {
            const settings = await env.DB.prepare('SELECT bank_name, account_name, account_number FROM store_bank_settings WHERE id=1').first();
            return respond({success:true,settings:settings || null,transfer_available:false});
        }
        if (path === '/admin/store/bank-settings' && method === 'POST') {
            const d = await request.json().catch(()=>null);
            if (!d || typeof d.bank_name !== 'string' || typeof d.account_name !== 'string' || typeof d.account_number !== 'string') throw new StoreError('Invalid bank details.');
            const bank=clean(d.bank_name), name=clean(d.account_name), number=clean(d.account_number);
            if (!bank || bank.length>120 || !name || name.length>160 || !/^\d{10}$/.test(number)) throw new StoreError('Enter a bank name, account name and 10-digit account number.');
            await env.DB.prepare(`INSERT INTO store_bank_settings(id,bank_name,account_name,account_number,updated_at) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET bank_name=excluded.bank_name,account_name=excluded.account_name,account_number=excluded.account_number,updated_at=excluded.updated_at`).bind(bank,name,number,new Date().toISOString()).run();
            return respond({success:true,transfer_available:false});
        }
        if (method === 'GET' && [ '/admin/store/shipping', '/public/store/shipping' ].includes(path)) {
            const states = (await env.DB.prepare('SELECT * FROM store_shipping_states ORDER BY name').all()).results;
            const areas = (await env.DB.prepare('SELECT * FROM store_shipping_areas '+(admin?'':'WHERE active=1 ')+'ORDER BY name').all()).results;
            return respond({success:true,states,areas});
        }
        if (method === 'POST' && path === '/admin/store/shipping') {
            const d = await request.json().catch(()=>null);
            if (!d || typeof d !== 'object') throw new StoreError('Invalid shipping data.');
            const state = integer(d.state_id,'state',1);
            if (!await env.DB.prepare('SELECT id FROM store_shipping_states WHERE id=?').bind(state).first()) throw new StoreError('Unknown state.');
            const fee = d.fee_subunit === null ? null : integer(d.fee_subunit,'fee');
            const eta = clean(d.eta);
            if (eta.length>120 || typeof d.active !== 'boolean') throw new StoreError('Invalid shipping settings.');
            if (d.bulk === true) {
                await env.DB.prepare('UPDATE store_shipping_areas SET fee_subunit=?,eta=? WHERE state_id=? AND active=1').bind(fee,eta,state).run();
            } else {
                const name = clean(d.name);
                if (!name || name.length>100) throw new StoreError('Invalid area name.');
                if (d.id) {
                    const result=await env.DB.prepare('UPDATE store_shipping_areas SET name=?,fee_subunit=?,eta=?,active=? WHERE id=? AND state_id=?').bind(name,fee,eta,Number(d.active),integer(d.id,'area',1),state).run();
                    if (!result.meta.changes) throw new StoreError('Area not found.',404);
                } else {
                    await env.DB.prepare('INSERT INTO store_shipping_areas(state_id,name,fee_subunit,eta,active) VALUES(?,?,?,?,?)').bind(state,name,fee,eta,Number(d.active)).run();
                }
            }
            return respond({success:true});
        }

        if (
            method === "GET" &&
            path === "/public/store/products"
        ) {
            return respond({
                success: true,
                products: await listProducts(env.DB)
            });
        }

        if (
            method === "GET" &&
            path.startsWith("/public/store/products/")
        ) {
            const slug = path.split("/").pop();

            return respond({
                success: true,
                product: await getProduct(env.DB, slug)
            });
        }

        if (
            method === "GET" &&
            path === "/admin/store/products"
        ) {
            return respond({
                success: true,
                products: await listProducts(env.DB, true)
            });
        }

        if (
            method === "POST" &&
            path === "/admin/store/products"
        ) {
            const data = await request.json().catch(() => null);

            if (!data || typeof data !== "object" || Array.isArray(data)) {
                throw new StoreError("Invalid product data.");
            }

            const product = await saveProduct(env.DB, data);

            return respond({
                success: true,
                product
            }, data.id ? 200 : 201);
        }

        if (method === "POST" && path === "/public/store/checkout") {
            const data = await request.json().catch(() => null);
            if (!data || typeof data !== "object" || Array.isArray(data)) throw new StoreError("Invalid checkout.");
            return respond({success:true, ...await startStoreCheckout(env,data,paystackRequest)});
        }
        const publicReceipt=path.match(/^\/public\/store\/orders\/([a-f0-9]{64})\/receipt$/);
        const adminReceipt=path.match(/^\/admin\/store\/orders\/(\d+)\/receipt(\/resend)?$/);
        if ((publicReceipt && method==='GET') || (adminReceipt && ((!adminReceipt[2] && method==='GET') || (adminReceipt[2] && method==='POST')))) {
            const o=publicReceipt?await env.DB.prepare('SELECT * FROM store_orders WHERE public_token=?').bind(publicReceipt[1]).first():await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(Number(adminReceipt[1])).first();
            if(!o || o.payment_status!=='paid') throw new StoreError('Paid order not found.',404);
            const r=await ensureReceipt(env.DB,o.id);if(!r)throw new StoreError('Receipt unavailable.',409);
            if(adminReceipt?.[2]){await sendStoreConfirmation(env,o,true);return respond({success:true});}
            const response=respond({success:true,receipt_number:r.receipt_number,issued_at:r.issued_at,pdf_base64:receiptPdf(r)});response.headers.set('Cache-Control','no-store');return response;
        }
        const orderMatch = path.match(/^\/public\/store\/orders\/([a-f0-9]{64})$/);
        if (method === "GET" && orderMatch) {
            return respond({success:true,order:await storeOrderDetail(env.DB,orderMatch[1])});
        }
        if (method === "POST" && path === "/public/store/payment/verify") {
            const data=await request.json().catch(()=>null);
            const token=clean(data?.token);
            const order=await storeOrderDetail(env.DB,token);
            const payment=await env.DB.prepare("SELECT provider_reference FROM store_payments WHERE order_id=? ORDER BY id DESC LIMIT 1").bind(order.id).first();
            if(payment) await verifyStorePayment(env,payment.provider_reference,paystackRequest);
            return respond({success:true,order:await storeOrderDetail(env.DB,token)});
        }
        if (method === "GET" && path === "/admin/store/orders") {
            const orders=await env.DB.prepare("SELECT o.*,r.receipt_number,r.issued_at AS receipt_issued_at,r.email_sent_at AS receipt_email_sent_at FROM store_orders o LEFT JOIN store_receipts r ON r.order_id=o.id ORDER BY o.id DESC LIMIT 100").all();
            const items=await env.DB.prepare("SELECT * FROM store_order_items WHERE order_id IN (SELECT id FROM store_orders ORDER BY id DESC LIMIT 100)").all();
            const payments=await env.DB.prepare("SELECT order_id,provider_reference,status,review_reason FROM store_payments WHERE order_id IN (SELECT id FROM store_orders ORDER BY id DESC LIMIT 100)").all();
            return respond({success:true,orders:(orders.results||[]).map(o=>({...o,items:(items.results||[]).filter(i=>i.order_id===o.id),payments:(payments.results||[]).filter(p=>p.order_id===o.id)}))});
        }
        const adminOrder=path.match(/^\/admin\/store\/orders\/(\d+)$/);
        if(method === "PATCH" && adminOrder) {
            const data=await request.json().catch(()=>null);
            const status=clean(data?.fulfilment_status);
            if(!["processing","ready","dispatched","completed"].includes(status)) throw new StoreError("Invalid fulfilment status.");
            const now=new Date().toISOString();
            const result=await env.DB.prepare("UPDATE store_orders SET fulfilment_status=?,updated_at=?,completed_at=CASE WHEN ?='completed' THEN COALESCE(completed_at,?) ELSE NULL END WHERE id=? AND payment_status='paid' AND fulfilment_status<>'cancelled'").bind(status,now,status,now,Number(adminOrder[1])).run();
            if(!result.meta.changes) throw new StoreError("Only paid orders can be fulfilled.",409);
            return respond({success:true});
        }

        return respond({
            success: false,
            message: "Store endpoint not found."
        }, 404);

    } catch (error) {
        if (error instanceof StoreError) {
            return respond({
                success: false,
                message: error.message
            }, error.status);
        }

        console.error("Store request failed", error);

        return respond({
            success: false,
            message: "Unable to process store request."
        }, 500);
    }
}