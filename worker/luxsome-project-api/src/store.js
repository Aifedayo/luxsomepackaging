
const COLLECTIONS = {
    gift_boxes: ["band", "center_sleeve"],
    gift_bags: ["blank", "brown_paper"]
};

const SIZES = {
    gift_boxes: {
        medium: [25, 8, 20],
        large: [30, 9, 25]
    },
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

function parseImages(value) {
    try {
        const images = JSON.parse(value || "[]");
        return Array.isArray(images) ? images : [];
    } catch {
        return [];
    }
}

function normalizeProduct(product, variants, admin = false) {
    const { images_json, ...data } = product;

    return {
        ...data,
        images: parseImages(images_json),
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

function validateProduct(data) {
    const name = clean(data.name);
    const slug = slugify(data.slug || name);
    const category = clean(data.category);
    const collection = clean(data.collection);
    const status = clean(data.status || "draft");

    if (!name || !slug || name.length > 200 || slug.length > 200) {
        throw new StoreError("A valid product name is required.");
    }

    if (!COLLECTIONS[category]?.includes(collection)) {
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
        data.variants.length === 0 ||
        data.variants.length > 2
    ) {
        throw new StoreError("Provide one or two size variants.");
    }

    const seenSizes = new Set();
    const seenSkus = new Set();

    const variants = data.variants.map(variant => {
        const size = clean(variant.size_label).toLowerCase();
        const dimensions = SIZES[category]?.[size];

        if (!dimensions || seenSizes.has(size)) {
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

        return {
            sku,
            size_label: size,
            width_cm: dimensions[0],
            height_cm: dimensions[1],
            depth_cm: dimensions[2],
            weight_grams: integer(
                variant.weight_grams ?? 0,
                "weight"
            ),
            price_subunit: integer(
                variant.price_subunit,
                "price",
                1
            ),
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

    return {
        name,
        slug,
        category,
        collection,
        description: clean(data.description).slice(0, 5000),
        color: clean(data.color).slice(0, 100),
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
    const product = validateProduct(data);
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
                stock_quantity,
                fulfilment_type,
                lead_time_days,
                active,
                created_at,
                updated_at
            )
            VALUES (
                (SELECT id FROM store_products WHERE slug = ?),
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
            ON CONFLICT(product_id, size_label)
            DO UPDATE SET
                sku = excluded.sku,
                width_cm = excluded.width_cm,
                height_cm = excluded.height_cm,
                depth_cm = excluded.depth_cm,
                weight_grams = excluded.weight_grams,
                price_subunit = excluded.price_subunit,
                stock_quantity = excluded.stock_quantity,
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
            variant.stock_quantity,
            variant.fulfilment_type,
            variant.lead_time_days,
            variant.active,
            now,
            now
        ));
    }

    try {
        await db.batch(statements);
    } catch (error) {
        const message = String(error.message || "");

        if (message.includes("UNIQUE constraint failed")) {
            throw new StoreError(
                "The product slug or SKU already exists.",
                409
            );
        }

        if (message.includes("CHECK constraint failed")) {
            throw new StoreError(
                "Invalid stock update. Stock cannot be lower than reserved quantity.",
                409
            );
        }

        throw error;
    }

    return getProduct(db, product.slug, true);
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
        isAllowedOrigin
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
