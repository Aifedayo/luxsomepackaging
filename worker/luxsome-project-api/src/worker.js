const RESEND_BATCH_ENDPOINT = "https://api.resend.com/emails/batch";
const RESEND_EMAIL_ENDPOINT = "https://api.resend.com/emails";
const PAYSTACK_API_BASE = "https://api.paystack.co";
const PAYSTACK_WEBHOOK_PATH = "/webhooks/paystack";
const PROJECT_PATH = "/project";
const CONTACT_PATH = "/contact";
const QUOTATION_REQUEST_PATH = "/quotation-requests";
const SAMPLE_REQUEST_PATH = "/sample-requests";
const HEALTH_PATH = "/health";
const ADMIN_PATH = "/admin";
const ARTWORK_PATH = "/artwork";
const ARTWORK_SESSION_PATH = "/artwork/session";
const ARTWORK_UPLOAD_PREFIX = "/artwork/upload/incoming/";

import { handleStoreRequest, verifyStorePayment, processStoreMaintenance } from "./store.js";

export default {
    async fetch(request, env) {
        try {
            const url = new URL(request.url);

            if (request.method === "OPTIONS") {
                return handlePreflight(request, env);
            }

            if (
                url.pathname.startsWith("/public/store/") ||
                url.pathname.startsWith("/admin/store/")
            ) {
                return await handleStoreRequest(
                    request,
                    env,
                    url,
                    {
                        jsonResponse,
                        isAdminAuthorised,
                        isAllowedOrigin,
                        paystackRequest
                    }
                );
            }

            if (request.method === "GET" && url.pathname === HEALTH_PATH) {
                return jsonResponse(
                    {
                        success: true,
                        service: "Luxsome Project API",
                        status: "running"
                    },
                    200,
                    request,
                    env
                );
            }

            if (
                request.method === "POST" &&
                url.pathname === PAYSTACK_WEBHOOK_PATH
            ) {
                return await handlePaystackWebhook(request, env);
            }

            if (url.pathname === ARTWORK_SESSION_PATH ||
                url.pathname.startsWith(ARTWORK_UPLOAD_PREFIX)) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to upload artwork."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handleArtworkRequest(request, env, url);
            }

            if (url.pathname.startsWith("/public/quotations/")) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to access quotations."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handlePublicQuotationRequest(request, env, url);
            }

            if (url.pathname.startsWith("/public/invoices/")) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to access invoices."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handlePublicInvoiceRequest(request, env, url);
            }

            if (url.pathname.startsWith("/public/receipts/")) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to access receipts."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handlePublicReceiptRequest(request, env, url);
            }

            if (url.pathname.startsWith("/public/order-tracking/")) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to access order tracking."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handlePublicOrderTrackingRequest(
                    request,
                    env,
                    url
                );
            }

            if (url.pathname.startsWith(`${ADMIN_PATH}/`)) {
                if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                    return jsonResponse(
                        {
                            success: false,
                            message: "This website is not allowed to access the CRM."
                        },
                        403,
                        request,
                        env
                    );
                }

                return await handleAdminRequest(request, env, url);
            }

            const publicFormPaths = [
                PROJECT_PATH,
                CONTACT_PATH,
                QUOTATION_REQUEST_PATH,
                SAMPLE_REQUEST_PATH
            ];

            if (
                request.method !== "POST" ||
                !publicFormPaths.includes(url.pathname)
            ) {
                return jsonResponse(
                    {
                        success: false,
                        message: "Endpoint not found."
                    },
                    404,
                    request,
                    env
                );
            }

            if (!isAllowedOrigin(request.headers.get("Origin"), env)) {
                return jsonResponse(
                    {
                        success: false,
                        message: "This website is not allowed to submit forms."
                    },
                    403,
                    request,
                    env
                );
            }

            if (url.pathname === CONTACT_PATH) {
                return await handleContactSubmission(request, env);
            }

            if (url.pathname === QUOTATION_REQUEST_PATH) {
                return await handleWebsiteSalesRequest(
                    request,
                    env,
                    "quotation_request"
                );
            }

            if (url.pathname === SAMPLE_REQUEST_PATH) {
                return await handleWebsiteSalesRequest(
                    request,
                    env,
                    "sample_request"
                );
            }

            return await handleProjectSubmission(request, env);
        } catch (error) {
            console.error("Unhandled Worker request error", error);

            return jsonResponse(
                {
                    success: false,
                    message: "The API request could not be completed.",
                    error:
                        error instanceof Error
                            ? error.message
                            : "Unknown Worker error"
                },
                500,
                request,
                env
            );
        }
    },

    

async scheduled(controller, env, ctx) {
    if (controller.cron === "0 2 * * *") {
        ctx.waitUntil(
            expireCompletedClientPortals(env.DB)
        );

        ctx.waitUntil(
            runInventoryLowStockAlertScan(env)
        );
    }

    if (controller.cron === "*/5 * * * *") {
        ctx.waitUntil(processStoreMaintenance(env, paystackRequest).catch(error => console.error("Store maintenance failed", error)));
        if (
            text(env.PAYSTACK_RECEIPT_OUTBOX_ENABLED)
                .toLowerCase() === "true"
        ) {
            ctx.waitUntil(
                processPaystackReceiptOutbox(env)
                    .catch(error => {
                        console.error(
                            "Paystack receipt processing failed",
                            error
                        );
                    })
            );
        }

        if (
            text(env.PAYSTACK_RECONCILIATION_ENABLED)
                .toLowerCase() === "true"
        ) {
            ctx.waitUntil(
                processPaystackReconciliation(env)
                    .catch(error => {
                        console.error(
                            "Paystack reconciliation failed",
                            error
                        );
                    })
            );
        }
    }
}


};

async function handleAdminRequest(request, env, url) {
    try {
        assertAdminEnvironment(env);

        if (!isAdminAuthorised(request, env)) {
            return jsonResponse(
                {
                    success: false,
                    message: "Invalid or missing administrator token."
                },
                401,
                request,
                env
            );
        }

        if (request.method === "GET" && url.pathname === "/admin/stats") {
            return await handleAdminStats(request, env);
        }

        if (request.method === "GET" && url.pathname === "/admin/submissions") {
            return await handleAdminSubmissionList(request, env, url);
        }

        const artworkFileMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/artwork\/file$/
        );

        if (artworkFileMatch && request.method === "GET") {
            return await handleAdminArtworkFile(
                request,
                env,
                url,
                artworkFileMatch[1]
            );
        }

        const artworkListMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/artwork$/
        );

        if (artworkListMatch && request.method === "GET") {
            return await handleAdminArtworkList(
                request,
                env,
                artworkListMatch[1]
            );
        }

        const artworkReviewMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/artwork-review$/
        );

        if (artworkReviewMatch && request.method === "PATCH") {
            return await handleAdminArtworkReviewUpdate(
                request,
                env,
                artworkReviewMatch[1]
            );
        }

        const sampleReviewEmailMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/sample-review\/send-email$/
        );

        if (sampleReviewEmailMatch && request.method === "POST") {
            return await handleAdminSampleReviewEmail(
                request,
                env,
                sampleReviewEmailMatch[1]
            );
        }

        const sampleReviewMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/sample-review$/
        );

        if (sampleReviewMatch && request.method === "GET") {
            return await handleAdminSampleReviewGet(
                request,
                env,
                sampleReviewMatch[1]
            );
        }

        if (sampleReviewMatch && request.method === "PATCH") {
            return await handleAdminSampleReviewUpdate(
                request,
                env,
                sampleReviewMatch[1]
            );
        }

        const structureFileMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/structure-files\/file$/
        );

        if (structureFileMatch && request.method === "GET") {
            return await handleAdminStructureFile(
                request,
                env,
                url,
                structureFileMatch[1]
            );
        }

        const structureListMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/structure-files$/
        );

        if (structureListMatch && request.method === "GET") {
            return await handleAdminStructureList(
                request,
                env,
                structureListMatch[1]
            );
        }

        const structureReviewMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/structure-review$/
        );

        if (structureReviewMatch && request.method === "PATCH") {
            return await handleAdminStructureReviewUpdate(
                request,
                env,
                structureReviewMatch[1]
            );
        }

        const sampleAttachmentMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)\/sample-attachment$/
        );

        if (sampleAttachmentMatch && request.method === "GET") {
            return await handleAdminSampleAttachment(
                request,
                env,
                sampleAttachmentMatch[1]
            );
        }

        const detailMatch = url.pathname.match(
            /^\/admin\/submissions\/([A-Z0-9-]+)$/
        );

        const orderSchedulePreviewMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/schedule-preview$/
        );

        if (
            orderSchedulePreviewMatch &&
            request.method === "POST"
        ) {
            return await handleAdminProductionSchedulePreview(
                request,
                env,
                orderSchedulePreviewMatch[1]
            );
        }

        const orderScheduleGenerateMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/generate-schedule$/
        );
        
        if (
            orderScheduleGenerateMatch &&
            request.method === "POST"
        ) {
            return await handleAdminGenerateProductionSchedule(
                request,
                env,
                orderScheduleGenerateMatch[1]
            );
        }

        const fullOrderSchedulePreviewMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/full-schedule-preview$/
        );

        if (
            fullOrderSchedulePreviewMatch &&
            request.method === "POST"
        ) {
            return await handleAdminFullProductionSchedulePreview(
                request,
                env,
                fullOrderSchedulePreviewMatch[1]
            );
        }

        const fullOrderScheduleGenerateMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/generate-full-schedule$/
        );

        if (
            fullOrderScheduleGenerateMatch &&
            request.method === "POST"
        ) {
            return await handleAdminGenerateFullProductionSchedule(
                request,
                env,
                fullOrderScheduleGenerateMatch[1]
            );
        }

        if (detailMatch && request.method === "GET") {
            return await handleAdminSubmissionDetail(
                request,
                env,
                detailMatch[1]
            );
        }

        if (detailMatch && request.method === "PATCH") {
            return await handleAdminSubmissionUpdate(
                request,
                env,
                detailMatch[1]
            );
        }

        if (request.method === "GET" && url.pathname === "/admin/orders") {
            return await handleAdminOrderList(request, env, url);
        }

        const orderFromInvoiceMatch = url.pathname.match(
            /^\/admin\/orders\/from-invoice\/([A-Z0-9-]+)$/
        );

        if (orderFromInvoiceMatch && request.method === "POST") {
            return await handleAdminOrderFromInvoice(
                request,
                env,
                orderFromInvoiceMatch[1]
            );
        }

        const orderDispatchEligibilityMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/dispatch-eligibility$/
        );

        if (
            orderDispatchEligibilityMatch &&
            request.method === "GET"
        ) {
            return await handleAdminOrderDispatchEligibility(
                request,
                env,
                orderDispatchEligibilityMatch[1]
            );
        }

        const orderActivityMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/activity$/
        );

        if (orderActivityMatch && request.method === "GET") {
            return await handleAdminOrderActivity(
                request,
                env,
                orderActivityMatch[1]
            );
        }

        const orderTrackingEmailMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/send-tracking$/
        );

        if (
            orderTrackingEmailMatch &&
            request.method === "POST"
        ) {
            return await handleAdminOrderTrackingEmail(
                request,
                env,
                orderTrackingEmailMatch[1]
            );
        }

        const orderScheduleMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/schedule$/
        );
        
        if (orderScheduleMatch && request.method === "GET") {
            return await handleAdminOrderSchedule(
                request,
                env,
                orderScheduleMatch[1]
            );
        }
        
        if (orderScheduleMatch && request.method === "POST") {
            return await handleAdminOrderScheduleCreate(
                request,
                env,
                orderScheduleMatch[1]
            );
        }
        
        const orderScheduleTaskMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)\/schedule\/(\d+)$/
        );
        
        if (orderScheduleTaskMatch && request.method === "PATCH") {
            return await handleAdminOrderScheduleUpdate(
                request,
                env,
                orderScheduleTaskMatch[1],
                Number(orderScheduleTaskMatch[2])
            );
        }
        
        if (orderScheduleTaskMatch && request.method === "DELETE") {
            return await handleAdminOrderScheduleDelete(
                request,
                env,
                orderScheduleTaskMatch[1],
                Number(orderScheduleTaskMatch[2])
            );
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/production-schedule"
        ) {
            return await handleAdminProductionSchedule(
                request,
                env,
                url
            );
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/production-templates"
        ) {
            return await handleAdminProductionTemplateList(
                request,
                env
            );
        }

        if (
            request.method === "POST" &&
            url.pathname === "/admin/production-templates"
        ) {
            return await handleAdminProductionTemplateCreate(
                request,
                env
            );
        }

        const productionTemplateStepCreateMatch = url.pathname.match(
            /^\/admin\/production-templates\/(\d+)\/steps$/
        );

        if (
            productionTemplateStepCreateMatch &&
            request.method === "POST"
        ) {
            return await handleAdminProductionTemplateStepCreate(
                request,
                env,
                Number(productionTemplateStepCreateMatch[1])
            );
        }

        const productionTemplateStepMatch = url.pathname.match(
            /^\/admin\/production-templates\/(\d+)\/steps\/(\d+)$/
        );

        if (
            productionTemplateStepMatch &&
            request.method === "PATCH"
        ) {
            return await handleAdminProductionTemplateStepUpdate(
                request,
                env,
                Number(productionTemplateStepMatch[1]),
                Number(productionTemplateStepMatch[2])
            );
        }

        if (
            productionTemplateStepMatch &&
            request.method === "DELETE"
        ) {
            return await handleAdminProductionTemplateStepDelete(
                request,
                env,
                Number(productionTemplateStepMatch[1]),
                Number(productionTemplateStepMatch[2])
            );
        }

        const productionTemplateRuleCreateMatch = url.pathname.match(
            /^\/admin\/production-templates\/(\d+)\/rules$/
        );

        if (
            productionTemplateRuleCreateMatch &&
            request.method === "POST"
        ) {
            return await handleAdminProductionTemplateRuleCreate(
                request,
                env,
                Number(productionTemplateRuleCreateMatch[1])
            );
        }

        const productionTemplateRuleMatch = url.pathname.match(
            /^\/admin\/production-templates\/(\d+)\/rules\/(\d+)$/
        );

        if (
            productionTemplateRuleMatch &&
            request.method === "PATCH"
        ) {
            return await handleAdminProductionTemplateRuleUpdate(
                request,
                env,
                Number(productionTemplateRuleMatch[1]),
                Number(productionTemplateRuleMatch[2])
            );
        }

        if (
            productionTemplateRuleMatch &&
            request.method === "DELETE"
        ) {
            return await handleAdminProductionTemplateRuleDelete(
                request,
                env,
                Number(productionTemplateRuleMatch[1]),
                Number(productionTemplateRuleMatch[2])
            );
        }

        const productionTemplateMatch = url.pathname.match(
            /^\/admin\/production-templates\/(\d+)$/
        );

        if (
            productionTemplateMatch &&
            request.method === "GET"
        ) {
            return await handleAdminProductionTemplateDetail(
                request,
                env,
                Number(productionTemplateMatch[1])
            );
        }

        if (
            productionTemplateMatch &&
            request.method === "PATCH"
        ) {
            return await handleAdminProductionTemplateUpdate(
                request,
                env,
                Number(productionTemplateMatch[1])
            );
        }

        if (
            productionTemplateMatch &&
            request.method === "DELETE"
        ) {
            return await handleAdminProductionTemplateDelete(
                request,
                env,
                Number(productionTemplateMatch[1])
            );
        }

        const orderMatch = url.pathname.match(
            /^\/admin\/orders\/([A-Z0-9-]+)$/
        );

        if (orderMatch && request.method === "GET") {
            return await handleAdminOrderDetail(
                request,
                env,
                orderMatch[1]
            );
        }

        if (orderMatch && request.method === "PATCH") {
            return await handleAdminOrderUpdate(
                request,
                env,
                orderMatch[1]
            );
        }

        if (request.method === "GET" && url.pathname === "/admin/invoices") {
            return await handleAdminInvoiceList(request, env, url);
        }

        if (request.method === "POST" && url.pathname === "/admin/invoices") {
            return await handleAdminInvoiceCreate(request, env);
        }

        const invoiceFromQuoteMatch = url.pathname.match(
            /^\/admin\/invoices\/from-quotation\/([A-Z0-9-]+)$/
        );

        if (invoiceFromQuoteMatch && request.method === "POST") {
            return await handleAdminInvoiceFromQuotation(
                request, env, invoiceFromQuoteMatch[1]
            );
        }

        const paymentLinkMatch = url.pathname.match(/^\/admin\/(invoices|quotations)\/([A-Z0-9-]+)\/payment-link$/);
        if (paymentLinkMatch && request.method === "POST") {
            return await handleAdminPaymentLink(request, env, paymentLinkMatch[1], paymentLinkMatch[2]);
        }

        const invoiceSendMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)\/send$/
        );

        if (invoiceSendMatch && request.method === "POST") {
            return await handleAdminInvoiceSend(
                request,
                env,
                invoiceSendMatch[1]
            );
        }

        const invoiceActivityMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)\/activity$/
        );

        if (invoiceActivityMatch && request.method === "GET") {
            return await handleAdminInvoiceActivity(
                request,
                env,
                invoiceActivityMatch[1]
            );
        }

        const invoicePaymentsMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)\/payments$/
        );

        if (invoicePaymentsMatch && request.method === "GET") {
            return await handleAdminInvoicePaymentList(
                request,
                env,
                invoicePaymentsMatch[1]
            );
        }

        if (invoicePaymentsMatch && request.method === "POST") {
            return await handleAdminInvoicePaymentCreate(
                request,
                env,
                invoicePaymentsMatch[1]
            );
        }

        const invoicePaymentDeleteMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)\/payments\/(\d+)$/
        );

        if (invoicePaymentDeleteMatch && request.method === "DELETE") {
            return await handleAdminInvoicePaymentDelete(
                request,
                env,
                invoicePaymentDeleteMatch[1],
                Number(invoicePaymentDeleteMatch[2])
            );
        }

        const paymentReceiptSendMatch = url.pathname.match(
            /^\/admin\/payments\/(\d+)\/send-receipt$/
        );

        if (paymentReceiptSendMatch && request.method === "POST") {
            return await handleAdminReceiptSend(
                request,
                env,
                Number(paymentReceiptSendMatch[1])
            );
        }

        const invoicePaymentSlipMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)\/payment-slip$/
        );

        if (invoicePaymentSlipMatch && request.method === "GET") {
            return await handleAdminInvoicePaymentSlip(
                request,
                env,
                invoicePaymentSlipMatch[1]
            );
        }

        const invoiceMatch = url.pathname.match(
            /^\/admin\/invoices\/([A-Z0-9-]+)$/
        );

        if (invoiceMatch && request.method === "GET") {
            return await handleAdminInvoiceDetail(request, env, invoiceMatch[1]);
        }

        if (invoiceMatch && request.method === "PATCH") {
            return await handleAdminInvoiceUpdate(request, env, invoiceMatch[1]);
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/quotations"
        ) {
            return await handleAdminQuotationList(request, env, url);
        }

        if (
            request.method === "POST" &&
            url.pathname === "/admin/quotations"
        ) {
            return await handleAdminQuotationCreate(request, env);
        }

        const quotationSendMatch = url.pathname.match(
            /^\/admin\/quotations\/([A-Z0-9-]+)\/send$/
        );

        if (quotationSendMatch && request.method === "POST") {
            return await handleAdminQuotationSend(
                request,
                env,
                quotationSendMatch[1]
            );
        }

        const quotationMatch = url.pathname.match(
            /^\/admin\/quotations\/([A-Z0-9-]+)$/
        );

        if (quotationMatch && request.method === "GET") {
            return await handleAdminQuotationDetail(
                request,
                env,
                quotationMatch[1]
            );
        }

        if (quotationMatch && request.method === "PATCH") {
            return await handleAdminQuotationUpdate(
                request,
                env,
                quotationMatch[1]
            );
        }

        /* ======================================================
           INVENTORY V1 ADMIN API
        ====================================================== */

        if (
            request.method === "GET" &&
            url.pathname === "/admin/inventory/overview"
        ) {
            return await handleAdminInventoryOverview(
                request,
                env
            );
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/inventory/categories"
        ) {
            return await handleAdminInventoryCategoryList(
                request,
                env
            );
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/inventory/items"
        ) {
            return await handleAdminInventoryItemList(
                request,
                env,
                url
            );
        }

        if (
            request.method === "POST" &&
            url.pathname === "/admin/inventory/items"
        ) {
            return await handleAdminInventoryItemCreate(
                request,
                env
            );
        }

        const inventoryItemMatch =
            url.pathname.match(
                /^\/admin\/inventory\/items\/(\d+)$/
            );

        if (
            inventoryItemMatch &&
            request.method === "GET"
        ) {
            return await handleAdminInventoryItemDetail(
                request,
                env,
                Number(inventoryItemMatch[1])
            );
        }

        if (
            inventoryItemMatch &&
            request.method === "PATCH"
        ) {
            return await handleAdminInventoryItemUpdate(
                request,
                env,
                Number(inventoryItemMatch[1])
            );
        }

        const inventoryMovementCreateMatch =
            url.pathname.match(
                /^\/admin\/inventory\/items\/(\d+)\/movements$/
            );

        if (
            inventoryMovementCreateMatch &&
            request.method === "POST"
        ) {
            return await handleAdminInventoryMovementCreate(
                request,
                env,
                Number(
                    inventoryMovementCreateMatch[1]
                )
            );
        }

        if (
            request.method === "GET" &&
            url.pathname === "/admin/inventory/movements"
        ) {
            return await handleAdminInventoryMovementList(
                request,
                env,
                url
            );
        }

        if (
            request.method === "POST" &&
            url.pathname === "/admin/inventory/reservations"
        ) {
            return await handleAdminInventoryReservationCreate(
                request,
                env
            );
        }

        const inventoryReservationMatch =
            url.pathname.match(
                /^\/admin\/inventory\/reservations\/(\d+)$/
            );

        if (
            inventoryReservationMatch &&
            request.method === "PATCH"
        ) {
            return await handleAdminInventoryReservationUpdate(
                request,
                env,
                Number(inventoryReservationMatch[1])
            );
        }

        if (
            request.method === "POST" &&
            url.pathname === "/admin/inventory/alerts/check"
        ) {
            const result =
                await runInventoryLowStockAlertScan(
                    env,
                    { force: true }
                );

            return jsonResponse(
                {
                    success: true,
                    ...result
                },
                200,
                request,
                env
            );
        }

        return jsonResponse(
            {
                success: false,
                message: "Admin endpoint not found."
            },
            404,
            request,
            env
        );
    } catch (error) {
        console.error("Admin API request failed", error);

        return jsonResponse(
            {
                success: false,
                message: "The CRM request could not be completed.",
                error: error instanceof Error
                    ? error.message
                    : String(error)
            },
            500,
            request,
            env
        );
    }
}


/* ==========================================================
   LUXSOME DEFAULT PRODUCTION TEMPLATE LIBRARY

   These defaults are seeded idempotently on the first schedule
   preview/generation request that needs them. Existing templates,
   steps and rules are never overwritten or reactivated, so later
   CRM customisation remains authoritative.
========================================================== */

const LUXSOME_DEFAULT_PRODUCTION_TEMPLATES = [
    {
        templateKey: "hang-tag-production",
        name: "Hang Tag Production",
        description:
            "Standard Luxsome workflow for printed hang tags, including finishing, cutting and string or eyelet application.",
        productCategory: "hang_tag",
        sortOrder: 20,
        steps: [
            {
                stepKey: "artwork-approval",
                taskName: "Artwork Approval",
                taskType: "design",
                description: "Confirm tag artwork, size, stock, print colours and finishing requirements.",
                duration: 1,
                priority: "normal",
                sortOrder: 10
            },
            {
                stepKey: "print-preparation",
                taskName: "Print Preparation",
                taskType: "prepress",
                description: "Prepare print-ready artwork, imposition and production stock.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "artwork-approval",
                sortOrder: 20
            },
            {
                stepKey: "printing",
                taskName: "Printing",
                taskType: "printing",
                description: "Print the approved tag artwork on the selected stock.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "print-preparation",
                sortOrder: 30
            },
            {
                stepKey: "finishing",
                taskName: "Lamination / Foil / Finishing",
                taskType: "finishing",
                description: "Apply required lamination, foil, spot finish or other decorative treatment.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "printing",
                sortOrder: 40
            },
            {
                stepKey: "cutting",
                taskName: "Cutting",
                taskType: "cutting",
                description: "Cut tags to final production size and shape.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "finishing",
                sortOrder: 50
            },
            {
                stepKey: "eyelet-string-application",
                taskName: "Eyelet / String Application",
                taskType: "assembly",
                description: "Punch holes and apply eyelets, cords, strings or ribbons as specified.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "cutting",
                sortOrder: 60
            },
            {
                stepKey: "quality-control",
                taskName: "Quality Control",
                taskType: "quality_check",
                description: "Inspect print, finishing, cutting, hole placement and attachment quality.",
                duration: 1,
                priority: "high",
                dependencyStepKey: "eyelet-string-application",
                sortOrder: 70
            }
        ],
        rules: [
            { matchType: "contains", matchValue: "hang tag", priority: 120 },
            { matchType: "contains", matchValue: "swing tag", priority: 115 },
            { matchType: "contains", matchValue: "clothing tag", priority: 110 },
            { matchType: "contains", matchValue: "single piece tag", priority: 108 },
            { matchType: "contains", matchValue: "1 piece tag", priority: 108 },
            { matchType: "contains", matchValue: "one piece tag", priority: 108 },
            { matchType: "contains", matchValue: "2 piece tag", priority: 106 },
            { matchType: "contains", matchValue: "two piece tag", priority: 106 },
            { matchType: "contains", matchValue: "3 piece tag", priority: 104 },
            { matchType: "contains", matchValue: "three piece tag", priority: 104 },
            { matchType: "contains", matchValue: "tag", priority: 70 }
        ]
    },
    {
        templateKey: "branded-tissue-production",
        name: "Branded Tissue Production",
        description:
            "Standard Luxsome workflow for custom printed tissue and wrapping tissue.",
        productCategory: "branded_tissue",
        sortOrder: 30,
        steps: [
            {
                stepKey: "artwork-approval",
                taskName: "Artwork Approval",
                taskType: "design",
                description: "Confirm tissue artwork, repeat pattern, colours, sheet size and production quantity.",
                duration: 1,
                priority: "normal",
                sortOrder: 10
            },
            {
                stepKey: "print-preparation",
                taskName: "Print Preparation",
                taskType: "prepress",
                description: "Prepare print layout, screens or production setup for the approved tissue artwork.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "artwork-approval",
                sortOrder: 20
            },
            {
                stepKey: "printing",
                taskName: "Printing",
                taskType: "printing",
                description: "Print the approved branding or repeat pattern onto tissue stock.",
                duration: 2,
                priority: "normal",
                dependencyStepKey: "print-preparation",
                sortOrder: 30
            },
            {
                stepKey: "drying-curing",
                taskName: "Drying / Curing",
                taskType: "finishing",
                description: "Allow printed tissue to dry or cure fully before handling and packing.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "printing",
                sortOrder: 40
            },
            {
                stepKey: "quality-control",
                taskName: "Quality Control",
                taskType: "quality_check",
                description: "Inspect print consistency, registration, sheet condition and finished tissue quality.",
                duration: 1,
                priority: "high",
                dependencyStepKey: "drying-curing",
                sortOrder: 50
            }
        ],
        rules: [
            { matchType: "contains", matchValue: "branded tissue", priority: 110 },
            { matchType: "contains", matchValue: "tissue paper", priority: 105 },
            { matchType: "contains", matchValue: "wrapping tissue", priority: 100 },
            { matchType: "contains", matchValue: "printed tissue", priority: 95 },
            { matchType: "contains", matchValue: "tissue", priority: 70 }
        ]
    },
    {
        templateKey: "thank-you-card-envelope-production",
        name: "Thank You Card / Envelope Production",
        description:
            "Standard Luxsome workflow for thank-you cards, inserts and coordinating envelopes.",
        productCategory: "thank_you_card_envelope",
        sortOrder: 40,
        steps: [
            {
                stepKey: "artwork-approval",
                taskName: "Artwork Approval",
                taskType: "design",
                description: "Confirm card or envelope artwork, dimensions, stock, print and finishing requirements.",
                duration: 1,
                priority: "normal",
                sortOrder: 10
            },
            {
                stepKey: "printing",
                taskName: "Printing",
                taskType: "printing",
                description: "Print the approved card, insert or envelope artwork.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "artwork-approval",
                sortOrder: 20
            },
            {
                stepKey: "finishing",
                taskName: "Finishing / Foil / Lamination",
                taskType: "finishing",
                description: "Apply foil, lamination, spot finish or other specified decorative treatment.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "printing",
                sortOrder: 30
            },
            {
                stepKey: "cutting-creasing",
                taskName: "Cutting / Creasing",
                taskType: "cutting",
                description: "Cut cards to size and crease envelope or folded components where required.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "finishing",
                sortOrder: 40
            },
            {
                stepKey: "folding-assembly",
                taskName: "Folding / Assembly",
                taskType: "assembly",
                description: "Fold and assemble envelope or folded paper components where applicable.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "cutting-creasing",
                sortOrder: 50
            },
            {
                stepKey: "quality-control",
                taskName: "Quality Control",
                taskType: "quality_check",
                description: "Inspect print, finishing, trimming, folds and overall presentation quality.",
                duration: 1,
                priority: "high",
                dependencyStepKey: "folding-assembly",
                sortOrder: 60
            }
        ],
        rules: [
            { matchType: "contains", matchValue: "thank you card", priority: 120 },
            { matchType: "contains", matchValue: "thank-you card", priority: 120 },
            { matchType: "contains", matchValue: "thankyou card", priority: 118 },
            { matchType: "contains", matchValue: "thank you note", priority: 115 },
            { matchType: "contains", matchValue: "thank-you note", priority: 115 },
            { matchType: "contains", matchValue: "thank you", priority: 105 },
            { matchType: "contains", matchValue: "thank-you", priority: 105 },
            { matchType: "contains", matchValue: "card and envelope", priority: 95 },
            { matchType: "contains", matchValue: "card + envelope", priority: 95 },
            { matchType: "contains", matchValue: "card & envelope", priority: 95 },
            { matchType: "exact", matchValue: "envelope", priority: 70 }
        ]
    },
    {
        templateKey: "shopping-bag-production",
        name: "Shopping Bag Production",
        description:
            "Standard Luxsome workflow for branded paper shopping bags and carrier bags.",
        productCategory: "shopping_bag",
        sortOrder: 50,
        steps: [
            {
                stepKey: "artwork-approval",
                taskName: "Artwork Approval",
                taskType: "design",
                description: "Confirm bag artwork, dimensions, paper stock, handle type and finishing requirements.",
                duration: 1,
                priority: "normal",
                sortOrder: 10
            },
            {
                stepKey: "material-preparation",
                taskName: "Material Preparation",
                taskType: "materials",
                description: "Prepare paper stock, reinforcement material, handles and production consumables.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "artwork-approval",
                sortOrder: 20
            },
            {
                stepKey: "printing",
                taskName: "Printing",
                taskType: "printing",
                description: "Print the approved bag artwork on the selected paper stock.",
                duration: 2,
                priority: "normal",
                dependencyStepKey: "material-preparation",
                sortOrder: 30
            },
            {
                stepKey: "lamination-finishing",
                taskName: "Lamination / Finishing",
                taskType: "finishing",
                description: "Apply lamination, foil, spot finish or other specified surface treatment.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "printing",
                sortOrder: 40
            },
            {
                stepKey: "cutting-creasing",
                taskName: "Cutting / Creasing",
                taskType: "cutting",
                description: "Cut and crease printed sheets to the approved shopping bag structure.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "lamination-finishing",
                sortOrder: 50
            },
            {
                stepKey: "assembly",
                taskName: "Bag Assembly",
                taskType: "assembly",
                description: "Fold, glue and assemble bag bodies and base reinforcement.",
                duration: 2,
                priority: "normal",
                dependencyStepKey: "cutting-creasing",
                sortOrder: 60
            },
            {
                stepKey: "handle-application",
                taskName: "Handle Application",
                taskType: "assembly",
                description: "Punch and fit rope, ribbon or other specified handles and reinforcements.",
                duration: 1,
                priority: "normal",
                dependencyStepKey: "assembly",
                sortOrder: 70
            },
            {
                stepKey: "quality-control",
                taskName: "Quality Control",
                taskType: "quality_check",
                description: "Inspect print, finishing, structure, glue, handles and overall bag quality.",
                duration: 1,
                priority: "high",
                dependencyStepKey: "handle-application",
                sortOrder: 80
            }
        ],
        rules: [
            { matchType: "contains", matchValue: "shopping bag", priority: 110 },
            { matchType: "contains", matchValue: "paper bag", priority: 105 },
            { matchType: "contains", matchValue: "carrier bag", priority: 100 },
            { matchType: "contains", matchValue: "branded bag", priority: 95 },
            { matchType: "contains", matchValue: "gift bag", priority: 90 },
            { matchType: "contains", matchValue: "bag", priority: 60 }
        ]
    }
];


async function ensureLuxsomeDefaultProductionTemplates(db) {
    const templateKeys =
        LUXSOME_DEFAULT_PRODUCTION_TEMPLATES.map(
            template => template.templateKey
        );

    const expectedStepCount =
        LUXSOME_DEFAULT_PRODUCTION_TEMPLATES.reduce(
            (total, template) => total + template.steps.length,
            0
        );

    const expectedRuleCount =
        LUXSOME_DEFAULT_PRODUCTION_TEMPLATES.reduce(
            (total, template) => total + template.rules.length,
            0
        );

    const placeholders =
        templateKeys.map(() => "?").join(", ");

    const coverage = await db.prepare(`
        SELECT
            COUNT(*) AS template_count,
            COALESCE((
                SELECT COUNT(*)
                FROM production_task_template_steps pts
                INNER JOIN production_task_templates pt
                    ON pt.id = pts.template_id
                WHERE pt.template_key IN (${placeholders})
            ), 0) AS step_count,
            COALESCE((
                SELECT COUNT(*)
                FROM production_template_item_rules rule
                INNER JOIN production_task_templates pt
                    ON pt.id = rule.template_id
                WHERE pt.template_key IN (${placeholders})
            ), 0) AS rule_count
        FROM production_task_templates
        WHERE template_key IN (${placeholders})
    `).bind(
        ...templateKeys,
        ...templateKeys,
        ...templateKeys
    ).first();

    if (
        Number(coverage?.template_count || 0) >= templateKeys.length &&
        Number(coverage?.step_count || 0) >= expectedStepCount &&
        Number(coverage?.rule_count || 0) >= expectedRuleCount
    ) {
        return {
            createdTemplates: 0,
            createdSteps: 0,
            createdRules: 0,
            alreadyComplete: true
        };
    }

    const result = {
        createdTemplates: 0,
        createdSteps: 0,
        createdRules: 0,
        alreadyComplete: false
    };

    const now = new Date().toISOString();

    for (const definition of LUXSOME_DEFAULT_PRODUCTION_TEMPLATES) {
        let template = await db.prepare(`
            SELECT id
            FROM production_task_templates
            WHERE template_key = ?
            LIMIT 1
        `).bind(definition.templateKey).first();

        if (!template) {
            const insertedTemplate = await db.prepare(`
                INSERT INTO production_task_templates (
                    template_key,
                    name,
                    description,
                    product_category,
                    is_active,
                    sort_order,
                    created_at,
                    updated_at
                )
                VALUES (?, ?, ?, ?, 1, ?, ?, ?)
            `).bind(
                definition.templateKey,
                definition.name,
                definition.description,
                definition.productCategory,
                definition.sortOrder,
                now,
                now
            ).run();

            const templateId =
                Number(insertedTemplate.meta?.last_row_id || 0);

            if (!templateId) {
                throw new Error(
                    `Could not seed production template "${definition.name}".`
                );
            }

            template = { id: templateId };
            result.createdTemplates += 1;
        }

        const templateId = Number(template.id);
        const stepIdByKey = new Map();

        const existingSteps = await db.prepare(`
            SELECT id, step_key
            FROM production_task_template_steps
            WHERE template_id = ?
        `).bind(templateId).all();

        for (const step of existingSteps.results || []) {
            stepIdByKey.set(
                String(step.step_key),
                Number(step.id)
            );
        }

        for (const step of definition.steps) {
            if (stepIdByKey.has(step.stepKey)) {
                continue;
            }

            const dependencyStepId =
                step.dependencyStepKey
                    ? stepIdByKey.get(step.dependencyStepKey) || null
                    : null;

            if (
                step.dependencyStepKey &&
                !dependencyStepId
            ) {
                throw new Error(
                    `Could not seed "${step.taskName}" because dependency "${step.dependencyStepKey}" is missing.`
                );
            }

            const insertedStep = await db.prepare(`
                INSERT INTO production_task_template_steps (
                    template_id,
                    step_key,
                    task_name,
                    task_type,
                    description,
                    default_duration_days,
                    default_priority,
                    default_assigned_to,
                    dependency_step_id,
                    sort_order,
                    is_active,
                    created_at,
                    updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?, ?)
            `).bind(
                templateId,
                step.stepKey,
                step.taskName,
                step.taskType || null,
                step.description || null,
                step.duration,
                step.priority || "normal",
                dependencyStepId,
                step.sortOrder,
                now,
                now
            ).run();

            const stepId =
                Number(insertedStep.meta?.last_row_id || 0);

            if (!stepId) {
                throw new Error(
                    `Could not seed production step "${step.taskName}".`
                );
            }

            stepIdByKey.set(step.stepKey, stepId);
            result.createdSteps += 1;
        }

        for (const rule of definition.rules) {
            const existingRule = await db.prepare(`
                SELECT id
                FROM production_template_item_rules
                WHERE template_id = ?
                  AND match_type = ?
                  AND lower(match_value) = lower(?)
                LIMIT 1
            `).bind(
                templateId,
                rule.matchType,
                rule.matchValue
            ).first();

            if (existingRule) {
                continue;
            }

            await db.prepare(`
                INSERT INTO production_template_item_rules (
                    template_id,
                    match_type,
                    match_value,
                    priority,
                    is_active,
                    created_at,
                    updated_at
                )
                VALUES (?, ?, ?, ?, 1, ?, ?)
            `).bind(
                templateId,
                rule.matchType,
                rule.matchValue,
                rule.priority,
                now,
                now
            ).run();

            result.createdRules += 1;
        }
    }

    return result;
}

/* ==========================================================
   PRODUCTION TEMPLATE ADMIN API
========================================================== */

async function handleAdminProductionTemplateList(
    request,
    env
) {
    const result = await env.DB.prepare(`
        SELECT
            pt.id,
            pt.template_key,
            pt.name,
            pt.description,
            pt.product_category,
            pt.is_active,
            pt.sort_order,
            pt.created_at,
            pt.updated_at,
            COUNT(pts.id) AS step_count
        FROM production_task_templates pt
        LEFT JOIN production_task_template_steps pts
            ON pts.template_id = pt.id
            AND pts.is_active = 1
        GROUP BY pt.id
        ORDER BY
            pt.sort_order ASC,
            pt.name ASC
    `).all();

    return jsonResponse(
        {
            success: true,
            templates: (result.results || []).map(
                template => ({
                    id: template.id,
                    templateKey: template.template_key,
                    name: template.name,
                    description: template.description,
                    productCategory: template.product_category,
                    isActive: Number(template.is_active) === 1,
                    sortOrder: Number(template.sort_order || 0),
                    stepCount: Number(template.step_count || 0),
                    createdAt: template.created_at,
                    updatedAt: template.updated_at
                })
            )
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateDetail(
    request,
    env,
    templateId
) {
    const template = await env.DB.prepare(`
        SELECT *
        FROM production_task_templates
        WHERE id = ?
        LIMIT 1
    `).bind(templateId).first();

    if (!template) {
        return jsonResponse(
            {
                success: false,
                message: "Production template not found."
            },
            404,
            request,
            env
        );
    }

    const steps = await env.DB.prepare(`
        SELECT
            pts.*,
            dependency.task_name AS dependency_task_name
        FROM production_task_template_steps pts
        LEFT JOIN production_task_template_steps dependency
            ON dependency.id = pts.dependency_step_id
        WHERE pts.template_id = ?
        ORDER BY
            pts.sort_order ASC,
            pts.id ASC
    `).bind(templateId).all();

    const rules = await env.DB.prepare(`
        SELECT *
        FROM production_template_item_rules
        WHERE template_id = ?
        ORDER BY
            priority DESC,
            id ASC
    `).bind(templateId).all();

    return jsonResponse(
        {
            success: true,
            template: {
                id: template.id,
                templateKey: template.template_key,
                name: template.name,
                description: template.description,
                productCategory: template.product_category,
                isActive: Number(template.is_active) === 1,
                sortOrder: Number(template.sort_order || 0),
                createdAt: template.created_at,
                updatedAt: template.updated_at,
                steps: (steps.results || []).map(
                    step => ({
                        id: step.id,
                        stepKey: step.step_key,
                        taskName: step.task_name,
                        taskType: step.task_type,
                        description: step.description,
                        defaultDurationDays: Number(
                            step.default_duration_days || 1
                        ),
                        defaultPriority: step.default_priority,
                        defaultAssignedTo: step.default_assigned_to,
                        dependencyStepId: step.dependency_step_id,
                        dependencyTaskName: step.dependency_task_name,
                        sortOrder: Number(step.sort_order || 0),
                        isActive: Number(step.is_active) === 1
                    })
                ),
                rules: (rules.results || []).map(
                    rule => ({
                        id: rule.id,
                        matchType: rule.match_type,
                        matchValue: rule.match_value,
                        priority: Number(rule.priority || 0),
                        isActive: Number(rule.is_active) === 1
                    })
                )
            }
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateCreate(
    request,
    env
) {
    const body = await request.json().catch(() => ({}));

    const name = text(body.name);
    const templateKey = text(body.templateKey);

    if (!name) {
        return jsonResponse(
            {
                success: false,
                message: "Template name is required."
            },
            400,
            request,
            env
        );
    }

    if (!templateKey) {
        return jsonResponse(
            {
                success: false,
                message: "Template key is required."
            },
            400,
            request,
            env
        );
    }

    const existing = await env.DB.prepare(`
        SELECT id
        FROM production_task_templates
        WHERE template_key = ?
        LIMIT 1
    `).bind(templateKey).first();

    if (existing) {
        return jsonResponse(
            {
                success: false,
                message:
                    "A production template with this key already exists."
            },
            409,
            request,
            env
        );
    }

    const now = new Date().toISOString();
    const sortOrder = Number.isFinite(Number(body.sortOrder))
        ? Math.max(0, Math.round(Number(body.sortOrder)))
        : 0;

    const result = await env.DB.prepare(`
        INSERT INTO production_task_templates (
            template_key,
            name,
            description,
            product_category,
            is_active,
            sort_order,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
        templateKey,
        name,
        text(body.description) || null,
        text(body.productCategory) || null,
        body.isActive === false ? 0 : 1,
        sortOrder,
        now,
        now
    ).run();

    const templateId = result.meta?.last_row_id;

    if (!templateId) {
        throw new Error(
            "The production template could not be created."
        );
    }

    return jsonResponse(
        {
            success: true,
            message: "Production template created.",
            template: {
                id: templateId,
                templateKey,
                name
            }
        },
        201,
        request,
        env
    );
}


async function handleAdminProductionTemplateUpdate(
    request,
    env,
    templateId
) {
    const existing = await env.DB.prepare(`
        SELECT *
        FROM production_task_templates
        WHERE id = ?
        LIMIT 1
    `).bind(templateId).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));

    const name = body.name !== undefined
        ? text(body.name)
        : existing.name;

    if (!name) {
        return jsonResponse(
            {
                success: false,
                message: "Template name is required."
            },
            422,
            request,
            env
        );
    }

    const description = body.description !== undefined
        ? text(body.description) || null
        : existing.description;

    const productCategory = body.productCategory !== undefined
        ? text(body.productCategory) || null
        : existing.product_category;

    const isActive = body.isActive !== undefined
        ? body.isActive ? 1 : 0
        : Number(existing.is_active || 0);

    const sortOrder = body.sortOrder !== undefined
        ? (
            Number.isFinite(Number(body.sortOrder))
                ? Math.max(0, Math.round(Number(body.sortOrder)))
                : 0
        )
        : Number(existing.sort_order || 0);

    const now = new Date().toISOString();

    await env.DB.prepare(`
        UPDATE production_task_templates
        SET
            name = ?,
            description = ?,
            product_category = ?,
            is_active = ?,
            sort_order = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        name,
        description,
        productCategory,
        isActive,
        sortOrder,
        now,
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template updated."
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateDelete(
    request,
    env,
    templateId
) {
    const existing = await env.DB.prepare(`
        SELECT id
        FROM production_task_templates
        WHERE id = ?
        LIMIT 1
    `).bind(templateId).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template not found."
            },
            404,
            request,
            env
        );
    }

    /*
     * Archive rather than hard-delete. Generated order schedules are
     * independent rows, and archived templates can still be inspected.
     */
    await env.DB.prepare(`
        UPDATE production_task_templates
        SET
            is_active = 0,
            updated_at = ?
        WHERE id = ?
    `).bind(
        new Date().toISOString(),
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template archived."
        },
        200,
        request,
        env
    );
}



async function getProductionTemplateOrNull(db, templateId) {
    return await db.prepare(`
        SELECT *
        FROM production_task_templates
        WHERE id = ?
        LIMIT 1
    `).bind(templateId).first();
}


async function handleAdminProductionTemplateStepCreate(
    request,
    env,
    templateId
) {
    const template = await getProductionTemplateOrNull(
        env.DB,
        templateId
    );

    if (!template) {
        return jsonResponse(
            {
                success: false,
                message: "Production template not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const stepKey = text(body.stepKey);
    const taskName = text(body.taskName);

    if (!stepKey) {
        return jsonResponse(
            {
                success: false,
                message: "Step key is required."
            },
            422,
            request,
            env
        );
    }

    if (!taskName) {
        return jsonResponse(
            {
                success: false,
                message: "Task name is required."
            },
            422,
            request,
            env
        );
    }

    const existing = await env.DB.prepare(`
        SELECT id
        FROM production_task_template_steps
        WHERE template_id = ?
          AND step_key = ?
        LIMIT 1
    `).bind(
        templateId,
        stepKey
    ).first();

    if (existing) {
        return jsonResponse(
            {
                success: false,
                message:
                    "A step with this key already exists in the template."
            },
            409,
            request,
            env
        );
    }

    const allowedPriorities = new Set([
        "low",
        "normal",
        "high",
        "urgent"
    ]);

    const defaultPriority = text(body.defaultPriority) || "normal";

    if (!allowedPriorities.has(defaultPriority)) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid default priority."
            },
            422,
            request,
            env
        );
    }

    const duration = Number(body.defaultDurationDays ?? 1);

    if (!Number.isInteger(duration) || duration < 1) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Default duration must be a whole number of at least 1 day."
            },
            422,
            request,
            env
        );
    }

    const dependencyStepId = body.dependencyStepId
        ? Number(body.dependencyStepId)
        : null;

    if (
        dependencyStepId !== null &&
        !Number.isInteger(dependencyStepId)
    ) {
        return jsonResponse(
            {
                success: false,
                message: "Invalid dependency step."
            },
            422,
            request,
            env
        );
    }

    if (dependencyStepId !== null) {
        const dependency = await env.DB.prepare(`
            SELECT id
            FROM production_task_template_steps
            WHERE id = ?
              AND template_id = ?
            LIMIT 1
        `).bind(
            dependencyStepId,
            templateId
        ).first();

        if (!dependency) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "The selected dependency does not belong to this template."
                },
                422,
                request,
                env
            );
        }
    }

    const sortOrder = Number.isFinite(Number(body.sortOrder))
        ? Math.max(0, Math.round(Number(body.sortOrder)))
        : 0;

    const now = new Date().toISOString();

    const result = await env.DB.prepare(`
        INSERT INTO production_task_template_steps (
            template_id,
            step_key,
            task_name,
            task_type,
            description,
            default_duration_days,
            default_priority,
            default_assigned_to,
            dependency_step_id,
            sort_order,
            is_active,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
        templateId,
        stepKey,
        taskName,
        text(body.taskType) || null,
        text(body.description) || null,
        duration,
        defaultPriority,
        text(body.defaultAssignedTo) || null,
        dependencyStepId,
        sortOrder,
        body.isActive === false ? 0 : 1,
        now,
        now
    ).run();

    const stepId = result.meta?.last_row_id;

    return jsonResponse(
        {
            success: true,
            message: "Production template step created.",
            step: {
                id: stepId,
                templateId,
                stepKey,
                taskName,
                defaultDurationDays: duration,
                defaultPriority,
                dependencyStepId,
                sortOrder
            }
        },
        201,
        request,
        env
    );
}


async function handleAdminProductionTemplateStepUpdate(
    request,
    env,
    templateId,
    stepId
) {
    const existing = await env.DB.prepare(`
        SELECT *
        FROM production_task_template_steps
        WHERE id = ?
          AND template_id = ?
        LIMIT 1
    `).bind(
        stepId,
        templateId
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template step not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));

    const stepKey = body.stepKey !== undefined
        ? text(body.stepKey)
        : existing.step_key;

    const taskName = body.taskName !== undefined
        ? text(body.taskName)
        : existing.task_name;

    if (!stepKey || !taskName) {
        return jsonResponse(
            {
                success: false,
                message: "Step key and task name are required."
            },
            422,
            request,
            env
        );
    }

    const duplicate = await env.DB.prepare(`
        SELECT id
        FROM production_task_template_steps
        WHERE template_id = ?
          AND step_key = ?
          AND id <> ?
        LIMIT 1
    `).bind(
        templateId,
        stepKey,
        stepId
    ).first();

    if (duplicate) {
        return jsonResponse(
            {
                success: false,
                message:
                    "A step with this key already exists in the template."
            },
            409,
            request,
            env
        );
    }

    const allowedPriorities = new Set([
        "low",
        "normal",
        "high",
        "urgent"
    ]);

    const defaultPriority = body.defaultPriority !== undefined
        ? text(body.defaultPriority)
        : existing.default_priority;

    if (!allowedPriorities.has(defaultPriority)) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid default priority."
            },
            422,
            request,
            env
        );
    }

    const duration = body.defaultDurationDays !== undefined
        ? Number(body.defaultDurationDays)
        : Number(existing.default_duration_days || 1);

    if (!Number.isInteger(duration) || duration < 1) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Default duration must be a whole number of at least 1 day."
            },
            422,
            request,
            env
        );
    }

    let dependencyStepId = existing.dependency_step_id;

    if (body.dependencyStepId !== undefined) {
        dependencyStepId =
            body.dependencyStepId === null ||
            body.dependencyStepId === ""
                ? null
                : Number(body.dependencyStepId);

        if (
            dependencyStepId !== null &&
            !Number.isInteger(dependencyStepId)
        ) {
            return jsonResponse(
                {
                    success: false,
                    message: "Invalid dependency step."
                },
                422,
                request,
                env
            );
        }

        if (dependencyStepId === stepId) {
            return jsonResponse(
                {
                    success: false,
                    message: "A template step cannot depend on itself."
                },
                422,
                request,
                env
            );
        }

        if (dependencyStepId !== null) {
            const dependency = await env.DB.prepare(`
                SELECT id
                FROM production_task_template_steps
                WHERE id = ?
                  AND template_id = ?
                LIMIT 1
            `).bind(
                dependencyStepId,
                templateId
            ).first();

            if (!dependency) {
                return jsonResponse(
                    {
                        success: false,
                        message:
                            "The selected dependency does not belong to this template."
                    },
                    422,
                    request,
                    env
                );
            }
        }
    }

    const sortOrder = body.sortOrder !== undefined
        ? Math.max(0, Math.round(Number(body.sortOrder) || 0))
        : Number(existing.sort_order || 0);

    const isActive = body.isActive !== undefined
        ? body.isActive ? 1 : 0
        : Number(existing.is_active || 0);

    await env.DB.prepare(`
        UPDATE production_task_template_steps
        SET
            step_key = ?,
            task_name = ?,
            task_type = ?,
            description = ?,
            default_duration_days = ?,
            default_priority = ?,
            default_assigned_to = ?,
            dependency_step_id = ?,
            sort_order = ?,
            is_active = ?,
            updated_at = ?
        WHERE id = ?
          AND template_id = ?
    `).bind(
        stepKey,
        taskName,
        body.taskType !== undefined
            ? text(body.taskType) || null
            : existing.task_type,
        body.description !== undefined
            ? text(body.description) || null
            : existing.description,
        duration,
        defaultPriority,
        body.defaultAssignedTo !== undefined
            ? text(body.defaultAssignedTo) || null
            : existing.default_assigned_to,
        dependencyStepId,
        sortOrder,
        isActive,
        new Date().toISOString(),
        stepId,
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template step updated."
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateStepDelete(
    request,
    env,
    templateId,
    stepId
) {
    const existing = await env.DB.prepare(`
        SELECT id
        FROM production_task_template_steps
        WHERE id = ?
          AND template_id = ?
        LIMIT 1
    `).bind(
        stepId,
        templateId
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template step not found."
            },
            404,
            request,
            env
        );
    }

    const now = new Date().toISOString();

    await env.DB.prepare(`
        UPDATE production_task_template_steps
        SET
            dependency_step_id = NULL,
            updated_at = ?
        WHERE template_id = ?
          AND dependency_step_id = ?
    `).bind(
        now,
        templateId,
        stepId
    ).run();

    await env.DB.prepare(`
        UPDATE production_task_template_steps
        SET
            is_active = 0,
            dependency_step_id = NULL,
            updated_at = ?
        WHERE id = ?
          AND template_id = ?
    `).bind(
        now,
        stepId,
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template step archived.",
            stepId
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateRuleCreate(
    request,
    env,
    templateId
) {
    const template = await getProductionTemplateOrNull(
        env.DB,
        templateId
    );

    if (!template) {
        return jsonResponse(
            {
                success: false,
                message: "Production template not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const matchType = text(body.matchType) || "contains";
    const matchValue = text(body.matchValue);

    if (!["exact", "contains"].includes(matchType)) {
        return jsonResponse(
            {
                success: false,
                message: "Match type must be exact or contains."
            },
            422,
            request,
            env
        );
    }

    if (!matchValue) {
        return jsonResponse(
            {
                success: false,
                message: "Match value is required."
            },
            422,
            request,
            env
        );
    }

    const priority = Number.isFinite(Number(body.priority))
        ? Math.round(Number(body.priority))
        : 0;

    const now = new Date().toISOString();

    const result = await env.DB.prepare(`
        INSERT INTO production_template_item_rules (
            template_id,
            match_type,
            match_value,
            priority,
            is_active,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
        templateId,
        matchType,
        matchValue,
        priority,
        body.isActive === false ? 0 : 1,
        now,
        now
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template matching rule created.",
            rule: {
                id: result.meta?.last_row_id,
                templateId,
                matchType,
                matchValue,
                priority
            }
        },
        201,
        request,
        env
    );
}


async function handleAdminProductionTemplateRuleUpdate(
    request,
    env,
    templateId,
    ruleId
) {
    const existing = await env.DB.prepare(`
        SELECT *
        FROM production_template_item_rules
        WHERE id = ?
          AND template_id = ?
        LIMIT 1
    `).bind(
        ruleId,
        templateId
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template matching rule not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));

    const matchType = body.matchType !== undefined
        ? text(body.matchType)
        : existing.match_type;

    const matchValue = body.matchValue !== undefined
        ? text(body.matchValue)
        : existing.match_value;

    if (!["exact", "contains"].includes(matchType)) {
        return jsonResponse(
            {
                success: false,
                message: "Match type must be exact or contains."
            },
            422,
            request,
            env
        );
    }

    if (!matchValue) {
        return jsonResponse(
            {
                success: false,
                message: "Match value is required."
            },
            422,
            request,
            env
        );
    }

    const priority = body.priority !== undefined
        ? (
            Number.isFinite(Number(body.priority))
                ? Math.round(Number(body.priority))
                : 0
        )
        : Number(existing.priority || 0);

    const isActive = body.isActive !== undefined
        ? body.isActive ? 1 : 0
        : Number(existing.is_active || 0);

    await env.DB.prepare(`
        UPDATE production_template_item_rules
        SET
            match_type = ?,
            match_value = ?,
            priority = ?,
            is_active = ?,
            updated_at = ?
        WHERE id = ?
          AND template_id = ?
    `).bind(
        matchType,
        matchValue,
        priority,
        isActive,
        new Date().toISOString(),
        ruleId,
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template matching rule updated."
        },
        200,
        request,
        env
    );
}


async function handleAdminProductionTemplateRuleDelete(
    request,
    env,
    templateId,
    ruleId
) {
    const existing = await env.DB.prepare(`
        SELECT id
        FROM production_template_item_rules
        WHERE id = ?
          AND template_id = ?
        LIMIT 1
    `).bind(
        ruleId,
        templateId
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production template matching rule not found."
            },
            404,
            request,
            env
        );
    }

    await env.DB.prepare(`
        UPDATE production_template_item_rules
        SET
            is_active = 0,
            updated_at = ?
        WHERE id = ?
          AND template_id = ?
    `).bind(
        new Date().toISOString(),
        ruleId,
        templateId
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Production template matching rule archived.",
            ruleId
        },
        200,
        request,
        env
    );
}


async function handleAdminOrderScheduleCreate(
    request,
    env,
    orderReference
) {
    const order = await env.DB.prepare(`
        SELECT
            id,
            order_reference
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));

    const taskName = text(body.taskName);

    if (!taskName) {
        return jsonResponse(
            {
                success: false,
                message: "Task name is required."
            },
            422,
            request,
            env
        );
    }

    const orderItemId = body.orderItemId
        ? Number(body.orderItemId)
        : null;

    if (orderItemId) {
        const orderItem = await env.DB.prepare(`
            SELECT id
            FROM order_items
            WHERE id = ?
              AND order_id = ?
            LIMIT 1
        `).bind(
            orderItemId,
            order.id
        ).first();

        if (!orderItem) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "The selected order item does not belong to this order."
                },
                422,
                request,
                env
            );
        }
    }

    const dependencyTaskId = body.dependencyTaskId
        ? Number(body.dependencyTaskId)
        : null;

    if (dependencyTaskId) {
        const dependency = await env.DB.prepare(`
            SELECT id
            FROM production_schedule_tasks
            WHERE id = ?
              AND order_id = ?
            LIMIT 1
        `).bind(
            dependencyTaskId,
            order.id
        ).first();

        if (!dependency) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "The selected dependency does not belong to this order."
                },
                422,
                request,
                env
            );
        }
    }

    const plannedStartDate =
        normaliseScheduleDate(body.plannedStartDate);

    const plannedEndDate =
        normaliseScheduleDate(body.plannedEndDate);

    if (
        body.plannedStartDate &&
        !plannedStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned start date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    if (
        body.plannedEndDate &&
        !plannedEndDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned end date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    if (
        plannedStartDate &&
        plannedEndDate &&
        plannedEndDate < plannedStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned end date cannot be before the start date."
            },
            422,
            request,
            env
        );
    }

    const actualStartDate =
        normaliseScheduleDate(body.actualStartDate);

    const actualEndDate =
        normaliseScheduleDate(body.actualEndDate);

    if (
        actualStartDate &&
        actualEndDate &&
        actualEndDate < actualStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Actual end date cannot be before the actual start date."
            },
            422,
            request,
            env
        );
    }

    const status =
        normaliseProductionTaskStatus(body.status);

    const priority =
        normaliseProductionTaskPriority(body.priority);

    let progress =
        normaliseProductionTaskProgress(body.progress);

    /*
     * Keep status and progress sensible.
     */
    if (status === "completed") {
        progress = 100;
    }

    const now = new Date().toISOString();

    const sortOrder = Number.isFinite(
        Number(body.sortOrder)
    )
        ? Math.max(0, Math.round(Number(body.sortOrder)))
        : 0;

    const result = await env.DB.prepare(`
        INSERT INTO production_schedule_tasks (
            order_id,
            order_item_id,
            task_key,
            task_name,
            task_type,
            status,
            priority,
            assigned_to,
            planned_start_date,
            planned_end_date,
            actual_start_date,
            actual_end_date,
            progress,
            dependency_task_id,
            sort_order,
            notes,
            created_at,
            updated_at
        )
        VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
    `).bind(
        order.id,
        orderItemId,
        text(body.taskKey) || null,
        taskName,
        text(body.taskType) || null,
        status,
        priority,
        text(body.assignedTo) || null,
        plannedStartDate,
        plannedEndDate,
        actualStartDate,
        actualEndDate,
        progress,
        dependencyTaskId,
        sortOrder,
        text(body.notes) || null,
        now,
        now
    ).run();

    const taskId = result.meta?.last_row_id;

    if (!taskId) {
        throw new Error(
            "The production schedule task could not be created."
        );
    }

    await recordOrderActivity(env.DB, {
        orderId: order.id,
        activityType: "schedule_task_created",
        title: "Production task added",
        details:
            `${taskName} was added to the production schedule.`,
        createdAt: now
    });

    const task = await env.DB.prepare(`
        SELECT
            pst.*,
            oi.item_order,
            oi.description AS item_description,
            dependency.task_name AS dependency_task_name
        FROM production_schedule_tasks pst

        LEFT JOIN order_items oi
            ON oi.id = pst.order_item_id

        LEFT JOIN production_schedule_tasks dependency
            ON dependency.id = pst.dependency_task_id

        WHERE pst.id = ?
          AND pst.order_id = ?

        LIMIT 1
    `).bind(
        taskId,
        order.id
    ).first();

    return jsonResponse(
        {
            success: true,
            message: "Production task created.",
            task: {
                id: task.id,

                orderId: task.order_id,
                orderItemId: task.order_item_id,

                itemOrder: task.item_order,
                itemDescription: task.item_description,

                taskKey: task.task_key,
                taskName: task.task_name,
                taskType: task.task_type,

                status: task.status,
                priority: task.priority,
                assignedTo: task.assigned_to,

                plannedStartDate:
                    task.planned_start_date,
                plannedEndDate:
                    task.planned_end_date,

                actualStartDate:
                    task.actual_start_date,
                actualEndDate:
                    task.actual_end_date,

                progress:
                    Number(task.progress || 0),

                dependencyTaskId:
                    task.dependency_task_id,
                dependencyTaskName:
                    task.dependency_task_name,

                sortOrder:
                    Number(task.sort_order || 0),

                notes: task.notes,

                createdAt: task.created_at,
                updatedAt: task.updated_at
            }
        },
        201,
        request,
        env
    );
}

async function handleAdminOrderScheduleUpdate(
    request,
    env,
    orderReference,
    taskId
) {
    const order = await env.DB.prepare(`
        SELECT
            id,
            order_reference
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const existing = await env.DB.prepare(`
        SELECT *
        FROM production_schedule_tasks
        WHERE id = ?
          AND order_id = ?
        LIMIT 1
    `).bind(
        taskId,
        order.id
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production task not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));

    const taskName =
        body.taskName !== undefined
            ? text(body.taskName)
            : existing.task_name;

    if (!taskName) {
        return jsonResponse(
            {
                success: false,
                message: "Task name is required."
            },
            422,
            request,
            env
        );
    }

    /*
     * Validate optional order-item relationship.
     */
    let orderItemId = existing.order_item_id;

    if (body.orderItemId !== undefined) {
        orderItemId =
            body.orderItemId === null ||
            body.orderItemId === ""
                ? null
                : Number(body.orderItemId);

        if (
            orderItemId !== null &&
            !Number.isInteger(orderItemId)
        ) {
            return jsonResponse(
                {
                    success: false,
                    message: "Invalid order item."
                },
                422,
                request,
                env
            );
        }

        if (orderItemId !== null) {
            const orderItem = await env.DB.prepare(`
                SELECT id
                FROM order_items
                WHERE id = ?
                  AND order_id = ?
                LIMIT 1
            `).bind(
                orderItemId,
                order.id
            ).first();

            if (!orderItem) {
                return jsonResponse(
                    {
                        success: false,
                        message:
                            "The selected order item does not belong to this order."
                    },
                    422,
                    request,
                    env
                );
            }
        }
    }

    /*
     * Validate dependency.
     */
    let dependencyTaskId =
        existing.dependency_task_id;

    if (body.dependencyTaskId !== undefined) {
        dependencyTaskId =
            body.dependencyTaskId === null ||
            body.dependencyTaskId === ""
                ? null
                : Number(body.dependencyTaskId);

        if (
            dependencyTaskId !== null &&
            !Number.isInteger(dependencyTaskId)
        ) {
            return jsonResponse(
                {
                    success: false,
                    message: "Invalid dependency task."
                },
                422,
                request,
                env
            );
        }

        if (dependencyTaskId === taskId) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "A production task cannot depend on itself."
                },
                422,
                request,
                env
            );
        }

        if (dependencyTaskId !== null) {
            const dependency = await env.DB.prepare(`
                SELECT id
                FROM production_schedule_tasks
                WHERE id = ?
                  AND order_id = ?
                LIMIT 1
            `).bind(
                dependencyTaskId,
                order.id
            ).first();

            if (!dependency) {
                return jsonResponse(
                    {
                        success: false,
                        message:
                            "The selected dependency does not belong to this order."
                    },
                    422,
                    request,
                    env
                );
            }
        }
    }

    /*
     * Planned dates.
     */
    const requestedPlannedStart =
        body.plannedStartDate !== undefined
            ? body.plannedStartDate
            : existing.planned_start_date;

    const requestedPlannedEnd =
        body.plannedEndDate !== undefined
            ? body.plannedEndDate
            : existing.planned_end_date;

    const plannedStartDate =
        requestedPlannedStart === null ||
        requestedPlannedStart === ""
            ? null
            : normaliseScheduleDate(
                requestedPlannedStart
            );

    const plannedEndDate =
        requestedPlannedEnd === null ||
        requestedPlannedEnd === ""
            ? null
            : normaliseScheduleDate(
                requestedPlannedEnd
            );

    if (
        requestedPlannedStart &&
        !plannedStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned start date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    if (
        requestedPlannedEnd &&
        !plannedEndDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned end date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    if (
        plannedStartDate &&
        plannedEndDate &&
        plannedEndDate < plannedStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Planned end date cannot be before the start date."
            },
            422,
            request,
            env
        );
    }

    /*
     * Actual dates.
     */
    const requestedActualStart =
        body.actualStartDate !== undefined
            ? body.actualStartDate
            : existing.actual_start_date;

    const requestedActualEnd =
        body.actualEndDate !== undefined
            ? body.actualEndDate
            : existing.actual_end_date;

    let actualStartDate =
        requestedActualStart === null ||
        requestedActualStart === ""
            ? null
            : normaliseScheduleDate(
                requestedActualStart
            );

    let actualEndDate =
        requestedActualEnd === null ||
        requestedActualEnd === ""
            ? null
            : normaliseScheduleDate(
                requestedActualEnd
            );

    if (
        requestedActualStart &&
        !actualStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Actual start date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    if (
        requestedActualEnd &&
        !actualEndDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Actual end date must use YYYY-MM-DD."
            },
            422,
            request,
            env
        );
    }

    const status =
        body.status !== undefined
            ? normaliseProductionTaskStatus(
                body.status
            )
            : existing.status;

    const priority =
        body.priority !== undefined
            ? normaliseProductionTaskPriority(
                body.priority
            )
            : existing.priority;

    let progress =
        body.progress !== undefined
            ? normaliseProductionTaskProgress(
                body.progress
            )
            : Number(existing.progress || 0);

    const now = new Date().toISOString();
    const today = now.slice(0, 10);

    /*
     * Automatically maintain actual dates where useful.
     */
    if (
        status === "in_progress" &&
        !actualStartDate
    ) {
        actualStartDate = today;
    }

    if (status === "completed") {
        progress = 100;

        if (!actualStartDate) {
            actualStartDate = today;
        }

        if (!actualEndDate) {
            actualEndDate = today;
        }
    }

    if (
        actualStartDate &&
        actualEndDate &&
        actualEndDate < actualStartDate
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Actual end date cannot be before the actual start date."
            },
            422,
            request,
            env
        );
    }

    const sortOrder =
        body.sortOrder !== undefined
            ? Math.max(
                0,
                Math.round(
                    Number(body.sortOrder) || 0
                )
            )
            : Number(existing.sort_order || 0);

    await env.DB.prepare(`
        UPDATE production_schedule_tasks
        SET
            order_item_id = ?,
            task_key = ?,
            task_name = ?,
            task_type = ?,
            status = ?,
            priority = ?,
            assigned_to = ?,
            planned_start_date = ?,
            planned_end_date = ?,
            actual_start_date = ?,
            actual_end_date = ?,
            progress = ?,
            dependency_task_id = ?,
            sort_order = ?,
            notes = ?,
            updated_at = ?
        WHERE id = ?
          AND order_id = ?
    `).bind(
        orderItemId,

        body.taskKey !== undefined
            ? text(body.taskKey) || null
            : existing.task_key,

        taskName,

        body.taskType !== undefined
            ? text(body.taskType) || null
            : existing.task_type,

        status,
        priority,

        body.assignedTo !== undefined
            ? text(body.assignedTo) || null
            : existing.assigned_to,

        plannedStartDate,
        plannedEndDate,

        actualStartDate,
        actualEndDate,

        progress,
        dependencyTaskId,
        sortOrder,

        body.notes !== undefined
            ? text(body.notes) || null
            : existing.notes,

        now,
        taskId,
        order.id
    ).run();

    const changes = [];

    if (taskName !== existing.task_name) {
        changes.push(
            `Task renamed to ${taskName}.`
        );
    }

    if (status !== existing.status) {
        changes.push(
            `Status changed from ${existing.status} to ${status}.`
        );
    }

    if (
        progress !==
        Number(existing.progress || 0)
    ) {
        changes.push(
            `Progress changed to ${progress}%.`
        );
    }

    if (
        plannedStartDate !==
            existing.planned_start_date ||
        plannedEndDate !==
            existing.planned_end_date
    ) {
        changes.push(
            "Production dates were updated."
        );
    }

    await recordOrderActivity(env.DB, {
        orderId: order.id,
        activityType: "schedule_task_updated",
        title: "Production task updated",
        details: changes.length
            ? `${taskName}: ${changes.join(" ")}`
            : `${taskName} was updated.`,
        createdAt: now
    });

    const updated = await env.DB.prepare(`
        SELECT
            pst.*,
            oi.item_order,
            oi.description AS item_description,
            dependency.task_name
                AS dependency_task_name
        FROM production_schedule_tasks pst

        LEFT JOIN order_items oi
            ON oi.id = pst.order_item_id

        LEFT JOIN production_schedule_tasks dependency
            ON dependency.id =
                pst.dependency_task_id
            AND dependency.order_id =
                pst.order_id

        WHERE pst.id = ?
          AND pst.order_id = ?

        LIMIT 1
    `).bind(
        taskId,
        order.id
    ).first();

    return jsonResponse(
        {
            success: true,
            message:
                "Production task updated.",
            task: {
                id: updated.id,

                orderId: updated.order_id,
                orderItemId:
                    updated.order_item_id,

                itemOrder:
                    updated.item_order,
                itemDescription:
                    updated.item_description,

                taskKey:
                    updated.task_key,
                taskName:
                    updated.task_name,
                taskType:
                    updated.task_type,

                status:
                    updated.status,
                priority:
                    updated.priority,
                assignedTo:
                    updated.assigned_to,

                plannedStartDate:
                    updated.planned_start_date,
                plannedEndDate:
                    updated.planned_end_date,

                actualStartDate:
                    updated.actual_start_date,
                actualEndDate:
                    updated.actual_end_date,

                progress:
                    Number(
                        updated.progress || 0
                    ),

                dependencyTaskId:
                    updated.dependency_task_id,
                dependencyTaskName:
                    updated.dependency_task_name,

                sortOrder:
                    Number(
                        updated.sort_order || 0
                    ),

                notes:
                    updated.notes,

                createdAt:
                    updated.created_at,
                updatedAt:
                    updated.updated_at
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminOrderScheduleDelete(
    request,
    env,
    orderReference,
    taskId
) {
    const order = await env.DB.prepare(`
        SELECT
            id,
            order_reference
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const existing = await env.DB.prepare(`
        SELECT
            id,
            task_name
        FROM production_schedule_tasks
        WHERE id = ?
          AND order_id = ?
        LIMIT 1
    `).bind(
        taskId,
        order.id
    ).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Production task not found."
            },
            404,
            request,
            env
        );
    }

    /*
     * Clear dependencies from tasks that point to this task.
     *
     * The FK is already ON DELETE SET NULL,
     * but doing this explicitly keeps the behaviour obvious
     * and avoids relying entirely on FK enforcement.
     */
    await env.DB.prepare(`
        UPDATE production_schedule_tasks
        SET
            dependency_task_id = NULL,
            updated_at = ?
        WHERE order_id = ?
          AND dependency_task_id = ?
    `).bind(
        new Date().toISOString(),
        order.id,
        taskId
    ).run();

    await env.DB.prepare(`
        DELETE FROM production_schedule_tasks
        WHERE id = ?
          AND order_id = ?
    `).bind(
        taskId,
        order.id
    ).run();

    const now = new Date().toISOString();

    await recordOrderActivity(env.DB, {
        orderId: order.id,
        activityType: "schedule_task_deleted",
        title: "Production task removed",
        details:
            `${existing.task_name} was removed from the production schedule.`,
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Production task deleted.",
            taskId
        },
        200,
        request,
        env
    );
}

async function handleAdminStats(request, env) {
    const totals = await env.DB.prepare(`
        SELECT
            COUNT(*) AS total,
            SUM(CASE
                WHEN submission_type = 'project'
                 AND COALESCE(json_extract(payload_json, '$.request_type'), '') != 'quotation_request'
                THEN 1 ELSE 0 END
            ) AS projects,
            SUM(CASE
                WHEN submission_type = 'project'
                 AND json_extract(payload_json, '$.request_type') = 'quotation_request'
                THEN 1 ELSE 0 END
            ) AS quotation_requests,
            SUM(CASE WHEN submission_type = 'sample_request' THEN 1 ELSE 0 END) AS samples,
            SUM(CASE WHEN submission_type = 'contact' THEN 1 ELSE 0 END) AS contacts,
            SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_count,
            SUM(CASE WHEN status = 'reviewing' THEN 1 ELSE 0 END) AS reviewing,
            SUM(CASE WHEN status = 'quoted' THEN 1 ELSE 0 END) AS quoted,
            SUM(CASE WHEN status = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
            SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won,
            SUM(CASE WHEN status = 'lost' THEN 1 ELSE 0 END) AS lost,
            SUM(CASE WHEN email_status = 'failed' THEN 1 ELSE 0 END) AS email_failed
        FROM submissions
    `).first();

    const recent = await env.DB.prepare(`
        SELECT
            reference,
            submission_type,
            status,
            brand_name,
            customer_name,
            created_at
        FROM submissions
        ORDER BY created_at DESC
        LIMIT 5
    `).all();

    return jsonResponse(
        {
            success: true,
            stats: {
                total: Number(totals?.total || 0),
                projects: Number(totals?.projects || 0),
                quotationRequests: Number(totals?.quotation_requests || 0),
                samples: Number(totals?.samples || 0),
                contacts: Number(totals?.contacts || 0),
                new: Number(totals?.new_count || 0),
                reviewing: Number(totals?.reviewing || 0),
                quoted: Number(totals?.quoted || 0),
                followUp: Number(totals?.follow_up || 0),
                won: Number(totals?.won || 0),
                lost: Number(totals?.lost || 0),
                emailFailed: Number(totals?.email_failed || 0)
            },
            recent: recent.results || []
        },
        200,
        request,
        env
    );
}

async function handleAdminSubmissionList(request, env, url) {
    const allowedStatuses = new Set([
        "new",
        "reviewing",
        "quoted",
        "follow_up",
        "won",
        "lost",
        "archived",
        "sample_requested",
        "sample_quoted",
        "sample_paid",
        "sample_in_production",
        "sample_ready",
        "sample_approved",
        "sample_revision"
    ]);

    const allowedTypes = new Set([
        "project",
        "quotation_request",
        "sample_request",
        "contact"
    ]);
    const requestedStatus = text(url.searchParams.get("status"));
    const requestedType = text(url.searchParams.get("type"));
    const search = text(url.searchParams.get("search")).slice(0, 100);
    const limit = Math.min(
        Math.max(Number(url.searchParams.get("limit")) || 25, 1),
        100
    );
    const offset = Math.max(
        Number(url.searchParams.get("offset")) || 0,
        0
    );

    const where = [];
    const bindings = [];

    if (allowedStatuses.has(requestedStatus)) {
        where.push("status = ?");
        bindings.push(requestedStatus);
    }

    if (requestedType === "quotation_request") {
        /*
         * Keep the production submissions schema unchanged.
         * Website quotation requests are stored as project submissions with a
         * payload marker, then exposed to the CRM as their own virtual type.
         */
        where.push(
            "submission_type = 'project' AND json_extract(payload_json, '$.request_type') = 'quotation_request'"
        );
    } else if (requestedType === "project") {
        where.push(
            "submission_type = 'project' AND COALESCE(json_extract(payload_json, '$.request_type'), '') != 'quotation_request'"
        );
    } else if (allowedTypes.has(requestedType)) {
        where.push("submission_type = ?");
        bindings.push(requestedType);
    }

    if (search) {
        where.push(`(
            reference LIKE ? OR
            brand_name LIKE ? OR
            customer_name LIKE ? OR
            email LIKE ? OR
            phone LIKE ?
        )`);

        const term = `%${search}%`;
        bindings.push(term, term, term, term, term);
    }

    const whereSql = where.length
        ? `WHERE ${where.join(" AND ")}`
        : "";

    const countResult = await env.DB.prepare(`
        SELECT COUNT(*) AS total
        FROM submissions
        ${whereSql}
    `).bind(...bindings).first();

    const rows = await env.DB.prepare(`
        SELECT
            id,
            reference,
            submission_type,
            CASE
                WHEN submission_type = 'project'
                 AND json_extract(payload_json, '$.request_type') = 'quotation_request'
                THEN 'quotation_request'
                ELSE submission_type
            END AS display_type,
            status,
            customer_name,
            brand_name,
            email,
            phone,
            summary,
            email_status,
            created_at,
            updated_at
        FROM submissions
        ${whereSql}
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?
    `).bind(...bindings, limit, offset).all();

    return jsonResponse(
        {
            success: true,
            submissions: rows.results || [],
            pagination: {
                total: Number(countResult?.total || 0),
                limit,
                offset
            }
        },
        200,
        request,
        env
    );
}


async function handleAdminSampleAttachment(request, env, reference) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message: "Attachment storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const submission = await env.DB.prepare(`
        SELECT payload_json
        FROM submissions
        WHERE reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    let payload = {};

    try {
        payload = JSON.parse(submission.payload_json || "{}");
    } catch (_) {
        payload = {};
    }

    const attachment = payload?.attachment;

    if (!attachment?.objectKey) {
        return jsonResponse(
            {
                success: false,
                message: "No sample attachment was supplied."
            },
            404,
            request,
            env
        );
    }

    const object = await env.ARTWORK_BUCKET.get(
        attachment.objectKey
    );

    if (!object) {
        return jsonResponse(
            {
                success: false,
                message: "The sample attachment could not be found."
            },
            404,
            request,
            env
        );
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set(
        "Content-Type",
        attachment.contentType ||
            headers.get("Content-Type") ||
            "application/octet-stream"
    );
    headers.set(
        "Content-Disposition",
        `inline; filename="${String(
            attachment.originalName || "sample-reference"
        ).replace(/["\r\n]/g, "_")}"`
    );
    headers.set("Cache-Control", "private, no-store");

    return new Response(object.body, {
        status: 200,
        headers
    });
}

async function handleAdminSubmissionDetail(request, env, reference) {
    const submission = await env.DB.prepare(`
        SELECT *
        FROM submissions
        WHERE reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    let payload = {};

    try {
        payload = JSON.parse(submission.payload_json || "{}");
    } catch (error) {
        console.error("Could not parse submission payload", {
            reference,
            error
        });
    }

    delete submission.payload_json;

    return jsonResponse(
        {
            success: true,
            submission: {
                ...submission,
                payload
            }
        },
        200,
        request,
        env
    );
}


async function handleAdminArtworkList(request, env, reference) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message: "Artwork storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const submission = await getSubmissionWithPayload(
        env.DB,
        reference
    );

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const uploadId = getSubmissionArtworkUploadId(
        submission.payload
    );

    await ensureArtworkReviewTable(env.DB);

    const reviewRow = await env.DB.prepare(`
        SELECT
            status,
            notes,
            reviewed_by,
            reviewed_at,
            updated_at
        FROM project_artwork_reviews
        WHERE project_reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!uploadId) {
        return jsonResponse(
            {
                success: true,
                files: [],
                review: normaliseArtworkReviewRow(reviewRow)
            },
            200,
            request,
            env
        );
    }

    const prefix = `incoming/${uploadId}/`;
    const listedObjects = [];
    let cursor;

    do {
        const result = await env.ARTWORK_BUCKET.list({
            prefix,
            cursor,
            limit: 1000,
            include: ["httpMetadata", "customMetadata"]
        });

        listedObjects.push(...(result.objects || []));
        cursor = result.truncated ? result.cursor : undefined;
    } while (cursor);

    const allowedKeys = getSubmissionArtworkObjectKeys(
        submission.payload
    );

    const files = listedObjects
        .filter(object => (
            !allowedKeys.size ||
            allowedKeys.has(object.key)
        ))
        .map(object => {
            const extension = getArtworkExtension(object.key);
            const originalName =
                text(object.customMetadata?.originalName) ||
                object.key.split("/").pop() ||
                "Artwork file";

            return {
                key: object.key,
                name: originalName,
                extension,
                size: Number(object.size || 0),
                uploadedAt:
                    text(object.customMetadata?.uploadedAt) ||
                    object.uploaded?.toISOString?.() ||
                    null,
                contentType:
                    text(object.httpMetadata?.contentType) ||
                    artworkContentTypeFromExtension(extension),
                kind: artworkFileKind(extension),
                previewable:
                    ["jpg", "jpeg", "png", "webp", "pdf"].includes(extension),
                thumbnailable:
                    ["jpg", "jpeg", "png", "webp"].includes(extension)
            };
        })
        .sort((left, right) => (
            String(left.name).localeCompare(String(right.name))
        ));

    return jsonResponse(
        {
            success: true,
            files,
            review: normaliseArtworkReviewRow(reviewRow)
        },
        200,
        request,
        env
    );
}

async function handleAdminArtworkFile(
    request,
    env,
    url,
    reference
) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message: "Artwork storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const submission = await getSubmissionWithPayload(
        env.DB,
        reference
    );

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const uploadId = getSubmissionArtworkUploadId(
        submission.payload
    );
    const key = text(url.searchParams.get("key"));

    if (
        !uploadId ||
        !key ||
        !key.startsWith(`incoming/${uploadId}/`) ||
        key.includes("..") ||
        key.includes("\\")
    ) {
        return jsonResponse(
            {
                success: false,
                message: "The requested artwork file is invalid."
            },
            400,
            request,
            env
        );
    }

    const allowedKeys = getSubmissionArtworkObjectKeys(
        submission.payload
    );

    if (allowedKeys.size && !allowedKeys.has(key)) {
        return jsonResponse(
            {
                success: false,
                message: "This artwork file does not belong to the project."
            },
            403,
            request,
            env
        );
    }

    const object = await env.ARTWORK_BUCKET.get(key);

    if (!object) {
        return jsonResponse(
            {
                success: false,
                message: "Artwork file not found."
            },
            404,
            request,
            env
        );
    }

    const extension = getArtworkExtension(key);
    const originalName =
        text(object.customMetadata?.originalName) ||
        key.split("/").pop() ||
        "luxsome-artwork";
    const requestedDisposition =
        text(url.searchParams.get("disposition")) === "inline"
            ? "inline"
            : "attachment";
    const mayDisplayInline =
        ["jpg", "jpeg", "png", "webp", "pdf"].includes(extension);
    const disposition =
        requestedDisposition === "inline" && mayDisplayInline
            ? "inline"
            : "attachment";

            const headers = new Headers();

            /*
             * Copy the content metadata saved with the R2 object.
             */
            object.writeHttpMetadata(headers);
            
            /*
             * Add CORS headers because this is a raw file response.
             * jsonResponse() normally does this for JSON responses,
             * but this endpoint returns the R2 object body directly.
             */
            const responseCorsHeaders = corsHeaders(
                request.headers.get("Origin")
            );
            
            Object.entries(responseCorsHeaders).forEach(
                ([headerName, headerValue]) => {
                    headers.set(headerName, headerValue);
                }
            );
            
            /*
             * Allow the browser to read download-related headers.
             */
            headers.set(
                "Access-Control-Expose-Headers",
                "Content-Disposition, Content-Length, Content-Type"
            );
            
            headers.set(
                "Content-Type",
                headers.get("Content-Type") ||
                artworkContentTypeFromExtension(extension)
            );
            
            headers.set(
                "Content-Disposition",
                `${disposition}; filename*=UTF-8''${encodeURIComponent(originalName)}`
            );
            
            headers.set(
                "Cache-Control",
                "private, max-age=60"
            );
            
            headers.set(
                "X-Content-Type-Options",
                "nosniff"
            );
            
            if (disposition === "inline") {
                headers.set(
                    "Content-Security-Policy",
                    "default-src 'none'; img-src 'self' data: blob:; " +
                    "style-src 'unsafe-inline'; sandbox"
                );
            }
            
            return new Response(
                object.body,
                {
                    status: 200,
                    headers
                }
            );
}

async function handleAdminArtworkReviewUpdate(
    request,
    env,
    reference
) {
    const submission = await env.DB.prepare(`
        SELECT reference
        FROM submissions
        WHERE reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const allowedStatuses = new Set([
        "pending_review",
        "reviewing",
        "needs_changes",
        "approved",
        "production_ready"
    ]);
    const status = text(body.status);

    if (!allowedStatuses.has(status)) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid artwork review status."
            },
            422,
            request,
            env
        );
    }

    const notes = text(body.notes).slice(0, 4000);
    const reviewedBy = text(body.reviewedBy).slice(0, 120);
    const now = new Date().toISOString();
    const reviewedAt =
        status === "pending_review"
            ? null
            : now;

    await ensureArtworkReviewTable(env.DB);

    await env.DB.prepare(`
        INSERT INTO project_artwork_reviews (
            project_reference,
            status,
            notes,
            reviewed_by,
            reviewed_at,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_reference) DO UPDATE SET
            status = excluded.status,
            notes = excluded.notes,
            reviewed_by = excluded.reviewed_by,
            reviewed_at = excluded.reviewed_at,
            updated_at = excluded.updated_at
    `).bind(
        reference,
        status,
        notes || null,
        reviewedBy || null,
        reviewedAt,
        now,
        now
    ).run();

    return jsonResponse(
        {
            success: true,
            message: "Artwork review saved.",
            review: {
                status,
                notes,
                reviewedBy,
                reviewedAt,
                updatedAt: now
            }
        },
        200,
        request,
        env
    );
}

async function getSubmissionWithPayload(db, reference) {
    const submission = await db.prepare(`
        SELECT reference, submission_type, payload_json
        FROM submissions
        WHERE reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!submission) return null;

    let payload = {};

    try {
        payload = JSON.parse(submission.payload_json || "{}");
    } catch (_) {
        payload = {};
    }

    return {
        ...submission,
        payload
    };
}

function getSubmissionArtworkUploadId(payload) {
    const direct = normaliseArtworkUploadId(
        payload?.artwork_upload_id
    );

    if (direct) return direct;

    const configuration = parseProjectConfiguration(payload);

    return normaliseArtworkUploadId(
        configuration?.artwork_upload_id
    );
}

function getSubmissionArtworkObjectKeys(payload) {
    const configuration = parseProjectConfiguration(payload);
    const value =
        payload?.artwork_object_keys ||
        configuration?.artwork_object_keys ||
        "";

    const keys = Array.isArray(value)
        ? value
        : String(value)
            .split(",")
            .map(item => item.trim())
            .filter(Boolean);

    return new Set(
        keys.filter(key => key.startsWith("incoming/"))
    );
}


function getSubmissionStructureContext(payload) {
    const configuration =
        parseProjectConfiguration(payload);

    const uploadId =
        normaliseArtworkUploadId(
            payload?.custom_box_upload_id ||
            configuration?.custom_box_upload_id
        );

    const rawKeys =
        payload?.custom_box_object_keys ||
        configuration?.custom_box_object_keys ||
        "";

    const keys =
        Array.isArray(rawKeys)
            ? rawKeys
            : String(rawKeys)
                .split(",")
                .map(item => item.trim())
                .filter(Boolean);

    const objectKeys =
        new Set(
            keys.filter(
                key =>
                    key.startsWith(
                        "incoming/"
                    )
            )
        );

    const boxStyle =
        text(
            payload?.box_style ||
            configuration?.box_style ||
            payload?.custom_box_style ||
            configuration?.custom_box_style
        );

    const notes =
        text(
            payload?.custom_box_structure_notes ||
            configuration?.custom_box_structure_notes
        );

    return {
        uploadId,
        objectKeys,
        boxStyle,
        notes,
        hasCustomStructure:
            boxStyle
                .trim()
                .toLowerCase() ===
                "custom box structure" ||
            Boolean(uploadId)
    };
}

async function ensureStructureReviewTable(db) {
    await db.prepare(`
        CREATE TABLE IF NOT EXISTS project_structure_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_reference TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL DEFAULT 'pending_review',
            notes TEXT,
            reviewed_by TEXT,
            reviewed_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (project_reference)
                REFERENCES submissions(reference)
                ON DELETE CASCADE
        )
    `).run();

    await db.prepare(`
        CREATE INDEX IF NOT EXISTS
            idx_project_structure_reviews_reference
        ON project_structure_reviews(project_reference)
    `).run();
}

function normaliseStructureReviewRow(row) {
    return {
        status:
            text(row?.status) ||
            "pending_review",
        notes:
            text(row?.notes),
        reviewedBy:
            text(row?.reviewed_by),
        reviewedAt:
            row?.reviewed_at || null,
        updatedAt:
            row?.updated_at || null
    };
}

function serialiseArtworkObject(object) {
    const extension =
        getArtworkExtension(object.key);

    const originalName =
        text(
            object.customMetadata
                ?.originalName
        ) ||
        object.key.split("/").pop() ||
        "Uploaded file";

    return {
        key: object.key,
        name: originalName,
        extension,
        size:
            Number(object.size || 0),
        uploadedAt:
            text(
                object.customMetadata
                    ?.uploadedAt
            ) ||
            object.uploaded
                ?.toISOString?.() ||
            null,
        contentType:
            text(
                object.httpMetadata
                    ?.contentType
            ) ||
            artworkContentTypeFromExtension(
                extension
            ),
        kind:
            artworkFileKind(
                extension
            ),
        previewable:
            [
                "jpg",
                "jpeg",
                "png",
                "webp",
                "pdf"
            ].includes(
                extension
            ),
        thumbnailable:
            [
                "jpg",
                "jpeg",
                "png",
                "webp"
            ].includes(
                extension
            )
    };
}

async function listArtworkObjectsByUploadId(
    bucket,
    uploadId,
    allowedKeys
) {
    const prefix =
        `incoming/${uploadId}/`;

    const listedObjects = [];
    let cursor;

    do {
        const result =
            await bucket.list({
                prefix,
                cursor,
                limit: 1000,
                include: [
                    "httpMetadata",
                    "customMetadata"
                ]
            });

        listedObjects.push(
            ...(result.objects || [])
        );

        cursor =
            result.truncated
                ? result.cursor
                : undefined;
    } while (cursor);

    return listedObjects
        .filter(object => (
            !allowedKeys.size ||
            allowedKeys.has(object.key)
        ))
        .map(serialiseArtworkObject)
        .sort((left, right) => (
            String(left.name)
                .localeCompare(
                    String(right.name)
                )
        ));
}

async function handleAdminStructureList(
    request,
    env,
    reference
) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Artwork storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const submission =
        await getSubmissionWithPayload(
            env.DB,
            reference
        );

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const structure =
        getSubmissionStructureContext(
            submission.payload
        );

    await ensureStructureReviewTable(
        env.DB
    );

    const reviewRow =
        await env.DB.prepare(`
            SELECT
                status,
                notes,
                reviewed_by,
                reviewed_at,
                updated_at
            FROM project_structure_reviews
            WHERE project_reference = ?
            LIMIT 1
        `).bind(reference).first();

    if (!structure.uploadId) {
        return jsonResponse(
            {
                success: true,
                files: [],
                structure: {
                    boxStyle:
                        structure.boxStyle,
                    notes:
                        structure.notes,
                    hasCustomStructure:
                        structure.hasCustomStructure
                },
                review:
                    normaliseStructureReviewRow(
                        reviewRow
                    )
            },
            200,
            request,
            env
        );
    }

    const files =
        await listArtworkObjectsByUploadId(
            env.ARTWORK_BUCKET,
            structure.uploadId,
            structure.objectKeys
        );

    return jsonResponse(
        {
            success: true,
            files,
            structure: {
                boxStyle:
                    structure.boxStyle,
                notes:
                    structure.notes,
                hasCustomStructure:
                    structure.hasCustomStructure
            },
            review:
                normaliseStructureReviewRow(
                    reviewRow
                )
        },
        200,
        request,
        env
    );
}

async function handleAdminStructureFile(
    request,
    env,
    url,
    reference
) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Artwork storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const submission =
        await getSubmissionWithPayload(
            env.DB,
            reference
        );

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const structure =
        getSubmissionStructureContext(
            submission.payload
        );

    const key =
        text(
            url.searchParams.get(
                "key"
            )
        );

    if (
        !structure.uploadId ||
        !key ||
        !key.startsWith(
            `incoming/${structure.uploadId}/`
        ) ||
        key.includes("..") ||
        key.includes("\\")
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "The requested structural file is invalid."
            },
            400,
            request,
            env
        );
    }

    if (
        structure.objectKeys.size &&
        !structure.objectKeys.has(key)
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This structural file does not belong to the project."
            },
            403,
            request,
            env
        );
    }

    const object =
        await env.ARTWORK_BUCKET.get(
            key
        );

    if (!object) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Structural file not found."
            },
            404,
            request,
            env
        );
    }

    const extension =
        getArtworkExtension(key);

    const originalName =
        text(
            object.customMetadata
                ?.originalName
        ) ||
        key.split("/").pop() ||
        "structural-file";

    const requestedDisposition =
        text(
            url.searchParams.get(
                "disposition"
            )
        ).toLowerCase();

    const disposition =
        requestedDisposition ===
        "attachment"
            ? "attachment"
            : "inline";

    const headers =
        new Headers();

    object.writeHttpMetadata(
        headers
    );

    headers.set(
        "Content-Type",
        headers.get(
            "Content-Type"
        ) ||
        artworkContentTypeFromExtension(
            extension
        )
    );

    headers.set(
        "Content-Disposition",
        `${disposition}; filename="${safeDownloadName(originalName)}"`
    );

    headers.set(
        "Cache-Control",
        "private, no-store"
    );

    const origin =
        request.headers.get(
            "Origin"
        );

    if (
        isAllowedOrigin(
            origin,
            env
        )
    ) {
        for (
            const [
                header,
                value
            ] of Object.entries(
                corsHeaders(origin)
            )
        ) {
            headers.set(
                header,
                value
            );
        }
    }

    return new Response(
        object.body,
        {
            status: 200,
            headers
        }
    );
}


async function ensureSampleReviewTable(db) {
    await db.prepare(`
        CREATE TABLE IF NOT EXISTS sample_request_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            submission_reference TEXT NOT NULL UNIQUE,
            decision TEXT NOT NULL DEFAULT 'pending_review',
            internal_notes TEXT,
            customer_message TEXT,
            scope_reason TEXT,
            reviewed_by TEXT,
            reviewed_at TEXT,
            email_status TEXT NOT NULL DEFAULT 'not_sent',
            email_sent_at TEXT,
            email_send_count INTEGER NOT NULL DEFAULT 0,
            resend_email_id TEXT,
            email_error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (submission_reference)
                REFERENCES submissions(reference)
                ON DELETE CASCADE
        )
    `).run();

    await db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_sample_request_reviews_reference
        ON sample_request_reviews(submission_reference)
    `).run();
}

function normaliseSampleReviewRow(row) {
    return {
        decision: text(row?.decision) || "pending_review",
        internalNotes: text(row?.internal_notes),
        customerMessage: text(row?.customer_message),
        scopeReason: text(row?.scope_reason),
        reviewedBy: text(row?.reviewed_by),
        reviewedAt: row?.reviewed_at || null,
        emailStatus: text(row?.email_status) || "not_sent",
        emailSentAt: row?.email_sent_at || null,
        emailSendCount: Number(row?.email_send_count || 0),
        emailId: text(row?.resend_email_id),
        emailError: text(row?.email_error),
        updatedAt: row?.updated_at || null
    };
}

async function getSampleSubmissionForReview(db, reference) {
    const submission = await db.prepare(`
        SELECT
            reference,
            submission_type,
            status,
            customer_name,
            brand_name,
            email,
            phone,
            payload_json
        FROM submissions
        WHERE reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!submission) return null;

    const isSample =
        submission.submission_type === "sample_request" ||
        String(submission.status || "").startsWith("sample_");

    if (!isSample) return { ...submission, isSample: false, payload: {} };

    let payload = {};
    try {
        payload = JSON.parse(submission.payload_json || "{}");
    } catch (_) {
        payload = {};
    }

    return { ...submission, isSample: true, payload };
}

function validateSampleReviewDecision(body, { forEmail = false } = {}) {
    const allowed = new Set([
        "pending_review",
        "ready_for_sample_quote",
        "needs_clarification",
        "cannot_proceed_production",
        "cannot_proceed_scope"
    ]);

    const decision = text(body?.decision);
    const internalNotes = text(body?.internalNotes).slice(0, 4000);
    const customerMessage = text(body?.customerMessage).slice(0, 2000);
    const scopeReason = text(body?.scopeReason).slice(0, 120);
    const reviewedBy = text(body?.reviewedBy).slice(0, 120);

    if (!allowed.has(decision)) {
        return { error: "Please select a valid sample review decision." };
    }

    if (forEmail && decision === "pending_review") {
        return { error: "A pending review cannot be emailed to the customer." };
    }

    if (
        ["needs_clarification", "cannot_proceed_production"].includes(decision) &&
        !customerMessage
    ) {
        return {
            error:
                "A customer-facing message is required for this review decision."
        };
    }

    if (decision === "cannot_proceed_scope" && !scopeReason) {
        return {
            error:
                "Select the private internal scope classification before continuing."
        };
    }

    return {
        data: {
            decision,
            internalNotes,
            customerMessage:
                decision === "cannot_proceed_scope"
                    ? ""
                    : customerMessage,
            scopeReason:
                decision === "cannot_proceed_scope"
                    ? scopeReason
                    : "",
            reviewedBy
        }
    };
}

async function readSampleReview(db, reference) {
    await ensureSampleReviewTable(db);

    return await db.prepare(`
        SELECT *
        FROM sample_request_reviews
        WHERE submission_reference = ?
        LIMIT 1
    `).bind(reference).first();
}

async function saveSampleReviewRecord(db, reference, data, options = {}) {
    await ensureSampleReviewTable(db);

    const existing = await readSampleReview(db, reference);
    const now = options.now || new Date().toISOString();
    const reviewedAt =
        data.decision === "pending_review"
            ? null
            : now;

    const emailStatus =
        options.emailStatus ??
        text(existing?.email_status) ??
        "not_sent";

    const emailSentAt =
        options.emailSentAt !== undefined
            ? options.emailSentAt
            : existing?.email_sent_at || null;

    const emailSendCount =
        options.emailSendCount !== undefined
            ? options.emailSendCount
            : Number(existing?.email_send_count || 0);

    const emailId =
        options.emailId !== undefined
            ? options.emailId
            : text(existing?.resend_email_id) || null;

    const emailError =
        options.emailError !== undefined
            ? options.emailError
            : text(existing?.email_error) || null;

    await db.prepare(`
        INSERT INTO sample_request_reviews (
            submission_reference,
            decision,
            internal_notes,
            customer_message,
            scope_reason,
            reviewed_by,
            reviewed_at,
            email_status,
            email_sent_at,
            email_send_count,
            resend_email_id,
            email_error,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(submission_reference) DO UPDATE SET
            decision = excluded.decision,
            internal_notes = excluded.internal_notes,
            customer_message = excluded.customer_message,
            scope_reason = excluded.scope_reason,
            reviewed_by = excluded.reviewed_by,
            reviewed_at = excluded.reviewed_at,
            email_status = excluded.email_status,
            email_sent_at = excluded.email_sent_at,
            email_send_count = excluded.email_send_count,
            resend_email_id = excluded.resend_email_id,
            email_error = excluded.email_error,
            updated_at = excluded.updated_at
    `).bind(
        reference,
        data.decision,
        data.internalNotes || null,
        data.customerMessage || null,
        data.scopeReason || null,
        data.reviewedBy || null,
        reviewedAt,
        emailStatus || "not_sent",
        emailSentAt,
        emailSendCount,
        emailId,
        emailError,
        now,
        now
    ).run();

    return await readSampleReview(db, reference);
}

async function handleAdminSampleReviewGet(request, env, reference) {
    const submission = await getSampleSubmissionForReview(env.DB, reference);

    if (!submission) {
        return jsonResponse(
            { success: false, message: "Submission not found." },
            404, request, env
        );
    }

    if (!submission.isSample) {
        return jsonResponse(
            {
                success: false,
                message: "Sample review is only available for sample requests."
            },
            422, request, env
        );
    }

    const row = await readSampleReview(env.DB, reference);

    return jsonResponse(
        {
            success: true,
            review: normaliseSampleReviewRow(row)
        },
        200, request, env
    );
}

async function handleAdminSampleReviewUpdate(request, env, reference) {
    const submission = await getSampleSubmissionForReview(env.DB, reference);

    if (!submission) {
        return jsonResponse(
            { success: false, message: "Submission not found." },
            404, request, env
        );
    }

    if (!submission.isSample) {
        return jsonResponse(
            {
                success: false,
                message: "Sample review is only available for sample requests."
            },
            422, request, env
        );
    }

    const body = await request.json().catch(() => ({}));
    const validation = validateSampleReviewDecision(body);

    if (validation.error) {
        return jsonResponse(
            { success: false, message: validation.error },
            422, request, env
        );
    }

    const row = await saveSampleReviewRecord(
        env.DB,
        reference,
        validation.data
    );

    return jsonResponse(
        {
            success: true,
            message: "Sample review decision saved.",
            review: normaliseSampleReviewRow(row)
        },
        200, request, env
    );
}

function buildSampleReviewEmail({
    submission,
    decision,
    customerMessage
}) {
    const recipientName =
        text(submission.customer_name) ||
        text(submission.brand_name) ||
        "there";

    const reference = text(submission.reference);

    const subjects = {
        ready_for_sample_quote:
            `Your Luxsome sample request can proceed — ${reference}`,
        needs_clarification:
            `We need a few details for your sample request — ${reference}`,
        cannot_proceed_production:
            `Update on your Luxsome sample request — ${reference}`,
        cannot_proceed_scope:
            `Update on your Luxsome Packaging request — ${reference}`
    };

    let mainCopy = "";
    let messageBlock = "";

    if (decision === "ready_for_sample_quote") {
        mainCopy =
            "We’ve completed our review of your sample request and are pleased to confirm that it can proceed to the sample-production quotation stage.";

        if (customerMessage) {
            messageBlock = `
                <div style="margin:22px 0;padding:16px 18px;background:#f8f4ef;border-left:3px solid #2e1c15;">
                    ${escapeHtml(customerMessage).replace(/\n/g, "<br>")}
                </div>
            `;
        }

        mainCopy +=
            " Our team will now prepare the sample quotation. Once the quotation is approved and payment is confirmed, the sample can be scheduled for production.";
    } else if (decision === "needs_clarification") {
        mainCopy =
            "We’ve reviewed your sample request and need a few additional details before we can confirm it for sample production.";

        messageBlock = `
            <div style="margin:22px 0;padding:16px 18px;background:#f8f4ef;border-left:3px solid #2e1c15;">
                <strong style="display:block;margin-bottom:8px;color:#2e1c15;">What we need</strong>
                ${escapeHtml(customerMessage).replace(/\n/g, "<br>")}
            </div>
        `;
    } else if (decision === "cannot_proceed_production") {
        mainCopy =
            "After reviewing your sample request, we’re unable to proceed with the requested specification in its current form.";

        messageBlock = `
            <div style="margin:22px 0;padding:16px 18px;background:#f8f4ef;border-left:3px solid #2e1c15;">
                ${escapeHtml(customerMessage).replace(/\n/g, "<br>")}
            </div>
        `;
    } else {
        /*
         * IMPORTANT:
         * Internal scope_reason is deliberately not accepted by this template.
         * The customer must never receive the private classification.
         */
        mainCopy =
            "Thank you for your interest in Luxsome Packaging and for submitting your packaging request. After reviewing your request, we’re unable to proceed with this project as it falls outside the scope of projects we currently undertake.";
        messageBlock = `
            <p style="margin:20px 0 0;color:#4d3a31;line-height:1.7;">
                We appreciate your interest in working with Luxsome Packaging.
            </p>
        `;
    }

    const html = `
        <div style="margin:0;padding:32px 16px;background:#f8f4ef;font-family:Arial,Helvetica,sans-serif;color:#2e1c15;">
            <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e4ddd7;">
                <div style="padding:28px 30px;border-bottom:1px solid #e4ddd7;">
                    <div style="font-size:22px;font-weight:700;letter-spacing:.04em;">LUXSOME</div>
                    <div style="margin-top:4px;font-size:11px;letter-spacing:.18em;color:#8b7163;">PACKAGING</div>
                </div>
                <div style="padding:30px;">
                    <p style="margin:0 0 18px;">Hi ${escapeHtml(recipientName)},</p>
                    <p style="margin:0;color:#4d3a31;line-height:1.75;">${mainCopy}</p>
                    ${messageBlock}
                    <div style="margin-top:26px;padding-top:20px;border-top:1px solid #e4ddd7;">
                        <div style="font-size:11px;letter-spacing:.08em;color:#8b7163;">PROJECT REFERENCE</div>
                        <strong style="display:block;margin-top:5px;">${escapeHtml(reference)}</strong>
                    </div>
                    <p style="margin:28px 0 0;line-height:1.7;">
                        Kind regards,<br>
                        <strong>Luxsome Packaging</strong>
                    </p>
                </div>
            </div>
        </div>
    `;

    return {
        subject: subjects[decision],
        html
    };
}

async function handleAdminSampleReviewEmail(request, env, reference) {
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return jsonResponse(
            {
                success: false,
                message: "Sample review email delivery is not configured."
            },
            500, request, env
        );
    }

    const submission = await getSampleSubmissionForReview(env.DB, reference);

    if (!submission) {
        return jsonResponse(
            { success: false, message: "Submission not found." },
            404, request, env
        );
    }

    if (!submission.isSample) {
        return jsonResponse(
            {
                success: false,
                message: "Sample review email is only available for sample requests."
            },
            422, request, env
        );
    }

    const customerEmail = text(submission.email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return jsonResponse(
            {
                success: false,
                message: "Please add a valid customer email before sending."
            },
            422, request, env
        );
    }

    const body = await request.json().catch(() => ({}));
    const validation = validateSampleReviewDecision(body, { forEmail: true });

    if (validation.error) {
        return jsonResponse(
            { success: false, message: validation.error },
            422, request, env
        );
    }

    const data = validation.data;
    const existing = await readSampleReview(env.DB, reference);
    const now = new Date().toISOString();

    // Save the review first, but mark the delivery as pending.
    await saveSampleReviewRecord(env.DB, reference, data, {
        now,
        emailStatus: "sending",
        emailError: null
    });

    const email = buildSampleReviewEmail({
        submission,
        decision: data.decision,
        customerMessage: data.customerMessage
    });

    const emailPayload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject: email.subject,
        html: email.html
    };

    if (env.REPLY_TO_EMAIL) {
        emailPayload.reply_to = env.REPLY_TO_EMAIL;
    }

    const resendResponse = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(emailPayload)
    });

    const resendData = await safeJson(resendResponse);

    if (!resendResponse.ok) {
        const errorMessage =
            text(resendData?.message) ||
            "Resend rejected the email request.";

        const failedRow = await saveSampleReviewRecord(
            env.DB,
            reference,
            data,
            {
                now: new Date().toISOString(),
                emailStatus: "failed",
                emailError: errorMessage,
                emailSendCount: Number(existing?.email_send_count || 0)
            }
        );

        return jsonResponse(
            {
                success: false,
                message: "The sample review email could not be sent.",
                error: errorMessage,
                review: normaliseSampleReviewRow(failedRow)
            },
            502, request, env
        );
    }

    const sentAt = new Date().toISOString();
    const sentRow = await saveSampleReviewRecord(
        env.DB,
        reference,
        data,
        {
            now: sentAt,
            emailStatus: "sent",
            emailSentAt: sentAt,
            emailSendCount: Number(existing?.email_send_count || 0) + 1,
            emailId: text(resendData?.id) || null,
            emailError: null
        }
    );

    return jsonResponse(
        {
            success: true,
            message: "Sample review email sent to the customer.",
            review: normaliseSampleReviewRow(sentRow)
        },
        200, request, env
    );
}


async function handleAdminStructureReviewUpdate(
    request,
    env,
    reference
) {
    const submission =
        await getSubmissionWithPayload(
            env.DB,
            reference
        );

    if (!submission) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Submission not found."
            },
            404,
            request,
            env
        );
    }

    const structure =
        getSubmissionStructureContext(
            submission.payload
        );

    if (
        !structure.hasCustomStructure
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Structural feasibility review is only available for bespoke custom box structures."
            },
            422,
            request,
            env
        );
    }

    const body =
        await request
            .json()
            .catch(() => ({}));

    const allowedStatuses =
        new Set([
            "pending_review",
            "can_produce",
            "needs_clarification",
            "cannot_produce"
        ]);

    const status =
        text(body.status);

    if (
        !allowedStatuses.has(
            status
        )
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Please select a valid structural review status."
            },
            422,
            request,
            env
        );
    }

    const notes =
        text(body.notes)
            .slice(0, 4000);

    const reviewedBy =
        text(body.reviewedBy)
            .slice(0, 120);

    const now =
        new Date()
            .toISOString();

    const reviewedAt =
        status ===
        "pending_review"
            ? null
            : now;

    await ensureStructureReviewTable(
        env.DB
    );

    await env.DB.prepare(`
        INSERT INTO project_structure_reviews (
            project_reference,
            status,
            notes,
            reviewed_by,
            reviewed_at,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_reference) DO UPDATE SET
            status = excluded.status,
            notes = excluded.notes,
            reviewed_by = excluded.reviewed_by,
            reviewed_at = excluded.reviewed_at,
            updated_at = excluded.updated_at
    `).bind(
        reference,
        status,
        notes || null,
        reviewedBy || null,
        reviewedAt,
        now,
        now
    ).run();

    return jsonResponse(
        {
            success: true,
            message:
                "Structural assessment saved.",
            review: {
                status,
                notes,
                reviewedBy,
                reviewedAt,
                updatedAt:
                    now
            }
        },
        200,
        request,
        env
    );
}


async function ensureArtworkReviewTable(db) {
    await db.prepare(`
        CREATE TABLE IF NOT EXISTS project_artwork_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_reference TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL DEFAULT 'pending_review',
            notes TEXT,
            reviewed_by TEXT,
            reviewed_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (project_reference)
                REFERENCES submissions(reference)
                ON DELETE CASCADE
        )
    `).run();

    await db.prepare(`
        CREATE INDEX IF NOT EXISTS
            idx_project_artwork_reviews_reference
        ON project_artwork_reviews(project_reference)
    `).run();
}

function normaliseArtworkReviewRow(row) {
    return {
        status: text(row?.status) || "pending_review",
        notes: text(row?.notes),
        reviewedBy: text(row?.reviewed_by),
        reviewedAt: row?.reviewed_at || null,
        updatedAt: row?.updated_at || null
    };
}

function artworkFileKind(extension) {
    if (["jpg", "jpeg", "png", "webp", "svg", "tif", "tiff"].includes(extension)) {
        return "image";
    }

    if (extension === "pdf") return "pdf";
    if (["ai", "eps"].includes(extension)) return "vector";
    if (extension === "psd") return "design";
    if (extension === "zip") return "archive";

    return "file";
}

function artworkContentTypeFromExtension(extension) {
    return {
        pdf: "application/pdf",
        ai: "application/postscript",
        eps: "application/postscript",
        svg: "image/svg+xml",
        psd: "image/vnd.adobe.photoshop",
        tif: "image/tiff",
        tiff: "image/tiff",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        zip: "application/zip"
    }[extension] || "application/octet-stream";
}


async function handleAdminSubmissionUpdate(request, env, reference) {
    const body = await request.json().catch(() => ({}));
    const allowedStatuses = new Set([
        "new",
        "reviewing",
        "quoted",
        "follow_up",
        "won",
        "lost",
        "archived",
        "sample_requested",
        "sample_quoted",
        "sample_paid",
        "sample_in_production",
        "sample_ready",
        "sample_approved",
        "sample_revision"
    ]);
    const status = text(body.status);

    if (!allowedStatuses.has(status)) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid lead status."
            },
            422,
            request,
            env
        );
    }

    const result = await env.DB.prepare(`
        UPDATE submissions
        SET status = ?, updated_at = ?
        WHERE reference = ?
    `).bind(
        status,
        new Date().toISOString(),
        reference
    ).run();

    if (!result.meta?.changes) {
        return jsonResponse(
            {
                success: false,
                message: "Submission not found."
            },
            404,
            request,
            env
        );
    }

    return jsonResponse(
        {
            success: true,
            message: "Lead status updated.",
            reference,
            status
        },
        200,
        request,
        env
    );
}




async function handleAdminOrderList(request, env, url) {
    const allowedStatuses = new Set([
        "new",
        "design_pending",
        "awaiting_approval",
        "materials_sourcing",
        "in_production",
        "quality_check",
        "ready_for_delivery",
        "completed",
        "cancelled"
    ]);

    const status = text(url.searchParams.get("status"));
    const search = text(url.searchParams.get("search")).slice(0, 100);
    const view = text(url.searchParams.get("view"));
    const limit = Math.min(
        Math.max(Number(url.searchParams.get("limit")) || 50, 1),
        100
    );

    const where = [];
    const bindings = [];

    if (allowedStatuses.has(status)) {
        where.push("o.status = ?");
        bindings.push(status);
    }

    if (view === "active") {
        where.push("o.status NOT IN ('completed', 'cancelled')");
    }

    if (view === "overdue") {
        where.push(`
            o.production_deadline IS NOT NULL
            AND o.production_deadline < date('now')
            AND o.status NOT IN ('completed', 'cancelled')
        `);
    }

    if (search) {
        const term = `%${search}%`;
        where.push(`
            (
                o.order_reference LIKE ?
                OR o.customer_name LIKE ?
                OR o.brand_name LIKE ?
                OR i.invoice_reference LIKE ?
            )
        `);
        bindings.push(term, term, term, term);
    }

    const whereSql = where.length
        ? `WHERE ${where.join(" AND ")}`
        : "";

    const result = await env.DB.prepare(`
        SELECT
            o.*,
            i.invoice_reference,
            i.grand_total,
            i.amount_paid,
            i.balance_due,
            i.currency,
            q.quote_reference,
            COUNT(oi.id) AS item_count
        FROM orders o
        INNER JOIN invoices i ON i.id = o.invoice_id
        LEFT JOIN quotations q ON q.id = o.quotation_id
        LEFT JOIN order_items oi ON oi.order_id = o.id
        ${whereSql}
        GROUP BY o.id
        ORDER BY
            CASE o.priority
                WHEN 'urgent' THEN 1
                WHEN 'high' THEN 2
                WHEN 'normal' THEN 3
                ELSE 4
            END,
            COALESCE(o.production_deadline, '9999-12-31'),
            o.created_at DESC
        LIMIT ?
    `).bind(...bindings, limit).all();

    return jsonResponse(
        {
            success: true,
            orders: result.results || []
        },
        200,
        request,
        env
    );
}


async function handleAdminOrderDispatchEligibility(
    request,
    env,
    orderReference
) {
    const order = await env.DB.prepare(`
        SELECT
            o.id,
            o.order_reference,
            o.invoice_id,
            o.delivery_address,
            o.delivery_method,
            i.invoice_reference,
            i.status AS invoice_status,
            i.amount_paid,
            i.balance_due
        FROM orders o
        INNER JOIN invoices i
            ON i.id = o.invoice_id
        WHERE o.order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            { success: false, message: "Order not found." },
            404,
            request,
            env
        );
    }

    const receipt = await env.DB.prepare(`
        SELECT
            id,
            receipt_reference,
            amount,
            payment_date,
            payment_method,
            receipt_sent_at,
            created_at
        FROM invoice_payments
        WHERE invoice_id = ?
          AND receipt_reference IS NOT NULL
          AND trim(receipt_reference) <> ''
        ORDER BY payment_date DESC, id DESC
        LIMIT 1
    `).bind(order.invoice_id).first();

    if (!receipt) {
        return jsonResponse(
            {
                success: true,
                dispatch: {
                    eligible: false,
                    reason: "receipt_required",
                    order_reference: text(order.order_reference),
                    invoice_reference: text(order.invoice_reference)
                }
            },
            200,
            request,
            env
        );
    }

    return jsonResponse(
        {
            success: true,
            dispatch: {
                eligible: true,
                order_reference: text(order.order_reference),
                invoice_reference: text(order.invoice_reference),
                receipt_reference: text(receipt.receipt_reference),
                receipt_sent_at: text(receipt.receipt_sent_at) || null,
                payment_date: text(receipt.payment_date) || null,
                payment_method: text(receipt.payment_method) || null,
                amount: Number(receipt.amount || 0),
                delivery_address: text(order.delivery_address) || "",
                delivery_method: text(order.delivery_method) || "",
                invoice_status: text(order.invoice_status),
                amount_paid: Number(order.amount_paid || 0),
                balance_due: Number(order.balance_due || 0)
            }
        },
        200,
        request,
        env
    );
}


async function handleAdminOrderFromInvoice(
    request,
    env,
    invoiceReference
) {
    const invoice = await env.DB.prepare(`
        SELECT *
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice not found."
            },
            404,
            request,
            env
        );
    }

    if (
        !["partially_paid", "paid"].includes(invoice.status) &&
        Number(invoice.amount_paid || 0) <= 0
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Record at least one verified payment before creating an order."
            },
            409,
            request,
            env
        );
    }

    const existing = await env.DB.prepare(`
        SELECT order_reference
        FROM orders
        WHERE invoice_id = ?
        LIMIT 1
    `).bind(invoice.id).first();

    if (existing) {
        return jsonResponse(
            {
                success: false,
                message: "An order already exists for this invoice.",
                orderReference: existing.order_reference
            },
            409,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const now = new Date().toISOString();
    const orderReference = await generateOrderReference(env.DB);
    const paymentStatus = getOrderPaymentStatus(invoice);

    const result = await env.DB.prepare(`
        INSERT INTO orders (
            order_reference,
            invoice_id,
            quotation_id,
            customer_id,
            customer_name,
            brand_name,
            customer_email,
            customer_phone,
            status,
            priority,
            assigned_to,
            design_status,
            production_status,
            payment_status,
            production_deadline,
            expected_delivery_date,
            delivery_method,
            delivery_address,
            customer_instructions,
            internal_notes,
            created_at,
            updated_at
        )
        VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?,
            'new', ?, ?,
            'not_started', 'not_started', ?,
            ?, ?, ?, ?, ?, ?, ?, ?
        )
    `).bind(
        orderReference,
        invoice.id,
        invoice.quotation_id || null,
        invoice.customer_id || null,
        invoice.customer_name,
        invoice.brand_name,
        invoice.customer_email,
        invoice.customer_phone,
        normaliseOrderPriority(body.priority),
        text(body.assignedTo) || null,
        paymentStatus,
        text(body.productionDeadline) || null,
        text(body.expectedDeliveryDate) || null,
        text(body.deliveryMethod) || null,
        text(body.deliveryAddress) || null,
        text(body.customerInstructions) || invoice.customer_note || null,
        text(body.internalNotes) || null,
        now,
        now
    ).run();

    const orderId = result.meta?.last_row_id;

    if (!orderId) {
        throw new Error("The order could not be created.");
    }

    const items = await env.DB.prepare(`
        SELECT
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total
        FROM invoice_items
        WHERE invoice_id = ?
        ORDER BY item_order, id
    `).bind(invoice.id).all();

    for (const item of items.results || []) {
        await env.DB.prepare(`
            INSERT INTO order_items (
                order_id,
                item_order,
                description,
                details,
                quantity,
                unit_price,
                line_total,
                production_notes,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
        `).bind(
            orderId,
            item.item_order,
            item.description,
            item.details,
            item.quantity,
            item.unit_price,
            item.line_total,
            now,
            now
        ).run();
    }

    await recordOrderActivity(env.DB, {
        orderId,
        activityType: "order_created",
        title: "Order created",
        details:
            `${orderReference} was created from ${invoiceReference}.`,
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Order created from invoice.",
            order: {
                orderReference,
                status: "new"
            }
        },
        201,
        request,
        env
    );
}

async function handleAdminOrderDetail(
    request,
    env,
    orderReference
) {
    const order = await env.DB.prepare(`
        SELECT
            o.*,
            i.invoice_reference,
            i.grand_total,
            i.amount_paid,
            i.balance_due,
            i.currency,
            q.quote_reference
        FROM orders o
        INNER JOIN invoices i ON i.id = o.invoice_id
        LEFT JOIN quotations q ON q.id = o.quotation_id
        WHERE o.order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const items = await env.DB.prepare(`
        SELECT
            id,
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total,
            production_notes
        FROM order_items
        WHERE order_id = ?
        ORDER BY item_order, id
    `).bind(order.id).all();

    return jsonResponse(
        {
            success: true,
            order: {
                ...order,
                items: items.results || []
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminOrderSchedule(
    request,
    env,
    orderReference
) {
    const order = await env.DB.prepare(`
        SELECT
            o.id,
            o.order_reference,
            o.customer_name,
            o.brand_name,
            o.status,
            o.priority,
            o.assigned_to,
            o.production_status,
            o.production_deadline,
            o.expected_delivery_date,
            i.invoice_reference,
            q.quote_reference
        FROM orders o
        INNER JOIN invoices i
            ON i.id = o.invoice_id
        LEFT JOIN quotations q
            ON q.id = o.quotation_id
        WHERE o.order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const result = await env.DB.prepare(`
        SELECT
            pst.id,
            pst.order_id,
            pst.order_item_id,

            oi.item_order,
            oi.description AS item_description,

            pst.task_key,
            pst.task_name,
            pst.task_type,

            pst.status,
            pst.priority,
            pst.assigned_to,

            pst.planned_start_date,
            pst.planned_end_date,

            pst.actual_start_date,
            pst.actual_end_date,

            pst.progress,
            pst.dependency_task_id,
            pst.sort_order,
            pst.notes,

            pst.created_at,
            pst.updated_at,

            dependency.task_name AS dependency_task_name

        FROM production_schedule_tasks pst

        LEFT JOIN order_items oi
            ON oi.id = pst.order_item_id

        LEFT JOIN production_schedule_tasks dependency
            ON dependency.id = pst.dependency_task_id
            AND dependency.order_id = pst.order_id

        WHERE pst.order_id = ?

        ORDER BY
            pst.sort_order ASC,
            COALESCE(
                pst.planned_start_date,
                '9999-12-31'
            ) ASC,
            pst.id ASC
    `).bind(order.id).all();

    const tasks = (result.results || []).map(task => ({
        id: task.id,

        orderId: task.order_id,
        orderItemId: task.order_item_id,

        itemOrder: task.item_order,
        itemDescription: task.item_description,

        taskKey: task.task_key,
        taskName: task.task_name,
        taskType: task.task_type,

        status: task.status,
        priority: task.priority,
        assignedTo: task.assigned_to,

        plannedStartDate: task.planned_start_date,
        plannedEndDate: task.planned_end_date,

        actualStartDate: task.actual_start_date,
        actualEndDate: task.actual_end_date,

        progress: Number(task.progress || 0),

        dependencyTaskId: task.dependency_task_id,
        dependencyTaskName: task.dependency_task_name,

        sortOrder: Number(task.sort_order || 0),

        notes: task.notes,

        createdAt: task.created_at,
        updatedAt: task.updated_at
    }));

    return jsonResponse(
        {
            success: true,

            order: {
                id: order.id,
                orderReference: order.order_reference,
                invoiceReference: order.invoice_reference,
                quoteReference: order.quote_reference,

                customerName: order.customer_name,
                brandName: order.brand_name,

                status: order.status,
                priority: order.priority,
                assignedTo: order.assigned_to,

                productionStatus: order.production_status,
                productionDeadline: order.production_deadline,
                expectedDeliveryDate:
                    order.expected_delivery_date
            },

            tasks
        },
        200,
        request,
        env
    );
}

async function handleAdminOrderUpdate(
    request,
    env,
    orderReference
) {
    const existing = await env.DB.prepare(`
        SELECT *
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const invoicePayment = await env.DB.prepare(`
        SELECT
            grand_total,
            amount_paid
        FROM invoices
        WHERE id = ?
        LIMIT 1
    `).bind(existing.invoice_id).first();

    const invoiceTotal = Number(
        invoicePayment?.grand_total || 0
    );

    const invoiceAmountPaid = Number(
        invoicePayment?.amount_paid || 0
    );

    const paymentPercentage =
        invoiceTotal > 0
            ? (invoiceAmountPaid / invoiceTotal) * 100
            : 0;

    const body = await request.json().catch(() => ({}));
    const requestedPortalEnabled =
        body.portalEnabled === true ||
        body.portalEnabled === 1 ||
        body.portalEnabled === "1";

    if (
        requestedPortalEnabled &&
        paymentPercentage < 70
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "The client portal can only be enabled after at least 70% of the invoice has been paid.",
                paymentPercentage: Number(
                    paymentPercentage.toFixed(2)
                )
            },
            409,
            request,
            env
        );
    }

    const status = normaliseOrderStatus(
        body.status ?? existing.status
    );
    const priority = normaliseOrderPriority(
        body.priority ?? existing.priority
    );
    const designStatus = normaliseDesignStatus(
        body.designStatus ?? existing.design_status
    );
    const productionStatus = normaliseProductionStatus(
        body.productionStatus ?? existing.production_status
    );
    const now = new Date().toISOString();
    const completedAt =
        status === "completed"
            ? existing.completed_at || now
            : null;

    const portalEnabled = requestedPortalEnabled ? 1 : 0;
    const portalToken =
        portalEnabled
            ? existing.portal_token || generateClientPortalToken()
            : null;
    const portalActivatedAt =
        portalEnabled
            ? existing.portal_activated_at || now
            : null;
    const portalUpdatedAt = portalEnabled ? now : null;
    const portalExpiresAt =
        portalEnabled && completedAt
            ? addDaysToIso(completedAt, 20)
            : null;
    const clientProgressStage = normaliseClientProgressStage(
        body.clientProgressStage ??
        existing.client_progress_stage ??
        mapOrderStatusToClientStage(status)
    );
    const clientProgressNote =
        text(
            body.clientProgressNote ??
            existing.client_progress_note
        ) || null;

    await env.DB.prepare(`
        UPDATE orders
        SET
            status = ?,
            priority = ?,
            assigned_to = ?,
            design_status = ?,
            production_status = ?,
            production_deadline = ?,
            expected_delivery_date = ?,
            delivery_method = ?,
            delivery_address = ?,
            customer_instructions = ?,
            internal_notes = ?,
            completed_at = ?,
            portal_enabled = ?,
            portal_token = ?,
            client_progress_stage = ?,
            client_progress_note = ?,
            portal_activated_at = ?,
            portal_updated_at = ?,
            portal_expires_at = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        status,
        priority,
        text(body.assignedTo ?? existing.assigned_to) || null,
        designStatus,
        productionStatus,
        text(
            body.productionDeadline ??
            existing.production_deadline
        ) || null,
        text(
            body.expectedDeliveryDate ??
            existing.expected_delivery_date
        ) || null,
        text(body.deliveryMethod ?? existing.delivery_method) || null,
        text(body.deliveryAddress ?? existing.delivery_address) || null,
        text(
            body.customerInstructions ??
            existing.customer_instructions
        ) || null,
        text(body.internalNotes ?? existing.internal_notes) || null,
        completedAt,
        portalEnabled,
        portalToken,
        clientProgressStage,
        clientProgressNote,
        portalActivatedAt,
        portalUpdatedAt,
        portalExpiresAt,
        now,
        existing.id
    ).run();

    if (Array.isArray(body.items)) {
        for (const item of body.items) {
            const itemId = Number(item.id);

            if (!itemId) {
                continue;
            }

            await env.DB.prepare(`
                UPDATE order_items
                SET
                    production_notes = ?,
                    updated_at = ?
                WHERE id = ? AND order_id = ?
            `).bind(
                text(item.productionNotes) || null,
                now,
                itemId,
                existing.id
            ).run();
        }
    }

    const changes = [];

    if (status !== existing.status) {
        changes.push(
            `Status changed from ${existing.status} to ${status}.`
        );
    }

    if (productionStatus !== existing.production_status) {
        changes.push(
            `Production changed from ` +
            `${existing.production_status} to ${productionStatus}.`
        );
    }

    if (designStatus !== existing.design_status) {
        changes.push(
            `Design changed from ` +
            `${existing.design_status} to ${designStatus}.`
        );
    }

    if (portalEnabled !== Number(existing.portal_enabled || 0)) {
        changes.push(
            portalEnabled
                ? "Client tracking portal enabled."
                : "Client tracking portal disabled."
        );
    }

    if (
        clientProgressStage !==
        (existing.client_progress_stage || "")
    ) {
        changes.push(
            `Client progress changed to ${clientProgressStage}.`
        );
    }

    await recordOrderActivity(env.DB, {
        orderId: existing.id,
        activityType: "order_updated",
        title: "Order updated",
        details: changes.length
            ? changes.join(" ")
            : "Order details were updated.",
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Order updated.",
            order: {
                orderReference,
                status,
                designStatus,
                productionStatus,
                portalEnabled: Boolean(portalEnabled),
                portalToken,
                portalUrl: portalToken
                    ? buildClientPortalUrl(portalToken, env)
                    : null,
                clientProgressStage,
                clientProgressNote,
                portalExpiresAt,
                paymentPercentage: Number(
                    paymentPercentage.toFixed(2)
                )
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminOrderActivity(
    request,
    env,
    orderReference
) {
    const order = await env.DB.prepare(`
        SELECT id
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message: "Order not found."
            },
            404,
            request,
            env
        );
    }

    const result = await env.DB.prepare(`
        SELECT
            id,
            activity_type,
            title,
            details,
            actor,
            created_at
        FROM order_activity
        WHERE order_id = ?
        ORDER BY created_at DESC, id DESC
    `).bind(order.id).all();

    return jsonResponse(
        {
            success: true,
            activity: result.results || []
        },
        200,
        request,
        env
    );
}

async function handleAdminProductionSchedule(
    request,
    env,
    url
) {
    const status = text(url.searchParams.get("status"));
    const assignee = text(url.searchParams.get("assignedTo"));
    const search = text(url.searchParams.get("search")).slice(0, 100);

    const where = [
        "o.status NOT IN ('completed', 'cancelled')"
    ];

    const bindings = [];

    if (status) {
        where.push("pst.status = ?");
        bindings.push(status);
    }

    if (assignee) {
        where.push("pst.assigned_to = ?");
        bindings.push(assignee);
    }

    if (search) {
        const term = `%${search}%`;

        where.push(`
            (
                o.order_reference LIKE ?
                OR o.customer_name LIKE ?
                OR o.brand_name LIKE ?
                OR pst.task_name LIKE ?
                OR oi.description LIKE ?
            )
        `);

        bindings.push(
            term,
            term,
            term,
            term,
            term
        );
    }

    const result = await env.DB.prepare(`
        SELECT
            pst.id,

            pst.order_id,
            o.order_reference,

            o.customer_name,
            o.brand_name,

            o.status AS order_status,
            o.priority AS order_priority,
            o.production_status,
            o.production_deadline,
            o.expected_delivery_date,

            pst.order_item_id,
            oi.item_order,
            oi.description AS item_description,

            pst.task_key,
            pst.task_name,
            pst.task_type,

            pst.status,
            pst.priority,
            pst.assigned_to,

            pst.planned_start_date,
            pst.planned_end_date,

            pst.actual_start_date,
            pst.actual_end_date,

            pst.progress,

            pst.dependency_task_id,
            dependency.task_name
                AS dependency_task_name,

            pst.sort_order,
            pst.notes,

            pst.created_at,
            pst.updated_at

        FROM production_schedule_tasks pst

        INNER JOIN orders o
            ON o.id = pst.order_id

        LEFT JOIN order_items oi
            ON oi.id = pst.order_item_id

        LEFT JOIN production_schedule_tasks dependency
            ON dependency.id =
                pst.dependency_task_id
            AND dependency.order_id =
                pst.order_id

        WHERE ${where.join(" AND ")}

        ORDER BY
            CASE o.priority
                WHEN 'urgent' THEN 1
                WHEN 'high' THEN 2
                WHEN 'normal' THEN 3
                ELSE 4
            END,

            COALESCE(
                pst.planned_start_date,
                '9999-12-31'
            ),

            o.order_reference,

            pst.sort_order,

            pst.id
    `).bind(...bindings).all();

    const tasks = (result.results || []).map(task => ({
        id: task.id,

        orderId: task.order_id,
        orderReference: task.order_reference,

        customerName: task.customer_name,
        brandName: task.brand_name,

        orderStatus: task.order_status,
        orderPriority: task.order_priority,
        productionStatus: task.production_status,

        productionDeadline:
            task.production_deadline,

        expectedDeliveryDate:
            task.expected_delivery_date,

        orderItemId:
            task.order_item_id,

        itemOrder:
            task.item_order,

        itemDescription:
            task.item_description,

        taskKey:
            task.task_key,

        taskName:
            task.task_name,

        taskType:
            task.task_type,

        status:
            task.status,

        priority:
            task.priority,

        assignedTo:
            task.assigned_to,

        plannedStartDate:
            task.planned_start_date,

        plannedEndDate:
            task.planned_end_date,

        actualStartDate:
            task.actual_start_date,

        actualEndDate:
            task.actual_end_date,

        progress:
            Number(task.progress || 0),

        dependencyTaskId:
            task.dependency_task_id,

        dependencyTaskName:
            task.dependency_task_name,

        sortOrder:
            Number(task.sort_order || 0),

        notes:
            task.notes,

        createdAt:
            task.created_at,

        updatedAt:
            task.updated_at
    }));

    return jsonResponse(
        {
            success: true,
            tasks
        },
        200,
        request,
        env
    );
}


async function handleAdminOrderTrackingEmail(request, env, orderReference) {
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return jsonResponse(
            { success: false, message: "Tracking email delivery is not configured." },
            500, request, env
        );
    }

    const order = await env.DB.prepare(`
        SELECT
            o.id, o.order_reference, o.customer_name, o.brand_name,
            o.customer_email, o.portal_enabled, o.portal_token,
            o.client_progress_stage, o.client_progress_note,
            o.expected_delivery_date
        FROM orders o
        WHERE o.order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();

    if (!order) {
        return jsonResponse(
            { success: false, message: "Order not found." },
            404, request, env
        );
    }

    if (!Number(order.portal_enabled || 0) || !text(order.portal_token)) {
        return jsonResponse(
            {
                success: false,
                message: "Enable and save the client portal before sending its tracking link."
            },
            409, request, env
        );
    }

    const customerEmail = text(order.customer_email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return jsonResponse(
            {
                success: false,
                message: "This order does not have a valid customer email address."
            },
            422, request, env
        );
    }

    const trackingUrl = buildClientPortalUrl(order.portal_token, env);
    const clientName =
        text(order.brand_name) || text(order.customer_name) || "there";

    const stageLabel = {
        payment_confirmed: "Payment confirmed",
        artwork_specification: "Artwork and specification",
        production: "Production",
        quality_check: "Quality check",
        ready_for_delivery: "Ready for delivery",
        delivered: "Delivered"
    }[normaliseClientProgressStage(order.client_progress_stage)];

    const payload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject: `Track your Luxsome order ${order.order_reference}`,
        html: buildClientTrackingEmailHtml({
            clientName,
            orderReference: order.order_reference,
            stageLabel,
            progressNote: order.client_progress_note,
            expectedDeliveryDate: order.expected_delivery_date,
            trackingUrl
        })
    };

    if (env.REPLY_TO_EMAIL) payload.reply_to = env.REPLY_TO_EMAIL;

    const response = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    });

    const resendData = await safeJson(response);

    if (!response.ok) {
        return jsonResponse(
            {
                success: false,
                message: "The tracking email could not be sent.",
                error: text(resendData?.message) || "Resend rejected the email."
            },
            502, request, env
        );
    }

    await recordOrderActivity(env.DB, {
        orderId: order.id,
        activityType: "tracking_link_sent",
        title: "Client tracking link sent",
        details: `Tracking access was emailed to ${customerEmail}.`,
        createdAt: new Date().toISOString()
    });

    return jsonResponse(
        {
            success: true,
            message: `Tracking link emailed to ${customerEmail}.`
        },
        200, request, env
    );
}

function buildClientTrackingEmailHtml({
    clientName,
    orderReference,
    stageLabel,
    progressNote,
    expectedDeliveryDate,
    trackingUrl
}) {
    const delivery = expectedDeliveryDate
        ? `<p style="margin:8px 0 0;color:#756159;font-size:14px;">
            <strong style="color:#211713;">Expected delivery:</strong>
            ${escapeHtml(expectedDeliveryDate)}
        </p>`
        : "";

    const note = text(progressNote)
        ? `<div style="margin:24px 0;padding:18px;background:#f8f4ef;border-left:3px solid #673629;">
            <p style="margin:0;color:#55413a;font-size:14px;line-height:1.7;">
                ${escapeHtml(progressNote)}
            </p>
        </div>`
        : "";

    return `
        <div style="margin:0;padding:30px 16px;background:#f2ebe5;font-family:Arial,sans-serif;color:#211713;">
            <div style="max-width:640px;margin:auto;background:#fffdf9;border:1px solid #e5d9d1;">
                <div style="padding:30px;border-bottom:1px solid #e5d9d1;">
                    <p style="margin:0 0 10px;color:#673629;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">
                        Luxsome Order Tracking
                    </p>
                    <h1 style="margin:0;font-family:Georgia,serif;font-size:36px;font-weight:400;">
                        Your order is now trackable.
                    </h1>
                </div>
                <div style="padding:28px 30px 32px;">
                    <p style="color:#55413a;font-size:15px;line-height:1.7;">
                        Hello ${escapeHtml(clientName)},
                    </p>
                    <p style="color:#55413a;font-size:15px;line-height:1.7;">
                        Follow your Luxsome packaging order using the private link below.
                    </p>
                    <div style="margin:24px 0;padding:18px;border:1px solid #e5d9d1;">
                        <p style="margin:0;color:#756159;font-size:12px;text-transform:uppercase;letter-spacing:1px;">
                            Order reference
                        </p>
                        <p style="margin:5px 0 15px;font-size:20px;font-weight:700;">
                            ${escapeHtml(orderReference)}
                        </p>
                        <p style="margin:0;color:#756159;font-size:12px;text-transform:uppercase;letter-spacing:1px;">
                            Current stage
                        </p>
                        <p style="margin:5px 0 0;font-family:Georgia,serif;font-size:25px;">
                            ${escapeHtml(stageLabel)}
                        </p>
                        ${delivery}
                    </div>
                    ${note}
                    <p style="margin:26px 0;text-align:center;">
                        <a href="${escapeHtml(trackingUrl)}"
                           style="display:inline-block;padding:15px 24px;background:#881010;color:#fff;font-size:12px;font-weight:700;letter-spacing:1px;text-decoration:none;text-transform:uppercase;border-radius:8px">
                            Track my order
                        </a>
                    </p>
                    <p style="color:#806e66;font-size:12px;line-height:1.6;">
                        This is a private link. Please do not forward it.
                        Access remains available until 20 days after completion.
                    </p>
                </div>
            </div>
        </div>
    `;
}

async function handlePublicOrderTrackingRequest(
    request,
    env,
    url
) {
    if (request.method !== "GET") {
        return jsonResponse(
            {
                success: false,
                message: "Method not allowed."
            },
            405,
            request,
            env
        );
    }

    const match = url.pathname.match(
        /^\/public\/order-tracking\/([A-Za-z0-9_-]+)$/
    );

    if (!match) {
        return jsonResponse(
            {
                success: false,
                message: "Tracking link is invalid."
            },
            404,
            request,
            env
        );
    }

    await expireCompletedClientPortals(env.DB);

    const token = text(match[1]);

    const order = await env.DB.prepare(`
        SELECT
            o.id,
            o.order_reference,
            o.customer_name,
            o.brand_name,
            o.status,
            o.design_status,
            o.production_status,
            o.client_progress_stage,
            o.client_progress_note,
            o.expected_delivery_date,
            o.delivery_method,
            o.completed_at,
            o.portal_updated_at,
            o.portal_expires_at,
            i.invoice_reference,
            i.currency
        FROM orders o
        INNER JOIN invoices i ON i.id = o.invoice_id
        WHERE
            o.portal_token = ?
            AND o.portal_enabled = 1
        LIMIT 1
    `).bind(token).first();

    if (!order) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This tracking link is invalid or has expired."
            },
            404,
            request,
            env
        );
    }

    const items = await env.DB.prepare(`
        SELECT
            description,
            details,
            quantity
        FROM order_items
        WHERE order_id = ?
        ORDER BY item_order, id
    `).bind(order.id).all();

    return jsonResponse(
        {
            success: true,
            order: {
                orderReference: order.order_reference,
                invoiceReference: order.invoice_reference,
                clientName: order.customer_name,
                brandName: order.brand_name,
                stage:
                    order.client_progress_stage ||
                    mapOrderStatusToClientStage(order.status),
                progressNote:
                    order.client_progress_note || "",
                expectedDeliveryDate:
                    order.expected_delivery_date || null,
                deliveryMethod:
                    order.delivery_method || null,
                completedAt: order.completed_at || null,
                lastUpdated:
                    order.portal_updated_at || null,
                expiresAt:
                    order.portal_expires_at || null,
                items: (items.results || []).map(item => ({
                    description: item.description,
                    details: item.details,
                    quantity: item.quantity
                }))
            }
        },
        200,
        request,
        env
    );
}

async function expireCompletedClientPortals(db) {
    const expiryThreshold = new Date(
        Date.now() - 20 * 86400000
    ).toISOString();

    await db.prepare(`
        UPDATE orders
        SET
            portal_enabled = 0,
            portal_token = NULL,
            portal_expires_at = NULL,
            portal_updated_at = ?
        WHERE
            portal_enabled = 1
            AND completed_at IS NOT NULL
            AND completed_at <= ?
    `).bind(
        new Date().toISOString(),
        expiryThreshold
    ).run();
}

function normaliseClientProgressStage(value) {
    const allowed = new Set([
        "payment_confirmed",
        "artwork_specification",
        "production",
        "quality_check",
        "ready_for_delivery",
        "delivered"
    ]);

    const stage = text(value);

    return allowed.has(stage)
        ? stage
        : "payment_confirmed";
}

function mapOrderStatusToClientStage(status) {
    const map = {
        new: "payment_confirmed",
        design_pending: "artwork_specification",
        awaiting_approval: "artwork_specification",
        materials_sourcing: "production",
        in_production: "production",
        quality_check: "quality_check",
        ready_for_delivery: "ready_for_delivery",
        completed: "delivered",
        cancelled: "payment_confirmed"
    };

    return map[status] || "payment_confirmed";
}

function generateClientPortalToken() {
    return [
        crypto.randomUUID().replaceAll("-", ""),
        crypto.randomUUID().replaceAll("-", "")
    ].join("");
}

function addDaysToIso(value, days) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return null;

    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString();
}

function buildClientPortalUrl(token, env) {
    const base = text(env.CLIENT_PORTAL_URL) ||
        "https://www.luxsomepackaging.com/track-order/";

    const url = new URL(base);
    url.searchParams.set("token", token);
    return url.toString();
}

async function generateOrderReference(db) {
    const year = new Date().getUTCFullYear();
    const prefix = `ORD-${year}-`;

    const last = await db.prepare(`
        SELECT order_reference
        FROM orders
        WHERE order_reference LIKE ?
        ORDER BY order_reference DESC
        LIMIT 1
    `).bind(`${prefix}%`).first();

    const nextNumber = last
        ? Number(last.order_reference.split("-").pop()) + 1
        : 1;

    return `${prefix}${String(nextNumber).padStart(4, "0")}`;
}

function getOrderPaymentStatus(invoice) {
    const total = Number(invoice.grand_total || 0);
    const paid = Number(invoice.amount_paid || 0);

    if (total > 0 && paid >= total) {
        return "paid";
    }

    if (paid > 0) {
        return "partially_paid";
    }

    return "unpaid";
}

function normaliseOrderStatus(value) {
    const allowed = new Set([
        "new",
        "design_pending",
        "awaiting_approval",
        "materials_sourcing",
        "in_production",
        "quality_check",
        "ready_for_delivery",
        "completed",
        "cancelled"
    ]);

    const status = text(value);

    return allowed.has(status)
        ? status
        : "new";
}

function normaliseOrderPriority(value) {
    const allowed = new Set([
        "low",
        "normal",
        "high",
        "urgent"
    ]);

    const priority = text(value);

    return allowed.has(priority)
        ? priority
        : "normal";
}

function normaliseDesignStatus(value) {
    const allowed = new Set([
        "not_started",
        "in_progress",
        "awaiting_customer",
        "approved"
    ]);

    const status = text(value);

    return allowed.has(status)
        ? status
        : "not_started";
}

function normaliseProductionStatus(value) {
    const allowed = new Set([
        "not_started",
        "materials_sourcing",
        "in_production",
        "quality_check",
        "ready"
    ]);

    const status = text(value);

    return allowed.has(status)
        ? status
        : "not_started";
}

function normaliseProductionTaskStatus(value) {
    const allowed = new Set([
        "not_started",
        "ready",
        "in_progress",
        "blocked",
        "on_hold",
        "completed",
        "cancelled"
    ]);

    const status = text(value);

    return allowed.has(status)
        ? status
        : "not_started";
}


function normaliseProductionTaskPriority(value) {
    const allowed = new Set([
        "low",
        "normal",
        "high",
        "urgent"
    ]);

    const priority = text(value);

    return allowed.has(priority)
        ? priority
        : "normal";
}


function normaliseProductionTaskProgress(value) {
    const progress = Number(value);

    if (!Number.isFinite(progress)) {
        return 0;
    }

    return Math.min(
        100,
        Math.max(0, Math.round(progress))
    );
}


function normaliseScheduleDate(value) {
    const date = text(value);

    if (!date) {
        return null;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return null;
    }

    return date;
}

async function recordOrderActivity(
    db,
    {
        orderId,
        activityType,
        title,
        details = "",
        actor = "admin",
        createdAt
    }
) {
    await db.prepare(`
        INSERT INTO order_activity (
            order_id,
            activity_type,
            title,
            details,
            actor,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
        orderId,
        activityType,
        title,
        details || null,
        actor,
        createdAt
    ).run();
}


async function handleAdminInvoiceList(request, env, url) {
    const allowed = new Set(["draft","sent","partially_paid","paid","overdue","cancelled","void"]);
    const status = text(url.searchParams.get("status"));
    const search = text(url.searchParams.get("search")).slice(0,100);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 25,1),100);
    const offset = Math.max(Number(url.searchParams.get("offset")) || 0,0);
    const where=[]; const bindings=[];
    if (allowed.has(status)) { where.push("i.status = ?"); bindings.push(status); }
    if (search) { const term=`%${search}%`; where.push("(i.invoice_reference LIKE ? OR i.customer_name LIKE ? OR i.brand_name LIKE ? OR i.customer_email LIKE ?)"); bindings.push(term,term,term,term); }
    const whereSql=where.length?`WHERE ${where.join(" AND ")}`:"";
    const count=await env.DB.prepare(`SELECT COUNT(*) total FROM invoices i ${whereSql}`).bind(...bindings).first();
    const rows=await env.DB.prepare(`
        SELECT i.*, q.quote_reference, COUNT(ii.id) item_count
        FROM invoices i
        LEFT JOIN quotations q ON q.id=i.quotation_id
        LEFT JOIN invoice_items ii ON ii.invoice_id=i.id
        ${whereSql}
        GROUP BY i.id
        ORDER BY i.created_at DESC
        LIMIT ? OFFSET ?
    `).bind(...bindings,limit,offset).all();
    return jsonResponse({success:true,invoices:rows.results||[],pagination:{total:Number(count?.total||0),limit,offset}},200,request,env);
}

async function handleAdminInvoiceCreate(request, env) {
    const body=await request.json().catch(()=>({}));
    const validation=validateInvoicePayload(body);
    if (validation.errors.length) return jsonResponse({success:false,message:validation.errors[0],errors:validation.errors.map(message=>({message}))},422,request,env);
    const data=validation.data;
    data.paymentInstructions =
        text(data.paymentInstructions) ||
        text(env.INVOICE_PAYMENT_INSTRUCTIONS);
    const now=new Date().toISOString();
    const reference=await generateInvoiceReference(env.DB);
    const totals=calculateInvoiceTotals(data);
    const customerId=await upsertQuotationCustomer(env.DB,{customerName:data.customerName,brandName:data.brandName,email:data.customerEmail,phone:data.customerPhone,now});
    const result=await env.DB.prepare(`INSERT INTO invoices (
        invoice_reference,quotation_id,customer_id,status,customer_name,brand_name,customer_email,customer_phone,currency,issue_date,due_date,
        subtotal,discount,delivery_fee,tax,grand_total,amount_paid,balance_due,payment_terms,payment_instructions,customer_note,internal_note,created_at,updated_at
    ) VALUES (?,NULL,?,'draft',?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)`).bind(
        reference,customerId,data.customerName,data.brandName,data.customerEmail,data.customerPhone,data.currency,data.issueDate,data.dueDate,
        totals.subtotal,totals.discount,totals.deliveryFee,totals.tax,totals.grandTotal,totals.grandTotal,
        data.paymentTerms,data.paymentInstructions,data.customerNote,data.internalNote,now,now
    ).run();
    const id=result.meta?.last_row_id; if(!id) throw new Error("Invoice could not be created.");
    await replaceInvoiceItems(env.DB,id,data.items,now);
    return jsonResponse({success:true,message:"Invoice draft created.",invoice:{invoiceReference:reference,status:"draft",grandTotal:totals.grandTotal,balanceDue:totals.grandTotal}},201,request,env);
}

async function handleAdminInvoiceFromQuotation(request, env, quoteReference) {
    const q=await env.DB.prepare(`SELECT * FROM quotations WHERE quote_reference=? LIMIT 1`).bind(quoteReference).first();
    if(!q) return jsonResponse({success:false,message:"Quotation not found."},404,request,env);
    if(q.status!=="accepted") return jsonResponse({success:false,message:"Only accepted quotations can be converted to invoices."},409,request,env);
    const existing=await env.DB.prepare(`SELECT invoice_reference FROM invoices WHERE quotation_id=? AND status NOT IN ('cancelled','void') LIMIT 1`).bind(q.id).first();
    if(existing) return jsonResponse({success:false,message:"An active invoice already exists for this quotation.",invoiceReference:existing.invoice_reference},409,request,env);
    const items=await env.DB.prepare(`SELECT item_order,description,details,quantity,unit_price,line_total FROM quotation_items WHERE quotation_id=? ORDER BY item_order,id`).bind(q.id).all();
    const now=new Date().toISOString(); const reference=await generateInvoiceReference(env.DB);
    const issue=now.slice(0,10); const due=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
    const result=await env.DB.prepare(`INSERT INTO invoices (
        invoice_reference,quotation_id,customer_id,status,customer_name,brand_name,customer_email,customer_phone,currency,issue_date,due_date,
        subtotal,discount,delivery_fee,tax,grand_total,amount_paid,balance_due,payment_terms,payment_instructions,customer_note,internal_note,created_at,updated_at
    ) VALUES (?,?,?,'draft',?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)`).bind(
        reference,q.id,q.customer_id,q.customer_name,q.brand_name,q.customer_email,q.customer_phone,q.currency||'NGN',issue,due,
        Number(q.subtotal||0),Number(q.discount||0),Number(q.delivery_fee||0),Number(q.tax||0),Number(q.grand_total||0),Number(q.grand_total||0),
        q.payment_terms||'',text(env.INVOICE_PAYMENT_INSTRUCTIONS),q.notes||'',`Created from ${q.quote_reference}`,now,now
    ).run();
    const id=result.meta?.last_row_id; if(!id) throw new Error("Invoice could not be created.");
    await replaceInvoiceItems(env.DB,id,items.results||[],now);
    return jsonResponse({success:true,message:"Invoice draft created from quotation.",invoice:{invoiceReference:reference,status:"draft",grandTotal:Number(q.grand_total||0)}},201,request,env);
}


async function createAndSendInvoiceForAcceptedQuotation(env, quotation) {
    const existing = await env.DB.prepare(`
        SELECT
            invoice_reference,
            status
        FROM invoices
        WHERE
            quotation_id = ?
            AND status NOT IN ('cancelled', 'void')
        LIMIT 1
    `).bind(quotation.id).first();

    let invoiceReference = text(existing?.invoice_reference);
    let created = false;

    if (!invoiceReference) {
        const items = await env.DB.prepare(`
            SELECT
                item_order,
                description,
                details,
                quantity,
                unit_price,
                line_total
            FROM quotation_items
            WHERE quotation_id = ?
            ORDER BY item_order, id
        `).bind(quotation.id).all();

        const now = new Date().toISOString();
        invoiceReference = await generateInvoiceReference(env.DB);
        const issueDate = now.slice(0, 10);
        const dueDate = new Date(
            Date.now() + 7 * 86400000
        ).toISOString().slice(0, 10);

        const result = await env.DB.prepare(`
            INSERT INTO invoices (
                invoice_reference,
                quotation_id,
                customer_id,
                status,
                customer_name,
                brand_name,
                customer_email,
                customer_phone,
                currency,
                issue_date,
                due_date,
                subtotal,
                discount,
                delivery_fee,
                tax,
                grand_total,
                amount_paid,
                balance_due,
                payment_terms,
                payment_instructions,
                customer_note,
                internal_note,
                created_at,
                updated_at
            )
            VALUES (
                ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?
            )
        `).bind(
            invoiceReference,
            quotation.id,
            quotation.customer_id || null,
            quotation.customer_name,
            quotation.brand_name,
            quotation.customer_email,
            quotation.customer_phone,
            quotation.currency || "NGN",
            issueDate,
            dueDate,
            Number(quotation.subtotal || 0),
            Number(quotation.discount || 0),
            Number(quotation.delivery_fee || 0),
            Number(quotation.tax || 0),
            Number(quotation.grand_total || 0),
            Number(quotation.grand_total || 0),
            quotation.payment_terms || "",
            text(env.INVOICE_PAYMENT_INSTRUCTIONS),
            quotation.notes || "",
            `Automatically created from accepted quotation ${quotation.quote_reference}`,
            now,
            now
        ).run();

        const invoiceId = result.meta?.last_row_id;

        if (!invoiceId) {
            throw new Error("The automatic invoice could not be created.");
        }

        await replaceInvoiceItems(
            env.DB,
            invoiceId,
            items.results || [],
            now
        );

        created = true;

        await recordQuotationActivity(env.DB, {
            quotationId: quotation.id,
            activityType: "invoice_created",
            title: "Invoice created automatically",
            details:
                `${invoiceReference} was created immediately after acceptance.`,
            actor: "system",
            createdAt: now
        });
    }

    const latestInvoice = await env.DB.prepare(`
        SELECT status
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();

    if (latestInvoice?.status === "draft") {
        const internalRequest = new Request(
            `https://internal.luxsome/admin/invoices/${encodeURIComponent(
                invoiceReference
            )}/send`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    message:
                        "Thank you for accepting your Luxsome quotation. " +
                        "Your invoice is ready for payment."
                })
            }
        );

        const sendResponse = await handleAdminInvoiceSend(
            internalRequest,
            env,
            invoiceReference
        );

        const sendData = await sendResponse.json().catch(() => ({}));

        if (!sendResponse.ok) {
            throw new Error(
                text(sendData?.error) ||
                text(sendData?.message) ||
                "The invoice was created but could not be emailed."
            );
        }

        await recordQuotationActivity(env.DB, {
            quotationId: quotation.id,
            activityType: "invoice_sent",
            title: "Invoice emailed automatically",
            details:
                `${invoiceReference} was emailed to ${quotation.customer_email}.`,
            actor: "system",
            createdAt: new Date().toISOString()
        });
    }

    return {
        invoiceReference,
        created,
        sent: true
    };
}

async function handleAdminInvoiceDetail(request, env, reference) {
    const invoice = await env.DB.prepare(`
        SELECT
            i.*,
            q.quote_reference
        FROM invoices i
        LEFT JOIN quotations q ON q.id = i.quotation_id
        WHERE i.invoice_reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice not found."
            },
            404,
            request,
            env
        );
    }

    const items = await env.DB.prepare(`
        SELECT
            id,
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total
        FROM invoice_items
        WHERE invoice_id = ?
        ORDER BY item_order, id
    `).bind(invoice.id).all();

    const payments = await env.DB.prepare(`
        SELECT
            id,
            receipt_reference,
            receipt_token,
            amount,
            payment_date,
            payment_method,
            payment_reference,
            notes,
            recorded_by,
            receipt_sent_at,
            receipt_send_count,
            provider,
            provider_reference,
            provider_transaction_id,
            provider_channel AS channel,
            provider_fees_subunit AS fees_subunit,
            created_at
        FROM invoice_payments
        WHERE invoice_id = ?
        ORDER BY payment_date DESC, id DESC
    `).bind(invoice.id).all();

    return jsonResponse(
        {
            success: true,
            invoice: {
                ...invoice,
                items: items.results || [],
                payments: payments.results || []
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminInvoiceUpdate(request, env, reference) {
    const existing=await env.DB.prepare(`SELECT * FROM invoices WHERE invoice_reference=? LIMIT 1`).bind(reference).first();
    if(!existing) return jsonResponse({success:false,message:"Invoice not found."},404,request,env);
    const body=await request.json().catch(()=>({}));
    const statuses=new Set(["draft","sent","partially_paid","paid","overdue","cancelled","void"]);
    if(body.status!==undefined && !statuses.has(text(body.status))) return jsonResponse({success:false,message:"Invalid invoice status."},422,request,env);
    const merged={customerName:body.customerName??existing.customer_name,brandName:body.brandName??existing.brand_name,customerEmail:body.customerEmail??existing.customer_email,customerPhone:body.customerPhone??existing.customer_phone,currency:body.currency??existing.currency,issueDate:body.issueDate??existing.issue_date,dueDate:body.dueDate??existing.due_date,discount:body.discount??existing.discount,deliveryFee:body.deliveryFee??existing.delivery_fee,tax:body.tax??existing.tax,paymentTerms:body.paymentTerms??existing.payment_terms,paymentInstructions:body.paymentInstructions??existing.payment_instructions,customerNote:body.customerNote??existing.customer_note,internalNote:body.internalNote??existing.internal_note,items:body.items};
    let totals={subtotal:Number(existing.subtotal||0),discount:Number(existing.discount||0),deliveryFee:Number(existing.delivery_fee||0),tax:Number(existing.tax||0),grandTotal:Number(existing.grand_total||0)};
    let data=merged;
    if(body.items!==undefined){const v=validateInvoicePayload(merged);if(v.errors.length)return jsonResponse({success:false,message:v.errors[0]},422,request,env);data=v.data;totals=calculateInvoiceTotals(data);}
    const amountPaid=Math.max(0,Number(body.amountPaid??existing.amount_paid)||0); const balance=Math.max(0,totals.grandTotal-amountPaid);
    let status=text(body.status)||existing.status;
    if(!["cancelled","void"].includes(status)){if(amountPaid>=totals.grandTotal && totals.grandTotal>0)status="paid";else if(amountPaid>0)status="partially_paid";else if(existing.due_date && new Date(existing.due_date+'T23:59:59Z')<new Date() && status!=="draft")status="overdue";}
    const now=new Date().toISOString();
    await env.DB.prepare(`UPDATE invoices SET status=?,customer_name=?,brand_name=?,customer_email=?,customer_phone=?,currency=?,issue_date=?,due_date=?,subtotal=?,discount=?,delivery_fee=?,tax=?,grand_total=?,amount_paid=?,balance_due=?,payment_terms=?,payment_instructions=?,customer_note=?,internal_note=?,updated_at=? WHERE id=?`).bind(status,data.customerName,data.brandName,data.customerEmail,data.customerPhone,data.currency,data.issueDate,data.dueDate,totals.subtotal,totals.discount,totals.deliveryFee,totals.tax,totals.grandTotal,amountPaid,balance,data.paymentTerms,data.paymentInstructions,data.customerNote,data.internalNote,now,existing.id).run();
    if(body.items!==undefined) await replaceInvoiceItems(env.DB,existing.id,data.items,now);
    return jsonResponse({success:true,message:"Invoice updated.",invoice:{invoiceReference:reference,status,grandTotal:totals.grandTotal,amountPaid,balanceDue:balance}},200,request,env);
}

function validateInvoicePayload(body){
    const errors=[]; const items=Array.isArray(body.items)?body.items.map((i,index)=>({itemOrder:index,description:text(i.description),details:text(i.details),quantity:Math.max(0,Number(i.quantity)||0),unitPrice:Math.max(0,Number(i.unitPrice??i.unit_price)||0)})):[];
    if(!text(body.customerName)&&!text(body.brandName))errors.push("Enter a customer or brand name.");
    if(!text(body.issueDate))errors.push("Select an issue date.");
    if(!items.length)errors.push("Add at least one invoice item.");
    if(items.some(i=>!i.description))errors.push("Every invoice item needs a description.");
    return {errors,data:{customerName:text(body.customerName),brandName:text(body.brandName),customerEmail:text(body.customerEmail).toLowerCase(),customerPhone:text(body.customerPhone),currency:text(body.currency)||"NGN",issueDate:text(body.issueDate),dueDate:text(body.dueDate),discount:Math.max(0,Number(body.discount)||0),deliveryFee:Math.max(0,Number(body.deliveryFee)||0),tax:Math.max(0,Number(body.tax)||0),paymentTerms:text(body.paymentTerms),paymentInstructions:text(body.paymentInstructions),customerNote:text(body.customerNote),internalNote:text(body.internalNote),items}};
}
function calculateInvoiceTotals(data){const subtotal=data.items.reduce((s,i)=>s+i.quantity*i.unitPrice,0);const grandTotal=Math.max(0,subtotal-data.discount+data.deliveryFee+data.tax);return {subtotal,discount:data.discount,deliveryFee:data.deliveryFee,tax:data.tax,grandTotal};}
async function replaceInvoiceItems(db,id,items,now){await db.prepare(`DELETE FROM invoice_items WHERE invoice_id=?`).bind(id).run();for(let index=0;index<items.length;index++){const i=items[index];const qty=Math.max(0,Number(i.quantity)||0);const unit=Math.max(0,Number(i.unitPrice??i.unit_price)||0);await db.prepare(`INSERT INTO invoice_items (invoice_id,item_order,description,details,quantity,unit_price,line_total,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`).bind(id,index,text(i.description),text(i.details),qty,unit,qty*unit,now,now).run();}}
async function generateInvoiceReference(db){const year=new Date().getUTCFullYear();const prefix=`INV-${year}-`;const last=await db.prepare(`SELECT invoice_reference FROM invoices WHERE invoice_reference LIKE ? ORDER BY invoice_reference DESC LIMIT 1`).bind(`${prefix}%`).first();const n=last?Number(last.invoice_reference.split('-').pop())+1:1;return `${prefix}${String(n).padStart(4,'0')}`;}



async function handleAdminInvoicePaymentList(
    request,
    env,
    invoiceReference
) {
    const invoice = await getInvoiceByReference(
        env.DB,
        invoiceReference
    );

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice not found."
            },
            404,
            request,
            env
        );
    }

    const result = await env.DB.prepare(`
        SELECT
            id,
            receipt_reference,
            receipt_token,
            amount,
            payment_date,
            payment_method,
            payment_reference,
            notes,
            recorded_by,
            receipt_sent_at,
            receipt_send_count,
            provider,
            provider_reference,
            provider_transaction_id,
            provider_channel AS channel,
            provider_fees_subunit AS fees_subunit,
            created_at
        FROM invoice_payments
        WHERE invoice_id = ?
        ORDER BY payment_date DESC, id DESC
    `).bind(invoice.id).all();

    return jsonResponse(
        {
            success: true,
            payments: result.results || []
        },
        200,
        request,
        env
    );
}


async function handleAdminInvoicePaymentCreate(
    request,
    env,
    invoiceReference
) {
    const db = env.DB;

    const invoice = await getInvoiceByReference(
        db,
        invoiceReference
    );

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice not found."
            },
            404,
            request,
            env
        );
    }

    if (["cancelled", "void"].includes(invoice.status)) {
        return jsonResponse(
            {
                success: false,
                message: "Payments cannot be added to this invoice."
            },
            409,
            request,
            env
        );
    }

    /*
     * 1. Validate payment information.
     */
    const body = await request.json().catch(() => ({}));

    const rawAmount = Number(body.amount);
    const amountSubunit = Math.round(rawAmount * 100);

    const paymentDate = text(body.paymentDate);
    const paymentMethod = text(body.paymentMethod);

    const paymentReference =
        text(body.paymentReference).slice(0, 200);

    const notes = text(body.notes).slice(0, 2000);

    if (
        !Number.isFinite(rawAmount) ||
        !Number.isSafeInteger(amountSubunit) ||
        amountSubunit <= 0 ||
        Math.abs(rawAmount - amountSubunit / 100) > 0.00000001
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Enter a valid payment amount greater than zero with no more than two decimal places."
            },
            422,
            request,
            env
        );
    }

    if (!paymentDate) {
        return jsonResponse(
            {
                success: false,
                message: "Select the payment date."
            },
            422,
            request,
            env
        );
    }

    if (!paymentMethod) {
        return jsonResponse(
            {
                success: false,
                message: "Select the payment method."
            },
            422,
            request,
            env
        );
    }

    const amount = amountSubunit / 100;
    const now = new Date().toISOString();

    const receiptToken = generatePublicToken();

    const receiptPrefix =
        `RCT-${new Date(now).getUTCFullYear()}-`;

    /*
     * 2. Insert the payment conditionally.
     *
     * The current outstanding balance is calculated
     * directly from recorded payments.
     *
     * Receipt allocation happens inside the INSERT.
     */
    const insertPayment = db.prepare(`
        INSERT INTO invoice_payments (
            invoice_id,
            receipt_reference,
            receipt_token,
            amount,
            payment_date,
            payment_method,
            payment_reference,
            notes,
            recorded_by,
            created_at,
            updated_at
        )
        SELECT
            invoice.id,
            (${buildNextReceiptReferenceSql()}),
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            'admin',
            ?,
            ?
        FROM invoices AS invoice
        WHERE invoice.id = ?
          AND invoice.status NOT IN (
              'cancelled',
              'void'
          )
          AND (
              CAST(
                  ROUND(invoice.grand_total * 100)
                  AS INTEGER
              )
              -
              COALESCE(
                  (
                      SELECT SUM(
                          CAST(
                              ROUND(amount * 100)
                              AS INTEGER
                          )
                      )
                      FROM invoice_payments
                      WHERE invoice_id = invoice.id
                  ),
                  0
              )
          ) >= ?
    `).bind(
        receiptPrefix,
        receiptPrefix,
        `${receiptPrefix}%`,
        receiptToken,
        amount,
        paymentDate,
        paymentMethod,
        paymentReference || null,
        notes || null,
        now,
        now,
        invoice.id,
        amountSubunit
    );

    /*
     * 3. Recalculate invoice totals only if the
     * payment was successfully inserted.
     *
     * The unique receipt token identifies the
     * payment created by this request.
     */
    const updateInvoice = db.prepare(`
        WITH totals AS (
            SELECT
                COALESCE(
                    SUM(
                        CAST(
                            ROUND(amount * 100)
                            AS INTEGER
                        )
                    ),
                    0
                ) AS paid_subunit
            FROM invoice_payments
            WHERE invoice_id = ?
        )
        UPDATE invoices
        SET
            amount_paid = (
                SELECT paid_subunit / 100.0
                FROM totals
            ),

            balance_due = MAX(
                0,
                CAST(
                    ROUND(grand_total * 100)
                    AS INTEGER
                ) -
                (SELECT paid_subunit FROM totals)
            ) / 100.0,

            status = CASE
                WHEN status IN ('cancelled', 'void')
                    THEN status

                WHEN grand_total > 0
                    AND (SELECT paid_subunit FROM totals)
                        >= CAST(
                            ROUND(grand_total * 100)
                            AS INTEGER
                        )
                    THEN 'paid'

                WHEN (SELECT paid_subunit FROM totals) > 0
                    THEN 'partially_paid'

                ELSE status
            END,

            payment_confirmation_status = NULL,
            updated_at = ?

        WHERE id = ?
          AND EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE invoice_id = ?
                AND receipt_token = ?
          )
    `).bind(
        invoice.id,
        now,
        invoice.id,
        invoice.id,
        receiptToken
    );

    /*
     * 4. Execute both operations atomically.
     */
    const results = await db.batch([
        insertPayment,
        updateInvoice
    ]);

    const paymentInserted =
        Number(results[0]?.meta?.changes || 0) > 0;

    /*
     * 5. Handle a rejected payment.
     */
    if (!paymentInserted) {
        const currentInvoice = await getInvoiceByReference(
            db,
            invoiceReference
        );

        if (!currentInvoice) {
            return jsonResponse(
                {
                    success: false,
                    message: "Invoice not found."
                },
                404,
                request,
                env
            );
        }

        if (
            ["cancelled", "void"].includes(
                currentInvoice.status
            )
        ) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "Payments cannot be added to this invoice."
                },
                409,
                request,
                env
            );
        }

        return jsonResponse(
            {
                success: false,
                message:
                    "The payment is greater than the remaining invoice balance.",
                invoice: {
                    invoiceReference,
                    status: currentInvoice.status,
                    amountPaid: Number(
                        currentInvoice.amount_paid || 0
                    ),
                    balanceDue: Number(
                        currentInvoice.balance_due || 0
                    )
                }
            },
            422,
            request,
            env
        );
    }

    /*
     * 6. Retrieve the committed payment.
     */
    const payment = await db.prepare(`
        SELECT
            id,
            receipt_reference,
            receipt_token,
            amount,
            payment_date,
            payment_method
        FROM invoice_payments
        WHERE receipt_token = ?
          AND invoice_id = ?
        LIMIT 1
    `).bind(
        receiptToken,
        invoice.id
    ).first();

    if (!payment) {
        throw new Error(
            "The recorded payment could not be retrieved."
        );
    }

    /*
     * 7. Record invoice activity.
     *
     * Activity logging must not invalidate an
     * already committed financial transaction.
     */
    try {
        await recordInvoiceActivity(db, {
            invoiceId: invoice.id,
            activityType: "payment_recorded",
            title: "Payment recorded",
            details: [
                `Amount: ${formatInvoiceMoney(
                    amount,
                    invoice.currency
                )}.`,
                `Method: ${paymentMethod}.`,
                paymentReference
                    ? `Reference: ${paymentReference}.`
                    : ""
            ].filter(Boolean).join(" "),
            actor: "admin",
            createdAt: now
        });
    } catch (activityError) {
        console.error(
            "Manual payment activity logging failed",
            activityError
        );
    }

    /*
     * 8. Preserve the existing API response.
     */
    const updatedInvoice = await getInvoiceByReference(
        db,
        invoiceReference
    );

    return jsonResponse(
        {
            success: true,
            message: "Payment recorded and receipt created.",
            payment: {
                id: Number(payment.id),
                receiptReference: payment.receipt_reference,
                receiptToken: payment.receipt_token,
                amount: Number(payment.amount),
                paymentDate: payment.payment_date,
                paymentMethod: payment.payment_method
            },
            invoice: {
                invoiceReference,
                status: updatedInvoice.status,
                amountPaid: Number(
                    updatedInvoice.amount_paid || 0
                ),
                balanceDue: Number(
                    updatedInvoice.balance_due || 0
                )
            }
        },
        201,
        request,
        env
    );
}


async function handleAdminInvoicePaymentDelete(
    request,
    env,
    invoiceReference,
    paymentId
) {
    const db = env.DB;

    /*
     * 1. Retrieve the invoice.
     */
    const invoice = await getInvoiceByReference(
        db,
        invoiceReference
    );

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice not found."
            },
            404,
            request,
            env
        );
    }

    /*
     * 2. Retrieve the payment and check whether
     * it is linked to a payment gateway.
     */
    const payment = await db.prepare(`
        SELECT
            payment.*,
            EXISTS (
                SELECT 1
                FROM payment_gateway_transactions AS gateway
                WHERE gateway.invoice_payment_id = payment.id
            ) AS has_gateway_transaction
        FROM invoice_payments AS payment
        WHERE payment.id = ?
          AND payment.invoice_id = ?
        LIMIT 1
    `).bind(
        paymentId,
        invoice.id
    ).first();

    if (!payment) {
        return jsonResponse(
            {
                success: false,
                message: "Payment not found."
            },
            404,
            request,
            env
        );
    }

    /*
     * 3. Protect gateway-backed payments.
     */
    const isGatewayPayment =
        Boolean(text(payment.provider)) ||
        Boolean(text(payment.provider_reference)) ||
        Boolean(text(payment.provider_transaction_id)) ||
        text(payment.recorded_by).toLowerCase() === "paystack" ||
        Number(payment.has_gateway_transaction) === 1;

    if (isGatewayPayment) {
        return jsonResponse(
            {
                success: false,
                code: "GATEWAY_PAYMENT_DELETE_FORBIDDEN",
                message:
                    "Verified payment gateway transactions cannot be deleted. Use the appropriate refund or reconciliation process."
            },
            409,
            request,
            env
        );
    }

    /*
     * 4. Protect receipts already issued to customers.
     */
    if (
        text(payment.receipt_sent_at) ||
        Number(payment.receipt_send_count || 0) > 0
    ) {
        return jsonResponse(
            {
                success: false,
                code: "ISSUED_RECEIPT_DELETE_FORBIDDEN",
                message:
                    "This payment has an issued receipt and cannot be deleted directly. It requires an administrative correction."
            },
            409,
            request,
            env
        );
    }

    const now = new Date().toISOString();

    /*
     * 5. Delete only an eligible manual payment.
     *
     * Repeat the protection checks inside the
     * database write to avoid race conditions.
     */
    const deletePayment = db.prepare(`
        DELETE FROM invoice_payments
        WHERE id = ?
          AND invoice_id = ?
          AND COALESCE(TRIM(provider), '') = ''
          AND COALESCE(TRIM(provider_reference), '') = ''
          AND COALESCE(TRIM(provider_transaction_id), '') = ''
          AND LOWER(
              COALESCE(TRIM(recorded_by), '')
          ) <> 'paystack'
          AND COALESCE(TRIM(receipt_sent_at), '') = ''
          AND COALESCE(receipt_send_count, 0) = 0
          AND NOT EXISTS (
              SELECT 1
              FROM payment_gateway_transactions AS gateway
              WHERE gateway.invoice_payment_id =
                  invoice_payments.id
          )
          AND NOT EXISTS (
              SELECT 1
              FROM payment_gateway_receipt_outbox AS outbox
              WHERE outbox.invoice_payment_id =
                  invoice_payments.id
          )
    `).bind(
        paymentId,
        invoice.id
    );

    /*
     * 6. Recalculate the invoice only when the
     * preceding DELETE removed a payment.
     */
    const updateInvoice = db.prepare(`
        WITH totals AS (
            SELECT
                COALESCE(
                    SUM(
                        CAST(
                            ROUND(amount * 100)
                            AS INTEGER
                        )
                    ),
                    0
                ) AS paid_subunit
            FROM invoice_payments
            WHERE invoice_id = ?
        )
        UPDATE invoices
        SET
            amount_paid = (
                SELECT paid_subunit / 100.0
                FROM totals
            ),

            balance_due = MAX(
                0,
                CAST(
                    ROUND(grand_total * 100)
                    AS INTEGER
                ) -
                (SELECT paid_subunit FROM totals)
            ) / 100.0,

            status = CASE
                WHEN status IN ('cancelled', 'void')
                    THEN status

                WHEN grand_total > 0
                    AND (SELECT paid_subunit FROM totals)
                        >= CAST(
                            ROUND(grand_total * 100)
                            AS INTEGER
                        )
                    THEN 'paid'

                WHEN (SELECT paid_subunit FROM totals) > 0
                    THEN 'partially_paid'

                WHEN status = 'draft'
                    THEN 'draft'

                WHEN due_date IS NOT NULL
                    AND datetime(
                        due_date || 'T23:59:59Z'
                    ) < datetime(?)
                    THEN 'overdue'

                ELSE 'sent'
            END,

            payment_confirmation_status = NULL,
            updated_at = ?

        WHERE id = ?
          AND changes() = 1
    `).bind(
        invoice.id,
        now,
        now,
        invoice.id
    );

    /*
     * 7. Execute deletion and recalculation atomically.
     */
    const results = await db.batch([
        deletePayment,
        updateInvoice
    ]);

    const paymentDeleted =
        Number(results[0]?.meta?.changes || 0) === 1;

    if (!paymentDeleted) {
        return jsonResponse(
            {
                success: false,
                code: "PAYMENT_DELETE_CONFLICT",
                message:
                    "This payment no longer exists or is protected from deletion. Refresh the invoice and try again."
            },
            409,
            request,
            env
        );
    }

    /*
     * 8. Record the administrative activity.
     */
    try {
        await recordInvoiceActivity(db, {
            invoiceId: invoice.id,
            activityType: "payment_deleted",
            title: "Payment removed",
            details:
                `${payment.receipt_reference} for ` +
                `${formatInvoiceMoney(
                    payment.amount,
                    invoice.currency
                )} was removed.`,
            actor: "admin",
            createdAt: now
        });
    } catch (activityError) {
        console.error(
            "Payment deletion activity logging failed",
            activityError
        );
    }

    /*
     * 9. Preserve the existing API response.
     */
    return jsonResponse(
        {
            success: true,
            message:
                "Payment removed and invoice balance recalculated."
        },
        200,
        request,
        env
    );
}

const PAYSTACK_RECEIPT_OUTBOX_CONFIG = {
    batchSize: 10,
    maxAttempts: 6,
    leaseMinutes: 5,
    retryMinutes: [5, 15, 30, 60, 180]
};


async function claimPaystackReceiptOutboxItem(
    db,
    paymentId
) {
    const now = new Date().toISOString();

    const leaseToken = crypto.randomUUID();

    const leaseUntil = new Date(
        Date.now() +
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.leaseMinutes *
        60 * 1000
    ).toISOString();

    const result = await db.prepare(`
        UPDATE payment_gateway_receipt_outbox
        SET
            status = 'sending',
            attempts = attempts + 1,
            lease_token = ?,
            lease_until = ?,
            updated_at = ?
        WHERE invoice_payment_id = ?
          AND attempts < ?
          AND (
              (
                  status IN ('pending', 'failed')
                  AND next_attempt_at IS NOT NULL
                  AND next_attempt_at <= ?
              )
              OR
              (
                  status = 'sending'
                  AND lease_until IS NOT NULL
                  AND lease_until <= ?
              )
          )
    `).bind(
        leaseToken,
        leaseUntil,
        now,
        paymentId,
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.maxAttempts,
        now,
        now
    ).run();

    if (Number(result.meta?.changes || 0) !== 1) {
        return null;
    }

    return await db.prepare(`
        SELECT *
        FROM payment_gateway_receipt_outbox
        WHERE invoice_payment_id = ?
          AND lease_token = ?
        LIMIT 1
    `).bind(
        paymentId,
        leaseToken
    ).first();
}


async function markPaystackReceiptOutboxSent(
    db,
    paymentId,
    leaseToken
) {
    const now = new Date().toISOString();

    const result = await db.prepare(`
        UPDATE payment_gateway_receipt_outbox
        SET
            status = 'sent',
            next_attempt_at = NULL,
            lease_until = NULL,
            lease_token = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE invoice_payment_id = ?
          AND status = 'sending'
          AND lease_token = ?
          AND EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE id = ?
                AND receipt_sent_at IS NOT NULL
                AND trim(receipt_sent_at) <> ''
          )
    `).bind(
        now,
        paymentId,
        leaseToken,
        paymentId
    ).run();

    return Number(result.meta?.changes || 0) === 1;
}


async function markPaystackReceiptOutboxFailed(
    db,
    item,
    error
) {
    const now = new Date().toISOString();

    const attempts = Number(item.attempts || 0);

    const exhausted =
        attempts >=
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.maxAttempts;

    const retryIndex = Math.max(
        0,
        Math.min(
            attempts - 1,
            PAYSTACK_RECEIPT_OUTBOX_CONFIG
                .retryMinutes.length - 1
        )
    );

    const retryMinutes =
        PAYSTACK_RECEIPT_OUTBOX_CONFIG
            .retryMinutes[retryIndex];

    const nextAttemptAt = exhausted
        ? null
        : new Date(
            Date.now() + retryMinutes * 60 * 1000
        ).toISOString();

    const errorMessage = (
        error instanceof Error
            ? error.message
            : String(error || "Receipt delivery failed.")
    ).slice(0, 2000);

    const result = await db.prepare(`
        UPDATE payment_gateway_receipt_outbox
        SET
            status = 'failed',
            next_attempt_at = ?,
            lease_until = NULL,
            lease_token = NULL,
            last_error = ?,
            updated_at = ?
        WHERE invoice_payment_id = ?
          AND status = 'sending'
          AND lease_token = ?
    `).bind(
        nextAttemptAt,
        errorMessage,
        now,
        item.invoice_payment_id,
        item.lease_token
    ).run();

    return {
        updated:
            Number(result.meta?.changes || 0) === 1,
        exhausted,
        nextAttemptAt
    };
}


async function processPaystackReceiptOutbox(env) {
    const db = env.DB;

    const now = new Date().toISOString();

    const summary = {
        selected: 0,
        claimed: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        exhausted: 0
    };

    /*
     * 1. Repair outbox records where receipt delivery
     * was recorded but the outbox was not updated.
     */
    await db.prepare(`
        UPDATE payment_gateway_receipt_outbox
        SET
            status = 'sent',
            next_attempt_at = NULL,
            lease_until = NULL,
            lease_token = NULL,
            last_error = NULL,
            updated_at = ?
        WHERE status <> 'sent'
          AND EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE id =
                  payment_gateway_receipt_outbox.invoice_payment_id
                AND receipt_sent_at IS NOT NULL
                AND trim(receipt_sent_at) <> ''
          )
    `).bind(now).run();

    /*
     * 2. Recover expired leases that have exhausted
     * their automatic retry allowance.
     */
    await db.prepare(`
        UPDATE payment_gateway_receipt_outbox
        SET
            status = 'failed',
            next_attempt_at = NULL,
            lease_until = NULL,
            lease_token = NULL,
            last_error = COALESCE(
                last_error,
                'Processing lease expired after final attempt.'
            ),
            updated_at = ?
        WHERE status = 'sending'
          AND lease_until <= ?
          AND attempts >= ?
    `).bind(
        now,
        now,
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.maxAttempts
    ).run();

    /*
     * 3. Retrieve eligible receipt records.
     */
    const dueItems = await db.prepare(`
        SELECT invoice_payment_id
        FROM payment_gateway_receipt_outbox
        WHERE attempts < ?
          AND (
              (
                  status IN ('pending', 'failed')
                  AND next_attempt_at IS NOT NULL
                  AND next_attempt_at <= ?
              )
              OR
              (
                  status = 'sending'
                  AND lease_until IS NOT NULL
                  AND lease_until <= ?
              )
          )
        ORDER BY
            COALESCE(next_attempt_at, lease_until),
            created_at
        LIMIT ?
    `).bind(
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.maxAttempts,
        now,
        now,
        PAYSTACK_RECEIPT_OUTBOX_CONFIG.batchSize
    ).all();

    const items = dueItems.results || [];

    summary.selected = items.length;

    /*
     * 4. Process receipts individually.
     */
    for (const candidate of items) {
        let item = null;

        try {
            item = await claimPaystackReceiptOutboxItem(
                db,
                candidate.invoice_payment_id
            );

            if (!item) {
                summary.skipped += 1;
                continue;
            }

            summary.claimed += 1;

            /*
             * 5. Use the existing receipt email function.
             */
            const delivery =
                await sendAutomaticPaymentReceipt(
                    env,
                    item.invoice_payment_id
                );

            if (
                delivery?.sent === true ||
                delivery?.alreadySent === true
            ) {
                const marked =
                    await markPaystackReceiptOutboxSent(
                        db,
                        item.invoice_payment_id,
                        item.lease_token
                    );

                if (marked) {
                    summary.sent += 1;
                } else {
                    summary.skipped += 1;
                }

                continue;
            }

            throw new Error(
                delivery?.error ||
                delivery?.reason ||
                "Receipt delivery was unsuccessful."
            );

        } catch (error) {
            summary.failed += 1;

            console.error(
                "Paystack receipt outbox processing failed",
                {
                    paymentId:
                        candidate.invoice_payment_id,
                    error:
                        error instanceof Error
                            ? error.message
                            : String(error)
                }
            );

            if (item) {
                try {
                    const failure =
                        await markPaystackReceiptOutboxFailed(
                            db,
                            item,
                            error
                        );

                    if (
                        failure.updated &&
                        failure.exhausted
                    ) {
                        summary.exhausted += 1;
                    }

                } catch (databaseError) {
                    console.error(
                        "Unable to update failed receipt outbox item",
                        databaseError
                    );
                }
            }
        }
    }

    console.info(
        "Paystack receipt outbox processing completed",
        summary
    );

    return summary;
}

async function sendAutomaticPaymentReceipt(
    env,
    paymentId
) {
    const payment = await env.DB.prepare(`
        SELECT
            p.*,
            i.invoice_reference,
            i.customer_name,
            i.brand_name,
            i.customer_email,
            i.customer_phone,
            i.currency,
            i.grand_total,
            i.amount_paid,
            i.balance_due
        FROM invoice_payments p
        INNER JOIN invoices i ON i.id = p.invoice_id
        WHERE p.id = ?
        LIMIT 1
    `).bind(paymentId).first();

    if (!payment) {
        return {
            sent: false,
            reason: "payment_not_found"
        };
    }

    /*
     * Idempotency guard:
     * Paystack's webhook and browser callback may both reach payment
     * finalization. If a receipt has already been emailed, do nothing.
     */
    if (text(payment.receipt_sent_at)) {
        return {
            sent: false,
            alreadySent: true,
            reason: "already_sent"
        };
    }

    const customerEmail = text(payment.customer_email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return {
            sent: false,
            reason: "invalid_customer_email"
        };
    }

    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return {
            sent: false,
            reason: "email_not_configured"
        };
    }

    const publicSiteUrl =
        text(env.PUBLIC_SITE_URL) ||
        "https://www.luxsomepackaging.com";

    const receiptUrl =
        `${publicSiteUrl.replace(/\/$/, "")}/receipt/` +
        `?token=${encodeURIComponent(payment.receipt_token)}`;

    const remainingBalance = Number(payment.balance_due || 0);
    const message = remainingBalance <= 0
        ? "Your invoice is now paid in full. Thank you for completing your payment."
        : `Your payment has been received. Your remaining invoice balance is ${formatInvoiceMoney(remainingBalance, payment.currency)}.`;

    const payload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject:
            remainingBalance <= 0
                ? `Payment complete — ${payment.invoice_reference}`
                : `Payment receipt ${payment.receipt_reference} from Luxsome Packaging`,
        html: buildReceiptEmailHtml({
            payment,
            receiptUrl,
            message
        })
    };

    if (env.REPLY_TO_EMAIL) {
        payload.reply_to = env.REPLY_TO_EMAIL;
    }

    const resendResponse = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
            "Idempotency-Key":
    `luxsome-${text(env.ENVIRONMENT) || "unknown"}-receipt-${payment.id}-${payment.receipt_reference}`
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000)
    });

    const resendData = await safeJson(resendResponse);

    if (!resendResponse.ok) {
        console.error("Automatic receipt email failed", {
            paymentId,
            status: resendResponse.status,
            response: resendData
        });

        return {
            sent: false,
            reason: "resend_rejected",
            error:
                text(resendData?.message) ||
                "Resend rejected the receipt email."
        };
    }

    const now = new Date().toISOString();

    /*
     * Only one caller gets to mark/send the receipt. If another concurrent
     * request already marked it sent, this update will affect zero rows.
     */
    const updateResult = await env.DB.prepare(`
        UPDATE invoice_payments
        SET
            receipt_sent_at = ?,
            receipt_send_count = COALESCE(receipt_send_count, 0) + 1,
            resend_email_id = ?,
            updated_at = ?
        WHERE id = ?
          AND (receipt_sent_at IS NULL OR trim(receipt_sent_at) = '')
    `).bind(
        now,
        text(resendData?.id),
        now,
        payment.id
    ).run();

    await recordInvoiceActivity(env.DB, {
        invoiceId: payment.invoice_id,
        activityType: "receipt_sent",
        title:
            remainingBalance <= 0
                ? "Final payment receipt emailed"
                : "Payment receipt emailed automatically",
        details:
            `${payment.receipt_reference} sent automatically to ${customerEmail}.`,
        actor: "system",
        createdAt: now
    });

    return {
        sent: true,
        receiptReference: payment.receipt_reference,
        sentAt: now,
        portalUrl: receiptUrl
    };
}

async function handleAdminReceiptSend(
    request,
    env,
    paymentId
) {
    const payment = await env.DB.prepare(`
        SELECT
            p.*,
            i.invoice_reference,
            i.customer_name,
            i.brand_name,
            i.customer_email,
            i.customer_phone,
            i.currency,
            i.grand_total,
            i.amount_paid,
            i.balance_due
        FROM invoice_payments p
        INNER JOIN invoices i ON i.id = p.invoice_id
        WHERE p.id = ?
        LIMIT 1
    `).bind(paymentId).first();

    if (!payment) {
        return jsonResponse(
            {
                success: false,
                message: "Payment receipt not found."
            },
            404,
            request,
            env
        );
    }

    const customerEmail = text(payment.customer_email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Add a valid customer email before sending the receipt."
            },
            422,
            request,
            env
        );
    }

    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return jsonResponse(
            {
                success: false,
                message: "Receipt email delivery is not configured."
            },
            500,
            request,
            env
        );
    }

    const publicSiteUrl =
        text(env.PUBLIC_SITE_URL) ||
        "https://www.luxsomepackaging.com";

    const receiptUrl =
        `${publicSiteUrl.replace(/\/$/, "")}/receipt/` +
        `?token=${encodeURIComponent(payment.receipt_token)}`;

    const body = await request.json().catch(() => ({}));
    const message = text(body.message).slice(0, 2000);

    const payload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject:
            `Payment receipt ${payment.receipt_reference} ` +
            `from Luxsome Packaging`,
        html: buildReceiptEmailHtml({
            payment,
            receiptUrl,
            message
        })
    };

    if (env.REPLY_TO_EMAIL) {
        payload.reply_to = env.REPLY_TO_EMAIL;
    }

    const resendResponse = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
    });

    const resendData = await safeJson(resendResponse);

    if (!resendResponse.ok) {
        return jsonResponse(
            {
                success: false,
                message: "The receipt email could not be sent.",
                error:
                    text(resendData?.message) ||
                    "Resend rejected the email request."
            },
            502,
            request,
            env
        );
    }

    const now = new Date().toISOString();

    await env.DB.prepare(`
        UPDATE invoice_payments
        SET
            receipt_sent_at = ?,
            receipt_send_count = COALESCE(receipt_send_count, 0) + 1,
            resend_email_id = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        now,
        text(resendData?.id),
        now,
        payment.id
    ).run();

    await recordInvoiceActivity(env.DB, {
        invoiceId: payment.invoice_id,
        activityType: "receipt_sent",
        title:
            Number(payment.receipt_send_count || 0) > 0
                ? "Receipt resent"
                : "Receipt emailed",
        details:
            `${payment.receipt_reference} sent to ${customerEmail}.`,
        actor: "admin",
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Receipt sent to the customer.",
            receipt: {
                receiptReference: payment.receipt_reference,
                sentAt: now,
                portalUrl: receiptUrl
            }
        },
        200,
        request,
        env
    );
}

async function handlePublicReceiptRequest(request, env, url) {
    const match = url.pathname.match(
        /^\/public\/receipts\/([a-f0-9]{64})$/
    );

    if (!match || request.method !== "GET") {
        return jsonResponse(
            {
                success: false,
                message: "Receipt link not found."
            },
            404,
            request,
            env
        );
    }

    const receipt = await env.DB.prepare(`
        SELECT
            p.id,
            p.receipt_reference,
            p.amount,
            p.payment_date,
            p.payment_method,
            p.payment_reference,
            p.notes,
            p.provider,
            p.provider_reference,
            p.provider_transaction_id,
            p.provider_channel AS channel,
            p.provider_fees_subunit AS fees_subunit,
            p.created_at,
            i.invoice_reference,
            i.customer_name,
            i.brand_name,
            i.currency,
            i.grand_total,
            (
                SELECT COALESCE(SUM(p2.amount), 0)
                FROM invoice_payments p2
                WHERE p2.invoice_id = p.invoice_id
                  AND (
                      p2.payment_date < p.payment_date
                      OR (
                          p2.payment_date = p.payment_date
                          AND p2.id <= p.id
                      )
                  )
            ) AS amount_paid_at_receipt,
            MAX(
                0,
                i.grand_total - (
                    SELECT COALESCE(SUM(p3.amount), 0)
                    FROM invoice_payments p3
                    WHERE p3.invoice_id = p.invoice_id
                      AND (
                          p3.payment_date < p.payment_date
                          OR (
                              p3.payment_date = p.payment_date
                              AND p3.id <= p.id
                          )
                      )
                )
            ) AS balance_due_at_receipt,
            i.amount_paid AS current_amount_paid,
            i.balance_due AS current_balance_due,
            i.status AS current_invoice_status
        FROM invoice_payments p
        INNER JOIN invoices i ON i.id = p.invoice_id
        WHERE p.receipt_token = ?
        LIMIT 1
    `).bind(match[1]).first();

    if (!receipt) {
        return jsonResponse(
            {
                success: false,
                message: "This receipt link is invalid."
            },
            404,
            request,
            env
        );
    }

    return jsonResponse(
        {
            success: true,
            receipt
        },
        200,
        request,
        env
    );
}

async function getInvoiceByReference(
    db,
    invoiceReference
) {
    return await db.prepare(`
        SELECT *
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();
}


function prepareInvoicePaymentTotalsUpdate(
    db,
    invoiceId,
    now
) {
    return db.prepare(`
        WITH payment_totals AS (
            SELECT
                COALESCE(
                    SUM(CAST(ROUND(amount * 100) AS INTEGER)),
                    0
                ) AS paid_subunit
            FROM invoice_payments
            WHERE invoice_id = ?
        ),
        invoice_totals AS (
            SELECT
                id,
                CAST(
                    ROUND(grand_total * 100) AS INTEGER
                ) AS total_subunit,
                (SELECT paid_subunit FROM payment_totals)
                    AS paid_subunit
            FROM invoices
            WHERE id = ?
        )
        UPDATE invoices
        SET
            amount_paid = (
                SELECT paid_subunit / 100.0
                FROM invoice_totals
            ),

            balance_due = (
                SELECT MAX(
                    0,
                    total_subunit - paid_subunit
                ) / 100.0
                FROM invoice_totals
            ),

            status = CASE
                WHEN status IN ('cancelled', 'void')
                    THEN status

                WHEN (
                    SELECT total_subunit > 0
                        AND paid_subunit >= total_subunit
                    FROM invoice_totals
                )
                    THEN 'paid'

                WHEN (
                    SELECT paid_subunit > 0
                    FROM invoice_totals
                )
                    THEN 'partially_paid'

                WHEN status = 'draft'
                    THEN 'draft'

                WHEN due_date IS NOT NULL
                    AND datetime(
                        due_date || 'T23:59:59Z'
                    ) < datetime(?)
                    THEN 'overdue'

                ELSE 'sent'
            END,

            payment_confirmation_status = NULL,
            updated_at = ?

        WHERE id = ?
    `).bind(
        invoiceId,
        invoiceId,
        now,
        now,
        invoiceId
    );
}

async function recalculateInvoicePaymentTotals(
    db,
    invoiceId,
    now
) {
    const result = await prepareInvoicePaymentTotalsUpdate(
        db,
        invoiceId,
        now
    ).run();

    if (!result.meta?.changes) {
        throw new Error(
            "Invoice not found during payment recalculation."
        );
    }

    return result;
}

function buildNextReceiptReferenceSql() {
    return `
        SELECT
            ? || printf(
                '%04d',
                COALESCE(
                    MAX(
                        CAST(
                            SUBSTR(
                                receipt_reference,
                                LENGTH(?) + 1
                            ) AS INTEGER
                        )
                    ),
                    0
                ) + 1
            )
        FROM invoice_payments
        WHERE receipt_reference LIKE ?
    `;
}

async function generateReceiptReference(db) {
    const year = new Date().getUTCFullYear();
    const prefix = `RCT-${year}-`;

    const result = await db.prepare(`
        SELECT (
            ${buildNextReceiptReferenceSql()}
        ) AS receipt_reference
    `).bind(
        prefix,
        prefix,
        `${prefix}%`
    ).first();

    if (!result?.receipt_reference) {
        throw new Error(
            "Unable to generate receipt reference."
        );
    }

    return result.receipt_reference;
}

function buildReceiptEmailHtml({
    payment,
    receiptUrl,
    message
}) {
    const customer =
        text(payment.brand_name) ||
        text(payment.customer_name) ||
        "Valued customer";

    return `
<!doctype html>
<html>
<body style="margin:0;background:#f8f4ef;color:#2e1c15;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td align="center" style="padding:32px 14px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#fff;border:1px solid #e4d8d0;">
<tr>
<td style="padding:36px 38px;">
<p style="margin:0 0 8px;font:600 11px Arial,sans-serif;letter-spacing:2px;color:#8d654d;">
LUXSOME PACKAGING
</p>
<h1 style="margin:0;font:400 34px Georgia,serif;">
Payment received
</h1>
<p style="margin:14px 0 0;font:400 15px/1.7 Arial,sans-serif;color:#6d574b;">
Hello ${escapeHtml(customer)}, thank you. We have recorded your payment.
</p>
${message ? `
<div style="margin:22px 0;padding:16px 18px;background:#f8f4ef;font:400 14px/1.7 Arial,sans-serif;">
${escapeHtml(message)}
</div>` : ""}
<div style="margin:26px 0;padding:24px;background:#2e1c15;color:#fff;text-align:center;">
<div style="font:600 10px Arial,sans-serif;letter-spacing:1.5px;color:#d8c4b7;">
AMOUNT RECEIVED
</div>
<div style="margin-top:8px;font:400 34px Georgia,serif;">
${escapeHtml(formatInvoiceMoney(payment.amount, payment.currency))}
</div>
</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font:400 13px/1.6 Arial,sans-serif;">
<tr>
<td style="padding:9px 0;border-bottom:1px solid #eadfd7;">Receipt</td>
<td align="right" style="padding:9px 0;border-bottom:1px solid #eadfd7;font-weight:700;">
${escapeHtml(payment.receipt_reference)}
</td>
</tr>
<tr>
<td style="padding:9px 0;border-bottom:1px solid #eadfd7;">Invoice</td>
<td align="right" style="padding:9px 0;border-bottom:1px solid #eadfd7;font-weight:700;">
${escapeHtml(payment.invoice_reference)}
</td>
</tr>
<tr>
<td style="padding:9px 0;border-bottom:1px solid #eadfd7;">Payment date</td>
<td align="right" style="padding:9px 0;border-bottom:1px solid #eadfd7;">
${escapeHtml(payment.payment_date)}
</td>
</tr>
<tr>
<td style="padding:9px 0;border-bottom:1px solid #eadfd7;">Payment method</td>
<td align="right" style="padding:9px 0;border-bottom:1px solid #eadfd7;">
${escapeHtml(payment.payment_method)}
</td>
</tr>
<tr>
<td style="padding:9px 0;">Remaining balance</td>
<td align="right" style="padding:9px 0;font-weight:700;">
${escapeHtml(formatInvoiceMoney(payment.balance_due, payment.currency))}
</td>
</tr>
</table>
<div style="margin:28px 0 4px;text-align:center;">
<a href="${escapeHtml(receiptUrl)}" style="display:inline-block;padding:15px 24px;background:#2e1c15;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:1px;">
VIEW RECEIPT
</a>
</div>
</td>
</tr>
<tr>
<td style="padding:22px 38px;border-top:1px solid #e4d8d0;text-align:center;font:400 11px/1.7 Arial,sans-serif;color:#806b60;">
Luxsome Packaging · Lagos, Nigeria<br>
hello@luxsomepackaging.com
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;
}

async function handleAdminPaymentLink(request, env, kind, reference) {
    const fail = (message, status = 409) => jsonResponse({success:false,message},status,request,env);
    const body = await request.json().catch(() => null);
    if (!body || !["copy", "send"].includes(body.action)) return fail("Invalid payment link action.",400);
    if (kind === "quotations") {
        const quote = await env.DB.prepare("SELECT * FROM quotations WHERE quote_reference=?").bind(reference).first();
        if (!quote) return fail("Quotation not found.",404);
        if (!["draft","sent","accepted"].includes(quote.status) || (quote.status !== "accepted" && quote.expiry_date && quote.expiry_date < new Date().toISOString().slice(0,10))) return fail("Quotation is no longer payable.");
        if (text(quote.currency || "NGN").toUpperCase() !== "NGN" || !isValidEmail(text(quote.customer_email)) || !(Number(quote.grand_total)>0)) return fail("Quotation requires a valid email, NGN currency and positive total.");
        const now = new Date().toISOString();
        const candidate = await generateInvoiceReference(env.DB);
        const token = generatePublicToken();
        // Atomic conditional creation: concurrent requests reuse the active invoice.
        await env.DB.batch([
            env.DB.prepare(`INSERT INTO invoices (invoice_reference,quotation_id,customer_id,status,customer_name,brand_name,customer_email,customer_phone,currency,issue_date,due_date,subtotal,discount,delivery_fee,tax,grand_total,amount_paid,balance_due,payment_terms,payment_instructions,customer_note,internal_note,created_at,updated_at,public_token)
                SELECT ?,id,customer_id,'sent',customer_name,brand_name,customer_email,customer_phone,currency,?,?,subtotal,discount,delivery_fee,tax,grand_total,0,grand_total,payment_terms,?,notes,?,?,?,? FROM quotations q WHERE id=? AND updated_at=? AND status IN ('draft','sent','accepted') AND NOT EXISTS (SELECT 1 FROM invoices WHERE quotation_id=q.id AND status NOT IN ('cancelled','void'))`).bind(candidate,now.slice(0,10),quote.expiry_date || new Date(Date.now()+7*86400000).toISOString().slice(0,10),text(env.INVOICE_PAYMENT_INSTRUCTIONS),`Payment link for ${reference}`,now,now,token,quote.id,quote.updated_at),
            env.DB.prepare(`INSERT INTO invoice_items (invoice_id,item_order,description,details,quantity,unit_price,line_total,created_at,updated_at) SELECT i.id,qi.item_order,qi.description,qi.details,qi.quantity,qi.unit_price,qi.line_total,?,? FROM quotation_items qi JOIN invoices i ON i.quotation_id=qi.quotation_id WHERE i.public_token=?`).bind(now,now,token),
            env.DB.prepare(`UPDATE quotations SET status='sent',updated_at=? WHERE id=? AND status='draft' AND EXISTS (SELECT 1 FROM invoices WHERE quotation_id=quotations.id AND status NOT IN ('cancelled','void'))`).bind(now,quote.id)
        ]);
        const linked = await env.DB.prepare("SELECT invoice_reference,grand_total,currency,customer_email FROM invoices WHERE quotation_id=? AND status NOT IN ('cancelled','void') ORDER BY id DESC LIMIT 2").bind(quote.id).all();
        if (linked.results?.length !== 1) return fail("Exactly one active linked invoice is required. Retry or check the quotation.");
        const item = linked.results[0];
        if (Math.round(Number(item.grand_total)*100)!==Math.round(Number(quote.grand_total)*100) || item.currency!==quote.currency || text(item.customer_email).toLowerCase()!==text(quote.customer_email).toLowerCase()) return fail("Linked invoice differs from quotation. Review it before sending.");
        reference = item.invoice_reference;
    }
    let invoice = await getInvoiceByReference(env.DB, reference);
    if (!invoice) return fail("Invoice not found.",404);
    if (!["draft","sent","overdue","partially_paid"].includes(invoice.status)) return fail("Only issued, unpaid invoices can receive payment links.");
    if (text(invoice.currency || "NGN").toUpperCase() !== "NGN") return fail("Online payment is available for NGN invoices only.");
    const email = text(invoice.customer_email).toLowerCase();
    if (!isValidEmail(email)) return fail("Add a valid customer email first.",422);
    const paid = await env.DB.prepare("SELECT COALESCE(SUM(CAST(ROUND(amount*100) AS INTEGER)),0) AS paid FROM invoice_payments WHERE invoice_id=?").bind(invoice.id).first();
    const balance = Math.round(Number(invoice.grand_total)*100) - Number(paid.paid);
    if (!Number.isSafeInteger(balance) || balance <= 0) return fail("No outstanding balance remains.");
    if (invoice.status === "draft") {
        await env.DB.prepare("UPDATE invoices SET status='sent',updated_at=? WHERE id=? AND status='draft'").bind(new Date().toISOString(),invoice.id).run();
        invoice = await getInvoiceByReference(env.DB,reference);
        if (!["sent","overdue","partially_paid"].includes(invoice.status)) return fail("Invoice status changed. Retry.");
    }
    if (!invoice.public_token) {
        await env.DB.prepare("UPDATE invoices SET public_token=? WHERE id=? AND (public_token IS NULL OR public_token='')").bind(generatePublicToken(),invoice.id).run();
        invoice = await getInvoiceByReference(env.DB,reference);
    }
    if (!/^[a-f0-9]{64}$/.test(invoice.public_token || "")) return fail("Invalid invoice portal token.");
    const url = `${(text(env.PUBLIC_SITE_URL)||"https://www.luxsomepackaging.com").replace(/\/$/, "")}/invoice/?token=${encodeURIComponent(invoice.public_token)}#paymentCard`;
    if (body.action === "send") {
        if (!env.RESEND_API_KEY || !env.FROM_EMAIL) return fail("Email delivery is not configured.",503);
        const amount = new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:2,maximumFractionDigits:2}).format(balance/100);
        const payload = {from:env.FROM_EMAIL,to:[email],subject:`Payment link — ${reference}`,html:`<div style="font-family:Arial;color:#49271c;max-width:560px;margin:auto"><h2>LUXSOME PACKAGING</h2><p>Dear ${escapeHtml(invoice.customer_name || "Customer")},</p><p>Your secure payment link for invoice ${escapeHtml(reference)} is ready.</p><p>Outstanding balance at time of sending: <strong>${escapeHtml(amount)}</strong></p><p><a style="display:inline-block;background:#653827;color:white;padding:16px 24px;border-radius:8px;text-decoration:none" href="${escapeHtml(url)}">Pay invoice securely</a></p><p>Your current balance and available payment options will be confirmed on the invoice page before checkout. Payments are powered by Paystack.</p><p>Thank you for choosing Luxsome Packaging.</p></div>`};
        if (env.REPLY_TO_EMAIL) payload.reply_to=env.REPLY_TO_EMAIL;
        const response=await fetch(RESEND_EMAIL_ENDPOINT,{method:"POST",headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,"Content-Type":"application/json"},body:JSON.stringify(payload)});
        if (!response.ok) return fail("Payment email could not be sent.",502);
    }
    await recordInvoiceActivity(env.DB,{invoiceId:invoice.id,activityType:body.action === "send" ? "payment_link_sent" : "payment_link_generated",title:body.action === "send" ? "Payment link email accepted" : "Payment link generated",details:body.action === "send" ? `Sent to ${email}.` : null,actor:"admin",createdAt:new Date().toISOString()});
    return jsonResponse({success:true,url,balance:balance/100,message:body.action === "send" ? "Payment email accepted for delivery." : "Payment link ready."},200,request,env);
}

async function handleAdminInvoiceSend(request, env, invoiceReference) {
    const invoice = await env.DB.prepare(`
        SELECT *
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();

    if (!invoice) {
        return jsonResponse(
            { success: false, message: "Invoice not found." },
            404,
            request,
            env
        );
    }

    const customerEmail = text(invoice.customer_email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return jsonResponse(
            {
                success: false,
                message: "Please add a valid customer email before sending."
            },
            422,
            request,
            env
        );
    }

    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return jsonResponse(
            {
                success: false,
                message: "Invoice email delivery is not configured."
            },
            500,
            request,
            env
        );
    }

    let publicToken = text(invoice.public_token);

    if (!publicToken) {
        publicToken = generatePublicToken();

        await env.DB.prepare(`
            UPDATE invoices
            SET public_token = ?, updated_at = ?
            WHERE id = ?
        `).bind(publicToken, new Date().toISOString(), invoice.id).run();
    }

    const itemsResult = await env.DB.prepare(`
        SELECT description, details, quantity, unit_price, line_total
        FROM invoice_items
        WHERE invoice_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(invoice.id).all();

    const items = itemsResult.results || [];
    const body = await request.json().catch(() => ({}));
    const optionalMessage = text(body.message).slice(0, 2000);
    const publicSiteUrl =
        text(env.PUBLIC_SITE_URL) || "https://www.luxsomepackaging.com";
    const invoiceUrl =
        `${publicSiteUrl.replace(/\/$/, "")}/invoice/?token=${encodeURIComponent(publicToken)}`;

    const html = buildInvoiceEmailHtml({
        invoice,
        items,
        invoiceUrl,
        optionalMessage
    });

    const emailPayload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject: `Luxsome Packaging invoice ${invoice.invoice_reference}`,
        html
    };

    if (env.REPLY_TO_EMAIL) {
        emailPayload.reply_to = env.REPLY_TO_EMAIL;
    }

    const resendResponse = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(emailPayload)
    });

    const resendData = await safeJson(resendResponse);

    if (!resendResponse.ok) {
        return jsonResponse(
            {
                success: false,
                message: "The invoice email could not be sent.",
                error:
                    text(resendData?.message) ||
                    "Resend rejected the email request."
            },
            502,
            request,
            env
        );
    }

    const now = new Date().toISOString();

    await env.DB.prepare(`
        UPDATE invoices
        SET
            status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END,
            sent_at = ?,
            send_count = COALESCE(send_count, 0) + 1,
            resend_email_id = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(now, text(resendData?.id), now, invoice.id).run();

    await recordInvoiceActivity(env.DB, {
        invoiceId: invoice.id,
        activityType: "sent",
        title: Number(invoice.send_count || 0) > 0
            ? "Invoice resent"
            : "Invoice emailed",
        details: `Sent to ${customerEmail}.`,
        actor: "admin",
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Invoice sent to the customer.",
            invoice: {
                invoiceReference,
                status: invoice.status === "draft" ? "sent" : invoice.status,
                sentAt: now,
                portalUrl: invoiceUrl,
                emailId: text(resendData?.id)
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminInvoiceActivity(request, env, invoiceReference) {
    const invoice = await env.DB.prepare(`
        SELECT id
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();

    if (!invoice) {
        return jsonResponse(
            { success: false, message: "Invoice not found." },
            404,
            request,
            env
        );
    }

    const result = await env.DB.prepare(`
        SELECT activity_type, title, details, actor, created_at
        FROM invoice_activity
        WHERE invoice_id = ?
        ORDER BY created_at DESC, id DESC
    `).bind(invoice.id).all();

    return jsonResponse(
        { success: true, activity: result.results || [] },
        200,
        request,
        env
    );
}

async function handleAdminInvoicePaymentSlip(
    request,
    env,
    invoiceReference
) {
    if (!env.PAYMENT_SLIPS) {
        return jsonResponse(
            { success: false, message: "Payment-slip storage is not configured." },
            500,
            request,
            env
        );
    }

    const invoice = await env.DB.prepare(`
        SELECT
            payment_confirmation_file_key,
            payment_confirmation_file_name,
            payment_confirmation_file_type
        FROM invoices
        WHERE invoice_reference = ?
        LIMIT 1
    `).bind(invoiceReference).first();

    if (!invoice?.payment_confirmation_file_key) {
        return jsonResponse(
            { success: false, message: "No payment slip is attached to this invoice." },
            404,
            request,
            env
        );
    }

    const object = await env.PAYMENT_SLIPS.get(
        invoice.payment_confirmation_file_key
    );

    if (!object) {
        return jsonResponse(
            { success: false, message: "The payment-slip file could not be found." },
            404,
            request,
            env
        );
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set(
        "Content-Type",
        invoice.payment_confirmation_file_type ||
            headers.get("Content-Type") ||
            "application/octet-stream"
    );
    headers.set(
        "Content-Disposition",
        `inline; filename="${safeDownloadName(
            invoice.payment_confirmation_file_name || "payment-slip"
        )}"`
    );
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Content-Type-Options", "nosniff");

    const origin = request.headers.get("Origin");

    if (isAllowedOrigin(origin, env)) {
        for (const [key, value] of Object.entries(corsHeaders(origin))) {
            headers.set(key, value);
        }
    }

    return new Response(object.body, {
        status: 200,
        headers
    });
}

function getPaymentSlipExtension(contentType) {
    return {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "application/pdf": "pdf"
    }[contentType] || "bin";
}

function safeDownloadName(value) {
    const cleaned = text(value)
        .replace(/[\\/\u0000-\u001f\u007f"]/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 180);

    return cleaned || "payment-slip";
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;

    for (let index = 0; index < bytes.length; index += chunkSize) {
        binary += String.fromCharCode(
            ...bytes.subarray(index, index + chunkSize)
        );
    }

    return btoa(binary);
}


/* ==========================================================
   PAYSTACK INVOICE PAYMENTS
========================================================== */

const PAYSTACK_RECONCILIATION_CONFIG = {
    batchSize: 20,
    minimumAgeMinutes: 5,
    retryMinutes: 15,
    investigationAfterHours: 24
};

function paystackAmountToSubunit(amount) {
    const numeric = Number(amount || 0);
    return Number.isFinite(numeric) && numeric > 0
        ? Math.round(numeric * 100)
        : 0;
}

function paystackAmountFromSubunit(amount) {
    return Number(amount || 0) / 100;
}

function generatePaystackInvoiceReference(invoiceReference) {
    const clean = text(invoiceReference)
        .replace(/[^A-Za-z0-9.-]/g, "-")
        .slice(0, 48);

    const random = crypto.randomUUID()
        .replace(/-/g, "")
        .slice(0, 12);

    return `LUX-${clean}-${Date.now()}-${random}`;
}


function assertPaystackEnvironment(env) {
    const environment = text(env.ENVIRONMENT);
    const mode = text(env.PAYSTACK_MODE);
    const secretKey = text(env.PAYSTACK_SECRET_KEY);

    const expectedModes = {
        develop: "test",
        staging: "test",
        production: "live"
    };

    if (
        !Object.hasOwn(expectedModes, environment) ||
        mode !== expectedModes[environment]
    ) {
        throw new Error(
            "Invalid Paystack environment configuration."
        );
    }

    const expectedPrefix =
        mode === "live" ? "sk_live_" : "sk_test_";

    if (!secretKey.startsWith(expectedPrefix)) {
        throw new Error(
            "Invalid Paystack key for this environment."
        );
    }
}

async function paystackRequest(env, path, options = {}) {
    assertPaystackEnvironment(env);

    const response = await fetch(`${PAYSTACK_API_BASE}${path}`, {
        method: options.method || "GET",
        headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
            "Content-Type": "application/json",
            "Cache-Control": "no-cache"
        },
        body: options.body === undefined
            ? undefined
            : JSON.stringify(options.body),
        signal: AbortSignal.timeout(15000)
    });

    const payload = await safeJson(response);

    if (!response.ok || payload?.status !== true) {
        throw new Error(
            text(payload?.message) ||
            `Paystack request failed with status ${response.status}.`
        );
    }

    return payload;
}


async function getPaystackCheckoutReservation(
    db,
    invoiceId
) {
    return await db.prepare(`
        SELECT
            gateway.*,
            reservation.created_at
                AS reservation_created_at,
            reservation.updated_at
                AS reservation_updated_at
        FROM payment_gateway_checkout_reservations
            AS reservation
        INNER JOIN payment_gateway_transactions
            AS gateway
            ON gateway.provider = reservation.provider
           AND gateway.provider_reference =
               reservation.provider_reference
           AND gateway.invoice_id = reservation.invoice_id
        WHERE reservation.invoice_id = ?
          AND reservation.provider = 'paystack'
        LIMIT 1
    `).bind(invoiceId).first();
}


async function acquirePaystackCheckoutReservation(
    db,
    {
        invoiceId,
        reference,
        amountSubunit,
        currency,
        customerEmail,
        paymentOption,
        expiresAt,
        expectedGrandTotalSubunit,
        expectedPaidSubunit,
        metadataJson = null
    }
) {
    const now = new Date().toISOString();

    if (
        !Number.isSafeInteger(amountSubunit) ||
        amountSubunit <= 0
    ) {
        throw new Error("Invalid checkout amount.");
    }

    if (!["deposit", "full"].includes(paymentOption)) {
        throw new Error("Invalid payment option.");
    }

    /*
     * Create a gateway transaction only when
     * no reservation currently exists.
     */
    const createTransaction = db.prepare(`
        INSERT INTO payment_gateway_transactions (
            invoice_id,
            provider,
            provider_reference,
            status,
            amount,
            amount_subunit,
            currency,
            customer_email,
            payment_option,
            expires_at,
            metadata_json,
            created_at,
            updated_at
        )
        SELECT
            invoice.id,
            'paystack',
            ?,
            'initializing',
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?,
            ?
        FROM invoices AS invoice
        WHERE invoice.id = ?
          AND invoice.status NOT IN (
              'draft',
              'cancelled',
              'void',
              'paid'
          )
          AND UPPER(invoice.currency) = ?
          AND CAST(
            ROUND(invoice.grand_total * 100)
            AS INTEGER
        ) = ?
        AND COALESCE(
            (
                SELECT SUM(
                    CAST(ROUND(amount * 100) AS INTEGER)
                )
                FROM invoice_payments
                WHERE invoice_id = invoice.id
            ),
            0
        ) = ?
        AND LOWER(TRIM(invoice.customer_email)) = ?
          AND NOT EXISTS (
              SELECT 1
              FROM payment_gateway_checkout_reservations
              WHERE invoice_id = invoice.id
                AND provider = 'paystack'
          )
          AND NOT EXISTS (
              SELECT 1
              FROM payment_gateway_transactions
              WHERE invoice_id = invoice.id
                AND provider = 'paystack'
                AND status IN (
                    'initializing',
                    'initialized',
                    'pending',
                    'ongoing',
                    'processing',
                    'queued',
                    'manual_review'
                )
          )
          AND (
              CAST(
                  ROUND(invoice.grand_total * 100)
                  AS INTEGER
              ) -
              COALESCE(
                  (
                      SELECT SUM(
                          CAST(
                              ROUND(amount * 100)
                              AS INTEGER
                          )
                      )
                      FROM invoice_payments
                      WHERE invoice_id = invoice.id
                  ),
                  0
              )
          ) >= ?
    `).bind(
        reference,
        amountSubunit / 100,
        amountSubunit,
        currency,
        customerEmail,
        paymentOption,
        expiresAt,
        metadataJson,
        now,
        now,
        invoiceId,
        currency,
        expectedGrandTotalSubunit,
        expectedPaidSubunit,
        customerEmail,
        amountSubunit
    );

    /*
     * Reserve the newly created transaction.
     */
    
const createReservation = db.prepare(`
    INSERT INTO payment_gateway_checkout_reservations (
        invoice_id,
        provider,
        provider_reference,
        created_at,
        updated_at
    )
    SELECT
        invoice_id,
        provider,
        provider_reference,
        ?,
        ?
    FROM payment_gateway_transactions
    WHERE invoice_id = ?
      AND provider = 'paystack'
      AND provider_reference = ?
      AND status = 'initializing'
      AND created_at = ?
`).bind(
    now,
    now,
    invoiceId,
    reference,
    now
);


    const results = await db.batch([
        createTransaction,
        createReservation
    ]);

    const acquired =
        Number(results[0]?.meta?.changes || 0) === 1 &&
        Number(results[1]?.meta?.changes || 0) === 1;

    const reservation =
        await getPaystackCheckoutReservation(
            db,
            invoiceId
        );

    return {
        acquired:
            acquired &&
            reservation?.provider_reference === reference,
        reservation
    };
}


async function releasePaystackCheckoutReservation(
    db,
    invoiceId,
    reference
) {
    const result = await db.prepare(`
        DELETE FROM payment_gateway_checkout_reservations
        WHERE invoice_id = ?
          AND provider = 'paystack'
          AND provider_reference = ?
          AND EXISTS (
              SELECT 1
              FROM payment_gateway_transactions AS gateway
              WHERE gateway.invoice_id = ?
                AND gateway.provider = 'paystack'
                AND gateway.provider_reference = ?
                AND gateway.status = 'success'
                AND gateway.invoice_payment_id IS NOT NULL
          )
    `).bind(
        invoiceId,
        reference,
        invoiceId,
        reference
    ).run();

    return Number(result.meta?.changes || 0) === 1;
}



async function initializePaystackInvoicePayment(
    env,
    invoice,
    publicToken,
    paymentOption = "full"
) {
    assertPaystackEnvironment(env);
    const db = env.DB;
    const option = text(paymentOption).toLowerCase();

    /*
     * 1. Retrieve the latest invoice and actual
     * recorded payment totals.
     */
    const currentInvoice = await db.prepare(`
        SELECT
            invoice.*,
            COALESCE(
                (
                    SELECT SUM(
                        CAST(ROUND(amount * 100) AS INTEGER)
                    )
                    FROM invoice_payments
                    WHERE invoice_id = invoice.id
                ),
                0
            ) AS paid_subunit
        FROM invoices AS invoice
        WHERE invoice.id = ?
        LIMIT 1
    `).bind(invoice.id).first();

    if (!currentInvoice) {
        throw new Error("Invoice not found.");
    }

    invoice = currentInvoice;

    /*
     * 2. Validate invoice eligibility.
     */
    if (
        ["draft", "paid", "cancelled", "void"].includes(
            text(invoice.status)
        )
    ) {
        throw new Error(
            "This invoice is not available for online payment."
        );
    }

    if (invoice.quotation_id) {
        const quote = await db.prepare("SELECT status,expiry_date,grand_total,currency,customer_email FROM quotations WHERE id=?").bind(invoice.quotation_id).first();
        if (!quote || !["sent","accepted"].includes(quote.status) || (quote.status !== "accepted" && quote.expiry_date && quote.expiry_date < new Date().toISOString().slice(0,10))) throw new Error("This quotation is no longer payable. Contact Luxsome.");
        if (quote.status !== "accepted" && (Math.round(Number(quote.grand_total)*100)!==Math.round(Number(invoice.grand_total)*100) || quote.currency!==invoice.currency || text(quote.customer_email).toLowerCase()!==text(invoice.customer_email).toLowerCase())) throw new Error("Quotation and invoice differ. Contact Luxsome.");
    }
    if (!["deposit", "full"].includes(option)) {
        throw new Error("Invalid invoice payment option.");
    }

    const currency =
        text(invoice.currency || "NGN").toUpperCase();

    const customerEmail =
        text(invoice.customer_email).toLowerCase();

    if (currency !== "NGN") {
        throw new Error(
            "Online Paystack checkout is currently available for NGN invoices only."
        );
    }

    if (!isValidEmail(customerEmail)) {
        throw new Error(
            "A valid customer email is required before online payment can be initialized."
        );
    }

    /*
     * 3. Calculate the payment amount in kobo.
     */
    const grandTotalSubunit = Math.round(
        Number(invoice.grand_total || 0) * 100
    );

    const amountPaidSubunit =
        Number(invoice.paid_subunit || 0);

    if (
        !Number.isSafeInteger(grandTotalSubunit) ||
        !Number.isSafeInteger(amountPaidSubunit) ||
        grandTotalSubunit <= 0 ||
        amountPaidSubunit < 0
    ) {
        throw new Error("Invalid invoice payment totals.");
    }

    const balanceSubunit = Math.max(
        0,
        grandTotalSubunit - amountPaidSubunit
    );

    if (balanceSubunit <= 0) {
        throw new Error(
            "This invoice does not have an outstanding balance."
        );
    }

    const depositPercentage = 70;

    const depositTargetSubunit = Math.round(
        grandTotalSubunit * depositPercentage / 100
    );

    const depositRemainingSubunit = Math.max(
        0,
        depositTargetSubunit - amountPaidSubunit
    );

    let amountSubunit = balanceSubunit;

    if (option === "deposit") {
        if (depositRemainingSubunit <= 0) {
            throw new Error(
                "The 70% deposit requirement has already been met. Please pay the remaining balance instead."
            );
        }

        amountSubunit = Math.min(
            balanceSubunit,
            depositRemainingSubunit
        );
    }

    const checkoutAmount = amountSubunit / 100;

    /*
     * 4. Block checkout when an unresolved payment
     * requires administrative review.
     */
    const reviewTransaction = await db.prepare(`
        SELECT id
        FROM payment_gateway_transactions
        WHERE invoice_id = ?
          AND provider = 'paystack'
          AND status = 'manual_review'
        LIMIT 1
    `).bind(invoice.id).first();

    if (reviewTransaction) {
        throw new Error(
            "A previous payment requires review. Please do not make another payment until it has been resolved."
        );
    }

    /*
     * 5. Define the existing checkout handler.
     */
    
    function reuseExistingCheckout(existing) {
        if (!existing) {
            throw new Error(
                "The invoice or checkout state has changed. Refresh the invoice and try again."
            );
        }

        const status = text(existing.status);

        if (status === "manual_review") {
            throw new Error(
                "A previous payment requires administrative review."
            );
        }

        if (status === "initializing") {
            throw new Error(
                "A checkout is already being initialized. Please wait and try again."
            );
        }

        const expiresAt = existing.expires_at
            ? Date.parse(existing.expires_at)
            : NaN;

        const isExpired =
            !Number.isFinite(expiresAt) ||
            expiresAt <= Date.now();

        const matchesAmount =
            Number(existing.amount_subunit) === amountSubunit;

        const matchesCurrency =
            text(existing.currency).toUpperCase() === currency;

        const matchesOption =
            text(existing.payment_option) === option;

        const matchesEmail =
            text(existing.customer_email).toLowerCase() ===
            customerEmail.toLowerCase();

        let validAuthorizationUrl = false;

        try {
            const checkoutUrl = new URL(
                existing.authorization_url
            );

            validAuthorizationUrl =
                checkoutUrl.protocol === "https:" &&
                checkoutUrl.hostname === "checkout.paystack.com";

        } catch {
            validAuthorizationUrl = false;
        }

        if (
            status === "initialized" &&
            !existing.invoice_payment_id &&
            !isExpired &&
            matchesAmount &&
            matchesCurrency &&
            matchesOption &&
            matchesEmail &&
            validAuthorizationUrl
        ) {
            return {
                id: Number(existing.id),
                reference: existing.provider_reference,
                authorizationUrl: existing.authorization_url,
                accessCode: existing.access_code,
                amount: Number(existing.amount),
                paymentOption: option,
                reused: true
            };
        }

        throw new Error(
            "An existing payment checkout must be resolved before another checkout can be created."
        );
    }


    /*
     * 6. Check for an existing reservation.
     */
    let existing = await getPaystackCheckoutReservation(
        db,
        invoice.id
    );

    /*
     * Release a reservation only when the associated
     * payment has already been successfully recorded.
     */
    if (
        existing?.status === "success" &&
        existing.invoice_payment_id
    ) {
        await releasePaystackCheckoutReservation(
            db,
            invoice.id,
            existing.provider_reference
        );

        /*
         * The invoice totals may have changed.
         * Require a fresh request rather than reuse
         * the amount calculated earlier.
         */
        throw new Error(
            "A previous payment has been completed. Refresh the invoice to see the updated balance."
        );
    }

    if (existing) {
        return reuseExistingCheckout(existing);
    }

    /*
     * 7. Generate checkout information.
     */
    const reference = generatePaystackInvoiceReference(
        invoice.invoice_reference
    );

    const now = new Date().toISOString();

    const checkoutTtlMinutes = 30;

    const expiresAt = new Date(
        Date.now() + checkoutTtlMinutes * 60 * 1000
    ).toISOString();

    const publicSiteUrl = (
        text(env.PUBLIC_SITE_URL) ||
        "https://www.luxsomepackaging.com"
    ).replace(/\/$/, "");

    const callbackUrl =
        `${publicSiteUrl}/invoice/?token=${encodeURIComponent(publicToken)}` +
        `&payment=return`;

    const metadata = {
        invoice_reference: invoice.invoice_reference,
        invoice_id: Number(invoice.id),
        environment: text(env.ENVIRONMENT) || "unknown",
        source: "luxsome_invoice",
        payment_option: option,
        deposit_percentage: depositPercentage,
        checkout_amount: checkoutAmount
    };

    /*
     * 8. Acquire the checkout reservation BEFORE
     * communicating with Paystack.
     */
    const reservationResult =
        await acquirePaystackCheckoutReservation(
            db,
            {
                invoiceId: invoice.id,
                reference,
                amountSubunit,
                currency,
                customerEmail,
                paymentOption: option,
                expiresAt,
                metadataJson: JSON.stringify(metadata),
                expectedGrandTotalSubunit: grandTotalSubunit,
                expectedPaidSubunit: amountPaidSubunit,
            }
        );

    if (!reservationResult.acquired) {
        return reuseExistingCheckout(
            reservationResult.reservation
        );
    }

    /*
     * 9. Initialize the reserved Paystack transaction.
     */
    try {
        const initialized = await paystackRequest(
            env,
            "/transaction/initialize",
            {
                method: "POST",
                body: {
                    email: customerEmail,
                    amount: String(amountSubunit),
                    currency,
                    reference,
                    callback_url: callbackUrl,
                    metadata: JSON.stringify(metadata)
                }
            }
        );

        const authorizationUrl = text(
            initialized?.data?.authorization_url
        );

        const accessCode = text(
            initialized?.data?.access_code
        );

        const providerReference = text(
            initialized?.data?.reference
        );

        if (providerReference !== reference) {
            throw new Error(
                "Paystack returned an unexpected transaction reference."
            );
        }

        if (!authorizationUrl || !accessCode) {
            throw new Error(
                "Paystack did not return valid checkout information."
            );
        }

        const checkoutUrl = new URL(authorizationUrl);

        if (
            checkoutUrl.protocol !== "https:" ||
            checkoutUrl.hostname !== "checkout.paystack.com"
        ) {
            throw new Error(
                "Paystack returned an invalid checkout URL."
            );
        }

        /*
         * 10. Update the existing reserved transaction.
         *
         * Do not overwrite a transaction that has
         * already been finalized by another request.
         */
        const updatedAt = new Date().toISOString();

        const updateResult = await db.prepare(`
            UPDATE payment_gateway_transactions
            SET
                status = 'initialized',
                authorization_url = ?,
                access_code = ?,
                provider_payload_json = ?,
                gateway_response = ?,
                updated_at = ?
            WHERE invoice_id = ?
              AND provider = 'paystack'
              AND provider_reference = ?
              AND status = 'initializing'
              AND invoice_payment_id IS NULL
              AND EXISTS (
                  SELECT 1
                  FROM payment_gateway_checkout_reservations
                  WHERE invoice_id =
                      payment_gateway_transactions.invoice_id
                    AND provider = 'paystack'
                    AND provider_reference =
                        payment_gateway_transactions.provider_reference
              )
        `).bind(
            authorizationUrl,
            accessCode,
            JSON.stringify(initialized),
            text(initialized?.message) || null,
            updatedAt,
            invoice.id,
            reference
        ).run();

        if (Number(updateResult.meta?.changes || 0) !== 1) {
            throw new Error(
                "The checkout state changed during initialization. Refresh the invoice before proceeding."
            );
        }

        /*
         * 11. Record checkout activity.
         */
        try {
            await recordInvoiceActivity(db, {
                invoiceId: invoice.id,
                activityType: "payment_checkout_created",
                title: "Online payment checkout created",
                details:
                    `${reference} for ` +
                    `${formatInvoiceMoney(
                        checkoutAmount,
                        currency
                    )} ` +
                    `(${option === "deposit"
                        ? "70% deposit"
                        : "full balance"}).`,
                actor: "system",
                createdAt: updatedAt
            });
        } catch (activityError) {
            console.error(
                "Checkout activity logging failed",
                activityError
            );
        }

        /*
         * 12. Preserve the existing response contract.
         */
        return {
            id: Number(
                reservationResult.reservation.id
            ),
            reference,
            authorizationUrl,
            accessCode,
            amount: checkoutAmount,
            paymentOption: option,
            reused: false
        };

    } catch (error) {
        /*
         * 13. Preserve uncertain initialization attempts.
         *
         * A network failure does not prove that
         * Paystack failed to create the checkout.
         *
         * Retain the reservation for reconciliation.
         */
        try {
            await db.prepare(`
                UPDATE payment_gateway_transactions
                SET
                    gateway_response = ?,
                    updated_at = ?
                WHERE invoice_id = ?
                  AND provider = 'paystack'
                  AND provider_reference = ?
                  AND status = 'initializing'
                  AND invoice_payment_id IS NULL
            `).bind(
                (
                    error instanceof Error
                        ? error.message
                        : String(error)
                ).slice(0, 2000),
                new Date().toISOString(),
                invoice.id,
                reference
            ).run();
        } catch (databaseError) {
            console.error(
                "Unable to record checkout initialization error",
                databaseError
            );
        }

        throw error;
    }
}

async function verifyPaystackTransaction(env, reference) {
    const safeReference = text(reference);

    if (!/^[A-Za-z0-9.=:-]+$/.test(safeReference)) {
        throw new Error("Invalid Paystack transaction reference.");
    }

    return await paystackRequest(
        env,
        `/transaction/verify/${encodeURIComponent(safeReference)}`
    );
}


async function getPaystackReconciliationCandidates(db) {
    const now = Date.now();

    const minimumCreatedAt = new Date(
        now -
        PAYSTACK_RECONCILIATION_CONFIG.minimumAgeMinutes *
        60 * 1000
    ).toISOString();

    const retryBefore = new Date(
        now -
        PAYSTACK_RECONCILIATION_CONFIG.retryMinutes *
        60 * 1000
    ).toISOString();

    const result = await db.prepare(`
        SELECT
            gateway.*,
            invoice.invoice_reference,
            invoice.status AS invoice_status
        FROM payment_gateway_transactions AS gateway
        INNER JOIN invoices AS invoice
            ON invoice.id = gateway.invoice_id
        WHERE gateway.provider = 'paystack'
          AND gateway.invoice_payment_id IS NULL
          AND gateway.status IN (
              'initializing',
              'initialized',
              'pending',
              'ongoing',
              'processing',
              'queued',
              'failed',
              'abandoned',
              'superseded',
              'reversed'
          )
          AND gateway.created_at <= ?
          AND (
              gateway.reconciled_at IS NULL
              OR gateway.reconciled_at <= ?
          )
        ORDER BY
            COALESCE(
                gateway.reconciled_at,
                gateway.created_at
            ) ASC,
            gateway.id ASC
        LIMIT ?
    `).bind(
        minimumCreatedAt,
        retryBefore,
        PAYSTACK_RECONCILIATION_CONFIG.batchSize
    ).all();

    return result.results || [];
}


async function claimPaystackReconciliationAttempt(
    db,
    transactionId
) {
    const now = new Date().toISOString();

    const retryBefore = new Date(
        Date.now() -
        PAYSTACK_RECONCILIATION_CONFIG.retryMinutes *
        60 * 1000
    ).toISOString();

    const result = await db.prepare(`
        UPDATE payment_gateway_transactions
        SET
            reconciliation_attempts =
                reconciliation_attempts + 1,
            reconciled_at = ?,
            updated_at = ?
        WHERE id = ?
          AND provider = 'paystack'
          AND invoice_payment_id IS NULL
          AND status NOT IN (
              'success',
              'manual_review'
          )
          AND (
              reconciled_at IS NULL
              OR reconciled_at <= ?
          )
    `).bind(
        now,
        now,
        transactionId,
        retryBefore
    ).run();

    return Number(result.meta?.changes || 0) === 1;
}


async function recordPaystackReconciliationError(
    db,
    attempt,
    error
) {
    const now = new Date().toISOString();

    const message = (
        error instanceof Error
            ? error.message
            : String(error)
    ).slice(0, 1500);

    await db.prepare(`
        UPDATE payment_gateway_transactions
        SET
            gateway_response = ?,
            updated_at = ?
        WHERE id = ?
          AND provider = 'paystack'
          AND invoice_payment_id IS NULL
          AND status NOT IN (
              'success',
              'manual_review'
          )
    `).bind(
        `Reconciliation: ${message}`,
        now,
        attempt.id
    ).run();
}


async function reconcilePaystackTransaction(
    env,
    attempt
) {
    const db = env.DB;

    const reference = attempt.provider_reference;

    const claimed =
        await claimPaystackReconciliationAttempt(
            db,
            attempt.id
        );

    if (!claimed) {
        return {
            status: "skipped",
            reference
        };
    }

    try {
        /*
         * 1. Independently verify the transaction.
         */
        const verified =
            await verifyPaystackTransaction(
                env,
                reference
            );

        const data = verified?.data || {};

        const providerStatus = text(data.status);

        const providerReference = text(data.reference);

        if (providerReference !== reference) {
            throw new Error(
                "Reconciliation reference mismatch."
            );
        }

        /*
         * 2. Recover successful payments.
         */
        if (providerStatus === "success") {
            const result =
                await finalizeSuccessfulPaystackPayment(
                    env,
                    reference,
                    verified
                );

            if (
                result?.success === true &&
                result?.paymentId
            ) {
                return {
                    status: "success",
                    reference,
                    paymentId: result.paymentId
                };
            }

            if (result?.status === "manual_review") {
                return {
                    status: "manual_review",
                    reference
                };
            }

            throw new Error(
                "Verified payment could not be finalized."
            );
        }

        /*
         * 3. Validate non-success provider statuses.
         */
        const allowedStatuses = [
            "initialized",
            "pending",
            "ongoing",
            "processing",
            "queued",
            "failed",
            "abandoned",
            "reversed"
        ];

        if (!allowedStatuses.includes(providerStatus)) {
            throw new Error(
                `Unrecognized Paystack status: ${providerStatus}`
            );
        }

        /*
         * 4. Preserve important historical states.
         *
         * Do not overwrite superseded or reversed
         * transactions with a temporary status.
         *
         * An interrupted initialization remains
         * initializing unless a terminal-looking
         * provider status has been returned.
         */
        const now = new Date().toISOString();

        await db.prepare(`
            UPDATE payment_gateway_transactions
            SET
                status = CASE
                    WHEN status = 'superseded'
                        THEN status
                    WHEN status = 'reversed'
                        THEN status
                    WHEN status = 'initializing'
                        AND ? NOT IN (
                            'failed',
                            'abandoned',
                            'reversed'
                        )
                        THEN status
                    ELSE ?
                END,
                provider_transaction_id = COALESCE(
                    ?,
                    provider_transaction_id
                ),
                gateway_response = ?,
                provider_payload_json = ?,
                verified_at = ?,
                updated_at = ?
            WHERE id = ?
              AND provider = 'paystack'
              AND invoice_payment_id IS NULL
              AND status NOT IN (
                  'success',
                  'manual_review'
              )
        `).bind(
            providerStatus,
            providerStatus,
            data.id ? String(data.id) : null,
            text(
                data.gateway_response ||
                data.message
            ) || null,
            JSON.stringify(verified),
            now,
            now,
            attempt.id
        ).run();

        /*
         * 5. Determine whether the transaction
         * requires further investigation.
         */
        const createdAt = Date.parse(
            attempt.created_at
        );

        const investigationThreshold =
            PAYSTACK_RECONCILIATION_CONFIG
                .investigationAfterHours *
            60 * 60 * 1000;

        const requiresInvestigation =
            providerStatus === "reversed" ||
            (
                Number.isFinite(createdAt) &&
                Date.now() - createdAt >=
                    investigationThreshold
            );

        if (requiresInvestigation) {
            console.warn(
                "Unresolved Paystack transaction requires investigation",
                {
                    reference,
                    invoiceReference:
                        attempt.invoice_reference,
                    providerStatus
                }
            );
        }

        return {
            status: "unresolved",
            providerStatus,
            reference,
            requiresInvestigation
        };

    } catch (error) {
        await recordPaystackReconciliationError(
            db,
            attempt,
            error
        );

        return {
            status: "error",
            reference,
            error:
                error instanceof Error
                    ? error.message
                    : String(error)
        };
    }
}


async function processPaystackReconciliation(env) {
    const summary = {
        selected: 0,
        recovered: 0,
        unresolved: 0,
        manualReview: 0,
        investigation: 0,
        errors: 0,
        skipped: 0
    };

    if (!env.PAYSTACK_SECRET_KEY) {
        console.warn(
            "Paystack reconciliation skipped: missing configuration."
        );

        return summary;
    }

    const candidates =
        await getPaystackReconciliationCandidates(
            env.DB
        );

    summary.selected = candidates.length;

    for (const attempt of candidates) {
        try {
            const result =
                await reconcilePaystackTransaction(
                    env,
                    attempt
                );

            switch (result.status) {
                case "success":
                    summary.recovered += 1;
                    break;

                case "manual_review":
                    summary.manualReview += 1;
                    break;

                case "unresolved":
                    summary.unresolved += 1;

                    if (result.requiresInvestigation) {
                        summary.investigation += 1;
                    }

                    break;

                case "skipped":
                    summary.skipped += 1;
                    break;

                case "error":
                    summary.errors += 1;
                    break;
            }

        } catch (error) {
            summary.errors += 1;

            console.error(
                "Paystack reconciliation failed",
                {
                    reference:
                        attempt.provider_reference,
                    error:
                        error instanceof Error
                            ? error.message
                            : String(error)
                }
            );
        }
    }

    console.info(
        "Paystack reconciliation completed",
        summary
    );

    return summary;
}


async function getPaystackPaymentHealth(db) {
    const now = new Date().toISOString();

    const investigationBefore = new Date(
        Date.now() - 24 * 60 * 60 * 1000
    ).toISOString();

    const results = await db.batch([
        /*
         * 1. Transaction status summary.
         */
        db.prepare(`
            SELECT
                status,
                COUNT(*) AS total,
                COALESCE(
                    SUM(amount_subunit),
                    0
                ) AS amount_subunit
            FROM payment_gateway_transactions
            WHERE provider = 'paystack'
            GROUP BY status
            ORDER BY status
        `),

        /*
         * 2. Payments requiring manual review.
         */
        db.prepare(`
            SELECT
                gateway.id,
                gateway.provider_reference,
                gateway.amount,
                gateway.currency,
                gateway.status,
                gateway.review_reason,
                gateway.created_at,
                gateway.verified_at,
                gateway.reconciled_at,
                invoice.invoice_reference,
                invoice.status AS invoice_status,
                invoice.balance_due
            FROM payment_gateway_transactions AS gateway
            INNER JOIN invoices AS invoice
                ON invoice.id = gateway.invoice_id
            WHERE gateway.provider = 'paystack'
              AND gateway.status = 'manual_review'
            ORDER BY gateway.created_at ASC
            LIMIT 100
        `),

        /*
         * 3. Active checkout reservations.
         */
        db.prepare(`
            SELECT
                reservation.invoice_id,
                reservation.provider_reference,
                reservation.created_at,
                gateway.status,
                gateway.amount,
                gateway.currency,
                gateway.payment_option,
                gateway.expires_at,
                gateway.reconciliation_attempts,
                gateway.reconciled_at,
                gateway.gateway_response,
                invoice.invoice_reference,
                invoice.balance_due,
                CASE
                    WHEN gateway.expires_at IS NOT NULL
                     AND gateway.expires_at <= ?
                    THEN 1
                    ELSE 0
                END AS locally_expired
            FROM payment_gateway_checkout_reservations
                AS reservation
            INNER JOIN payment_gateway_transactions
                AS gateway
                ON gateway.provider =
                    reservation.provider
               AND gateway.provider_reference =
                    reservation.provider_reference
               AND gateway.invoice_id =
                    reservation.invoice_id
            INNER JOIN invoices AS invoice
                ON invoice.id = reservation.invoice_id
            WHERE reservation.provider = 'paystack'
            ORDER BY reservation.created_at ASC
            LIMIT 100
        `).bind(now),

        /*
         * 4. Unresolved transactions older than 24 hours.
         */
        db.prepare(`
            SELECT
                gateway.id,
                gateway.provider_reference,
                gateway.status,
                gateway.amount,
                gateway.currency,
                gateway.created_at,
                gateway.reconciled_at,
                gateway.reconciliation_attempts,
                gateway.gateway_response,
                invoice.invoice_reference
            FROM payment_gateway_transactions AS gateway
            INNER JOIN invoices AS invoice
                ON invoice.id = gateway.invoice_id
            WHERE gateway.provider = 'paystack'
              AND gateway.invoice_payment_id IS NULL
              AND gateway.status <> 'success'
              AND gateway.created_at <= ?
            ORDER BY gateway.created_at ASC
            LIMIT 100
        `).bind(investigationBefore),

        /*
         * 5. Failed webhook events.
         */
        db.prepare(`
            SELECT
                id,
                event_type,
                provider_reference,
                error_message,
                received_at,
                updated_at
            FROM payment_gateway_webhook_events
            WHERE provider = 'paystack'
              AND status = 'failed'
            ORDER BY updated_at DESC
            LIMIT 100
        `),

        /*
         * 6. Receipt delivery status.
         */
        db.prepare(`
            SELECT
                status,
                COUNT(*) AS total,
                SUM(
                    CASE
                        WHEN status = 'failed'
                         AND next_attempt_at IS NULL
                        THEN 1
                        ELSE 0
                    END
                ) AS exhausted
            FROM payment_gateway_receipt_outbox
            GROUP BY status
        `),

        /*
         * 7. Successful transactions with missing
         * or inconsistent financial records.
         */
        db.prepare(`
            SELECT
                gateway.id,
                gateway.provider_reference,
                gateway.invoice_id,
                gateway.invoice_payment_id,
                gateway.amount,
                gateway.currency,
                gateway.verified_at,
                invoice.invoice_reference
            FROM payment_gateway_transactions AS gateway
            INNER JOIN invoices AS invoice
                ON invoice.id = gateway.invoice_id
            LEFT JOIN invoice_payments AS payment
                ON payment.id =
                    gateway.invoice_payment_id
            WHERE gateway.provider = 'paystack'
              AND gateway.status = 'success'
              AND (
                  payment.id IS NULL
                  OR payment.invoice_id <>
                      gateway.invoice_id
                  OR COALESCE(payment.provider, '') <>
                      'paystack'
                  OR COALESCE(
                      payment.provider_reference,
                      ''
                  ) <> gateway.provider_reference
                  OR CAST(
                      ROUND(payment.amount * 100)
                      AS INTEGER
                  ) <> gateway.amount_subunit
              )
            ORDER BY gateway.created_at ASC
            LIMIT 100
        `)
    ]);

    return {
        generatedAt: now,

        transactionSummary:
            results[0].results || [],

        manualReview:
            results[1].results || [],

        checkoutReservations:
            results[2].results || [],

        unresolvedTransactions:
            results[3].results || [],

        failedWebhooks:
            results[4].results || [],

        receiptSummary:
            results[5].results || [],

        integrityIssues:
            results[6].results || []
    };
}


async function flagPaystackTransactionForManualReview(
    env,
    attempt,
    verifiedPayload,
    reason
) {
    const db = env.DB;
    const data = verifiedPayload?.data || {};
    const now = new Date().toISOString();

    const reviewReason =
        text(reason).slice(0, 2000) ||
        "Payment requires administrative review.";

    /*
     * Only verified successful provider payments
     * should enter this review workflow.
     */
    if (
        text(data.status) !== "success" ||
        text(data.reference) !== attempt.provider_reference
    ) {
        throw new Error(
            "Cannot flag an unverified or mismatched payment for manual review."
        );
    }

    /*
     * Preserve the verified provider information.
     *
     * Do not overwrite an already recorded payment.
     * Preserve the original reason on repeated calls.
     */
    const result = await db.prepare(`
        UPDATE payment_gateway_transactions
        SET
            status = 'manual_review',
            review_reason = ?,
            provider_transaction_id = ?,
            channel = ?,
            fees_subunit = ?,
            gateway_response = ?,
            paid_at = ?,
            verified_at = ?,
            provider_payload_json = ?,
            updated_at = ?
        WHERE id = ?
          AND provider = 'paystack'
          AND provider_reference = ?
          AND invoice_payment_id IS NULL
          AND status NOT IN (
              'success',
              'manual_review'
          )
    `).bind(
        reviewReason,
        data.id ? String(data.id) : null,
        text(data.channel) || null,
        Number(data.fees || 0),
        text(data.gateway_response || data.message) || null,
        text(data.paid_at || data.paidAt) || now,
        now,
        JSON.stringify(verifiedPayload || {}),
        now,
        attempt.id,
        attempt.provider_reference
    ).run();

    /*
     * Retrieve the current committed state.
     */
    const current = await db.prepare(`
        SELECT
            gateway.status,
            gateway.review_reason,
            gateway.invoice_payment_id,
            gateway.provider_reference,
            gateway.invoice_id,
            invoice.invoice_reference
        FROM payment_gateway_transactions AS gateway
        INNER JOIN invoices AS invoice
            ON invoice.id = gateway.invoice_id
        WHERE gateway.id = ?
        LIMIT 1
    `).bind(attempt.id).first();

    if (!current) {
        throw new Error(
            "Payment gateway transaction not found."
        );
    }

    /*
     * Another request may have finalized the payment.
     */
    if (
        current.status === "success" &&
        current.invoice_payment_id
    ) {
        return {
            alreadyProcessed: true,
            success: true,
            status: "success",
            invoiceReference: current.invoice_reference,
            paymentId: Number(current.invoice_payment_id)
        };
    }

    if (current.status !== "manual_review") {
        throw new Error(
            "Unable to move the payment into manual review."
        );
    }

    /*
     * Record activity only when the transaction
     * first enters manual review.
     */
    if (Number(result.meta?.changes || 0) > 0) {
        try {
            await recordInvoiceActivity(db, {
                invoiceId: current.invoice_id,
                activityType: "payment_manual_review",
                title: "Paystack payment needs review",
                details:
                    `${current.provider_reference}: ` +
                    `${current.review_reason}`,
                actor: "system",
                createdAt: now
            });
        } catch (activityError) {
            console.error(
                "Manual review activity logging failed",
                activityError
            );
        }
    }

    return {
        alreadyProcessed: false,
        success: false,
        status: "manual_review",
        requiresReview: true,
        invoiceReference: current.invoice_reference,
        reason: current.review_reason
    };
}


async function finalizeSuccessfulPaystackPayment(
    env,
    reference,
    verifiedPayload
) {
    const db = env.DB;
    const now = new Date().toISOString();
    const data = verifiedPayload?.data || {};

    /*
     * 1. Retrieve the original checkout.
     */
    const attempt = await db.prepare(`
        SELECT
            gateway_transaction.*,
            invoice.invoice_reference
        FROM payment_gateway_transactions
            AS gateway_transaction
        INNER JOIN invoices AS invoice
            ON invoice.id = gateway_transaction.invoice_id
        WHERE gateway_transaction.provider = 'paystack'
          AND gateway_transaction.provider_reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!attempt) {
        throw new Error(
            "The Paystack transaction does not belong to a Luxsome invoice."
        );
    }

    const providerStatus = text(data.status);
    const providerReference = text(data.reference);
    const providerAmountSubunit = Number(data.amount || 0);
    const providerCurrency = text(data.currency).toUpperCase();

    const expectedAmountSubunit = Number(attempt.amount_subunit);
    const expectedCurrency = text(attempt.currency).toUpperCase();

    const providerTransactionId = data.id
        ? String(data.id)
        : null;

    const channel = text(data.channel) || null;
    const feesSubunit = Number(data.fees || 0);
    const gatewayResponse =
        text(data.gateway_response || data.message) || null;

    const payloadJson = JSON.stringify(verifiedPayload || {});

    /*
     * 2. Validate the provider reference.
     */
    if (providerReference !== attempt.provider_reference) {
        throw new Error(
            "Paystack returned a different transaction reference."
        );
    }

    /*
     * 3. Handle non-successful verification responses.
     *
     * A stale callback must not overwrite a successful
     * or manually reviewed payment.
     */
    if (providerStatus !== "success") {
        const allowedStatuses = [
            "initialized",
            "pending",
            "failed",
            "abandoned",
            "ongoing",
            "processing",
            "queued",
            "reversed"
        ];

        const status = allowedStatuses.includes(providerStatus)
            ? providerStatus
            : "pending";

        await db.prepare(`
            UPDATE payment_gateway_transactions
            SET
                status = ?,
                gateway_response = ?,
                provider_payload_json = ?,
                verified_at = ?,
                updated_at = ?
            WHERE id = ?
              AND invoice_payment_id IS NULL
              AND status NOT IN (
                  'success',
                  'manual_review',
                  'superseded',
                  'reversed'
              )
        `).bind(
            status,
            gatewayResponse,
            payloadJson,
            now,
            now,
            attempt.id
        ).run();

        const current = await db.prepare(`
            SELECT status, invoice_payment_id
            FROM payment_gateway_transactions
            WHERE id = ?
        `).bind(attempt.id).first();
        
        if (
    providerStatus === "reversed" &&
    current?.invoice_payment_id
) {
    console.error(
        "Previously recorded Paystack payment has been reversed",
        {
            reference,
            invoicePaymentId: current.invoice_payment_id
        }
    );

    return {
        alreadyProcessed: true,
        success: false,
        status: "manual_review",
        requiresReview: true,
        invoiceReference: attempt.invoice_reference
    };
}
        if (current?.invoice_payment_id) {
            return {
                alreadyProcessed: true,
                success: true,
                invoiceReference: attempt.invoice_reference,
                paymentId: Number(current.invoice_payment_id)
            };
        }

        return {
            alreadyProcessed: false,
            success: false,
            status: current?.status || status,
            requiresReview: current?.status === "manual_review",
            invoiceReference: attempt.invoice_reference
        };
    }

    /*
     * 4. Validate successful payments.
     */
    let validationError = null;

    if (
        !Number.isSafeInteger(providerAmountSubunit) ||
        providerAmountSubunit <= 0 ||
        providerAmountSubunit !== expectedAmountSubunit
    ) {
        validationError =
            "Verified Paystack amount does not match the checkout amount.";
    } else if (providerCurrency !== expectedCurrency) {
        validationError =
            "Verified Paystack currency does not match the checkout currency.";
    }

    if (validationError) {
    return await flagPaystackTransactionForManualReview(
        env,
        attempt,
        verifiedPayload,
        validationError
    );
}

    /*
     * 5. Prepare payment and receipt information.
     */
    const amount = providerAmountSubunit / 100;

    const paidAt =
        text(data.paid_at || data.paidAt) || now;

    const paymentDate = paidAt.slice(0, 10);

    const receiptToken = generatePublicToken();

    const receiptPrefix =
        `RCT-${new Date(now).getUTCFullYear()}-`;

    const paymentMethod = channel
        ? `Paystack ${channel}`
        : "Paystack";

    /*
     * 6. Insert the payment only if it is eligible.
     *
     * The balance check happens inside the INSERT.
     * It uses actual recorded payments rather than
     * relying on a previously retrieved balance_due.
     *
     * The receipt number is allocated inside the same
     * database write.
     */
    const insertPayment = db.prepare(`
        INSERT INTO invoice_payments (
            invoice_id,
            receipt_reference,
            receipt_token,
            amount,
            payment_date,
            payment_method,
            payment_reference,
            notes,
            recorded_by,
            provider,
            provider_reference,
            provider_transaction_id,
            provider_channel,
            provider_fees_subunit,
            created_at,
            updated_at
        )
        SELECT
            invoice.id,
            (${buildNextReceiptReferenceSql()}),
            ?,
            ?,
            ?,
            ?,
            ?,
            'Verified automatically through Paystack.',
            'paystack',
            'paystack',
            ?,
            ?,
            ?,
            ?,
            ?,
            ?
        FROM invoices AS invoice
        INNER JOIN payment_gateway_transactions AS gateway
            ON gateway.invoice_id = invoice.id
        WHERE invoice.id = ?
          AND gateway.id = ?
          AND gateway.provider = 'paystack'
          AND gateway.provider_reference = ?
          AND gateway.invoice_payment_id IS NULL
          AND gateway.status NOT IN (
              'superseded',
              'manual_review',
              'success',
              'reversed'
          )
          AND invoice.status NOT IN (
              'cancelled',
              'void',
              'draft'
          )
          AND UPPER(invoice.currency) = ?
          AND NOT EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE provider = 'paystack'
                AND provider_reference = ?
          )
          AND (
              CAST(
                  ROUND(invoice.grand_total * 100)
                  AS INTEGER
              ) -
              COALESCE(
                  (
                      SELECT SUM(
                          CAST(ROUND(amount * 100) AS INTEGER)
                      )
                      FROM invoice_payments
                      WHERE invoice_id = invoice.id
                  ),
                  0
              )
          ) >= ?
    `).bind(
        receiptPrefix,
        receiptPrefix,
        `${receiptPrefix}%`,
        receiptToken,
        amount,
        paymentDate,
        paymentMethod,
        reference,
        reference,
        providerTransactionId,
        channel,
        feesSubunit,
        now,
        now,
        attempt.invoice_id,
        attempt.id,
        reference,
        providerCurrency,
        reference,
        providerAmountSubunit
    );

    /*
     * 7. Recalculate the invoice only when a matching
     * payment exists.
     *
     * This also repairs legacy interrupted operations.
     */
    const recalculateInvoice = db.prepare(`
        WITH totals AS (
            SELECT COALESCE(
                SUM(CAST(ROUND(amount * 100) AS INTEGER)),
                0
            ) AS paid_subunit
            FROM invoice_payments
            WHERE invoice_id = ?
        )
        UPDATE invoices
        SET
            amount_paid = (
                SELECT paid_subunit / 100.0
                FROM totals
            ),
            balance_due = MAX(
                0,
                CAST(ROUND(grand_total * 100) AS INTEGER)
                    - (SELECT paid_subunit FROM totals)
            ) / 100.0,
            status = CASE
                WHEN status IN ('cancelled', 'void')
                    THEN status
                WHEN grand_total > 0
                    AND (SELECT paid_subunit FROM totals)
                        >= CAST(
                            ROUND(grand_total * 100)
                            AS INTEGER
                        )
                    THEN 'paid'
                WHEN (SELECT paid_subunit FROM totals) > 0
                    THEN 'partially_paid'
                ELSE status
            END,
            payment_confirmation_status = NULL,
            updated_at = ?
        WHERE id = ?
          AND EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE provider = 'paystack'
                AND provider_reference = ?
                AND invoice_id = ?
                AND CAST(ROUND(amount * 100) AS INTEGER) = ?
          )
    `).bind(
        attempt.invoice_id,
        now,
        attempt.invoice_id,
        reference,
        attempt.invoice_id,
        providerAmountSubunit
    );

    /*
     * 8. Link the gateway transaction to its payment.
     */
    const updateGateway = db.prepare(`
        UPDATE payment_gateway_transactions
        SET
            status = 'success',
            invoice_payment_id = (
                SELECT id
                FROM invoice_payments
                WHERE provider = 'paystack'
                  AND provider_reference = ?
                  AND invoice_id = ?
                  AND CAST(ROUND(amount * 100) AS INTEGER) = ?
            ),
            provider_transaction_id = ?,
            channel = ?,
            fees_subunit = ?,
            gateway_response = ?,
            paid_at = ?,
            verified_at = ?,
            provider_payload_json = ?,
            review_reason = NULL,
            reconciled_at = ?,
            updated_at = ?
        WHERE id = ?
          AND EXISTS (
              SELECT 1
              FROM invoice_payments
              WHERE provider = 'paystack'
                AND provider_reference = ?
                AND invoice_id = ?
                AND CAST(ROUND(amount * 100) AS INTEGER) = ?
          )
    `).bind(
        reference,
        attempt.invoice_id,
        providerAmountSubunit,
        providerTransactionId,
        channel,
        feesSubunit,
        gatewayResponse,
        paidAt,
        now,
        payloadJson,
        now,
        now,
        attempt.id,
        reference,
        attempt.invoice_id,
        providerAmountSubunit
    );

    /*
     * 9. Preserve successful provider payments that
     * cannot safely be applied to the invoice.
     */
    
const markManualReview = db.prepare(`
    UPDATE payment_gateway_transactions
    SET
        status = 'manual_review',
        review_reason = COALESCE(
            review_reason,
            CASE
                WHEN status = 'superseded'
                    THEN 'A superseded checkout was paid.'

                WHEN status = 'reversed'
                    THEN 'Conflicting provider payment statuses.'

                WHEN EXISTS (
                    SELECT 1
                    FROM invoices
                    WHERE id = payment_gateway_transactions.invoice_id
                      AND status IN ('cancelled', 'void')
                )
                    THEN 'Payment received for a cancelled or void invoice.'

                WHEN EXISTS (
                    SELECT 1
                    FROM invoices
                    WHERE id = payment_gateway_transactions.invoice_id
                      AND status = 'draft'
                )
                    THEN 'Payment received for a draft invoice.'

                WHEN EXISTS (
                    SELECT 1
                    FROM invoices
                    WHERE id = payment_gateway_transactions.invoice_id
                      AND UPPER(currency) <>
                          UPPER(payment_gateway_transactions.currency)
                )
                    THEN 'Invoice currency has changed since checkout initialization.'

                WHEN EXISTS (
                    SELECT 1
                    FROM invoice_payments
                    WHERE provider = 'paystack'
                      AND provider_reference =
                          payment_gateway_transactions.provider_reference
                )
                    THEN 'Existing payment record requires reconciliation.'

                WHEN (
                    SELECT
                        CAST(
                            ROUND(invoice.grand_total * 100)
                            AS INTEGER
                        ) -
                        COALESCE(
                            (
                                SELECT SUM(
                                    CAST(
                                        ROUND(amount * 100)
                                        AS INTEGER
                                    )
                                )
                                FROM invoice_payments
                                WHERE invoice_id = invoice.id
                            ),
                            0
                        )
                    FROM invoices AS invoice
                    WHERE invoice.id =
                        payment_gateway_transactions.invoice_id
                ) < amount_subunit
                    THEN 'Verified payment exceeds the outstanding invoice balance.'

                ELSE
                    'Verified payment could not safely be applied to the invoice.'
            END
        ),
        provider_transaction_id = ?,
        channel = ?,
        fees_subunit = ?,
        gateway_response = ?,
        provider_payload_json = ?,
        paid_at = ?,
        verified_at = ?,
        updated_at = ?
    WHERE id = ?
      AND invoice_payment_id IS NULL
`).bind(
    providerTransactionId,
    channel,
    feesSubunit,
    gatewayResponse,
    payloadJson,
    paidAt,
    now,
    now,
    attempt.id
);


    /*
     * 10. Queue the receipt without sending it.
     *
     * The primary key prevents duplicate outbox records.
     * Previously delivered receipts are not queued again.
     */
    const queueReceipt = db.prepare(`
        INSERT INTO payment_gateway_receipt_outbox (
            invoice_payment_id,
            status,
            attempts,
            next_attempt_at,
            created_at,
            updated_at
        )
        SELECT
            payment.id,
            'pending',
            0,
            ?,
            ?,
            ?
        FROM invoice_payments AS payment
        INNER JOIN payment_gateway_transactions AS gateway
            ON gateway.invoice_payment_id = payment.id
        WHERE gateway.id = ?
          AND gateway.status = 'success'
          AND payment.receipt_sent_at IS NULL
        ON CONFLICT(invoice_payment_id) DO NOTHING
    `).bind(
        now,
        now,
        now,
        attempt.id
    );

    /*
     * 11. Execute the financial operations atomically.
     *
     * If any statement fails, D1 rolls back the batch.
     */
    const results = await db.batch([
        insertPayment,
        recalculateInvoice,
        updateGateway,
        markManualReview,
        queueReceipt,
        db.prepare(`UPDATE quotations SET status='accepted',response_type='accepted',accepted_at=COALESCE(accepted_at,?),responded_at=?,updated_at=? WHERE status IN ('draft','sent','expired') AND id=(SELECT quotation_id FROM invoices WHERE id=?) AND EXISTS (SELECT 1 FROM payment_gateway_transactions WHERE id=? AND status='success' AND invoice_payment_id IS NOT NULL)`).bind(now,now,now,attempt.invoice_id,attempt.id)
    ]);

    const paymentInserted =
        Number(results[0]?.meta?.changes || 0) > 0;

    /*
     * 12. Retrieve the committed payment result.
     */
    const result = await db.prepare(`
        SELECT
            gateway.status,
            gateway.review_reason,
            gateway.invoice_payment_id,
            payment.receipt_reference,
            payment.receipt_token,
            payment.amount
        FROM payment_gateway_transactions AS gateway
        LEFT JOIN invoice_payments AS payment
            ON payment.id = gateway.invoice_payment_id
        WHERE gateway.id = ?
        LIMIT 1
    `).bind(attempt.id).first();

    if (!result) {
        throw new Error(
            "Unable to retrieve the finalized payment."
        );
    }

    /*
     * 13. Return manual review result.
     */
    if (result.status === "manual_review") {
        return {
            alreadyProcessed: false,
            success: false,
            status: "manual_review",
            requiresReview: true,
            invoiceReference: attempt.invoice_reference,
            reason: result.review_reason
        };
    }

    if (
        result.status !== "success" ||
        !result.invoice_payment_id
    ) {
        throw new Error(
            "The verified Paystack payment could not be finalized."
        );
    }

    /*
     * 14. Record activity for newly inserted payments.
     *
     * Activity logging is deliberately outside the
     * financial transaction.
     */
    if (paymentInserted) {
        try {
            await recordInvoiceActivity(db, {
                invoiceId: attempt.invoice_id,
                activityType: "payment_recorded",
                title: "Paystack payment received",
                details:
                    `${formatInvoiceMoney(
                        amount,
                        expectedCurrency
                    )} received via Paystack. ` +
                    `Reference: ${reference}.`,
                actor: "system",
                createdAt: now
            });
        } catch (activityError) {
            console.error(
                "Paystack payment activity logging failed",
                activityError
            );
        }
    }

    /*
    * Release the reservation after successful
    * financial finalization.
    */
    try {
        await releasePaystackCheckoutReservation(
            db,
            attempt.invoice_id,
            reference
        );
    } catch (reservationError) {
        console.error(
            "Unable to release completed checkout reservation",
            reservationError
        );
    }

    /*
     * 15. Return the committed payment.
     *
     * Receipt delivery is handled by the outbox processor.
     */
    return {
        alreadyProcessed: !paymentInserted,
        success: true,
        status: "success",
        invoiceReference: attempt.invoice_reference,
        paymentId: Number(result.invoice_payment_id),
        receiptReference: result.receipt_reference,
        receiptToken: result.receipt_token,
        receiptEmail: null,
        amount: Number(result.amount),
        channel
    };
}

async function handlePublicInvoicePaystackInitialize(
    request,
    env,
    publicToken
) {
    const invoice = await env.DB.prepare(`
        SELECT *
        FROM invoices
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!invoice || ["cancelled", "void"].includes(invoice.status)) {
        return jsonResponse(
            {
                success: false,
                message: "This invoice link is invalid or no longer available."
            },
            404,
            request,
            env
        );
    }

    if (
        invoice.status === "paid" ||
        Number(invoice.balance_due || 0) <= 0
    ) {
        return jsonResponse(
            {
                success: false,
                message: "This invoice has already been paid."
            },
            409,
            request,
            env
        );
    }

    try {
        const payload = await safeJson(request);
        const paymentOption =
            text(payload?.paymentOption || "full").toLowerCase();

        const attempt = await initializePaystackInvoicePayment(
            env,
            invoice,
            publicToken,
            paymentOption
        );

        return jsonResponse(
            {
                success: true,
                message: "Secure checkout is ready.",
                payment: {
                    provider: "paystack",
                    reference: attempt.reference,
                    authorizationUrl: attempt.authorizationUrl,
                    amount: Number(attempt.amount || 0),
                    paymentOption: attempt.paymentOption || paymentOption,
                    currency: invoice.currency || "NGN",
                    reused: Boolean(attempt.reused)
                }
            },
            200,
            request,
            env
        );
    } catch (error) {
        console.error("Public Paystack initialization failed", error);

        return jsonResponse(
            {
                success: false,
                message: "Secure online payment could not be started right now.",
                error:
                    error instanceof Error
                        ? error.message
                        : String(error)
            },
            502,
            request,
            env
        );
    }
}

async function handlePublicInvoicePaystackVerify(
    request,
    env,
    publicToken,
    url
) {
    const reference = text(url.searchParams.get("reference"));

    if (!reference) {
        return jsonResponse(
            {
                success: false,
                message: "Payment reference is missing."
            },
            422,
            request,
            env
        );
    }

    const invoice = await env.DB.prepare(`
        SELECT id, invoice_reference
        FROM invoices
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!invoice) {
        return jsonResponse(
            {
                success: false,
                message: "This invoice link is invalid."
            },
            404,
            request,
            env
        );
    }

    const attempt = await env.DB.prepare(`
        SELECT id, invoice_id
        FROM payment_gateway_transactions
        WHERE provider = 'paystack'
          AND provider_reference = ?
        LIMIT 1
    `).bind(reference).first();

    if (!attempt || Number(attempt.invoice_id) !== Number(invoice.id)) {
        return jsonResponse(
            {
                success: false,
                message: "This payment reference does not belong to this invoice."
            },
            404,
            request,
            env
        );
    }

    try {
        const verified = await verifyPaystackTransaction(env, reference);

        const result = await finalizeSuccessfulPaystackPayment(
            env,
            reference,
            verified
        );

        const paymentSucceeded = result.success !== false;

        return jsonResponse(
            {
                success: paymentSucceeded,
                message: paymentSucceeded
                    ? "Payment verified successfully."
                    : result.status === "manual_review"
                        ? "Your payment was received by Paystack but needs manual review before it can be applied to this invoice."
                        : "This Paystack transaction was not successful.",
                payment: {
                    status: paymentSucceeded
                        ? "success"
                        : result.status,
                    invoiceReference: result.invoiceReference,
                    alreadyProcessed: Boolean(result.alreadyProcessed),
                    requiresReview: Boolean(result.requiresReview)
                }
            },
            200,
            request,
            env
        );
    } catch (error) {
        console.error("Paystack callback verification failed", error);

        return jsonResponse(
            {
                success: false,
                message: "We could not verify this payment yet.",
                error:
                    error instanceof Error
                        ? error.message
                        : String(error)
            },
            502,
            request,
            env
        );
    }
}

async function sha256Hex(value) {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-256", bytes);

    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}

async function paystackSignatureHex(secret, rawBody) {
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        {
            name: "HMAC",
            hash: "SHA-512"
        },
        false,
        ["sign"]
    );

    const signature = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(rawBody)
    );

    return Array.from(new Uint8Array(signature))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}

function constantTimeStringEqual(left, right) {
    const a = String(left || "");
    const b = String(right || "");

    if (a.length !== b.length) {
        return false;
    }

    let difference = 0;

    for (let index = 0; index < a.length; index += 1) {
        difference |=
            a.charCodeAt(index) ^
            b.charCodeAt(index);
    }

    return difference === 0;
}


async function handlePaystackWebhook(request, env) {
    const db = env.DB;

    /*
     * 1. Validate request method and configuration.
     */
    if (request.method !== "POST") {
        return new Response(
            "Method not allowed.",
            {
                status: 405,
                headers: {
                    Allow: "POST"
                }
            }
        );
    }

    if (!env.PAYSTACK_SECRET_KEY) {
        return new Response(
            "Paystack is not configured.",
            { status: 503 }
        );
    }

    /*
     * 2. Read the original request body.
     *
     * Signature validation must use the original
     * payload rather than re-serialized JSON.
     */
    const rawBody = await request.text();

    const suppliedSignature = text(
        request.headers.get("x-paystack-signature")
    ).toLowerCase();

    if (!/^[a-f0-9]{128}$/.test(suppliedSignature)) {
        return new Response(
            "Invalid signature.",
            { status: 401 }
        );
    }

    const expectedSignature = await paystackSignatureHex(
        env.PAYSTACK_SECRET_KEY,
        rawBody
    );

    if (
        !constantTimeStringEqual(
            suppliedSignature,
            expectedSignature
        )
    ) {
        return new Response(
            "Invalid signature.",
            { status: 401 }
        );
    }

    /*
     * 3. Parse and validate the authenticated event.
     */
    let event;

    try {
        event = JSON.parse(rawBody);
    } catch {
        return new Response(
            "Invalid JSON.",
            { status: 400 }
        );
    }

    if (
        !event ||
        typeof event !== "object" ||
        Array.isArray(event) ||
        typeof event.event !== "string"
    ) {
        return new Response(
            "Invalid webhook event.",
            { status: 400 }
        );
    }

    const eventType = text(event.event);
    const reference = text(event?.data?.reference);
    if (reference.startsWith("LXS-STORE-")) {
        try {
            if (eventType === "charge.success") await verifyStorePayment(env, reference, paystackRequest);
            return new Response("OK", {status: 200});
        } catch (error) {
            console.error("Store webhook failed", reference, error);
            return new Response("Retry", {status: 500});
        }
    }
    const eventHash = await sha256Hex(rawBody);
    const now = new Date().toISOString();

    let storedEvent = null;

    try {
        /*
         * 4. Persist the webhook event.
         *
         * Identical webhook deliveries share
         * the same event hash.
         */
        await db.prepare(`
            INSERT INTO payment_gateway_webhook_events (
                provider,
                event_hash,
                event_type,
                provider_reference,
                status,
                payload_json,
                received_at,
                updated_at
            )
            VALUES (
                'paystack',
                ?,
                ?,
                ?,
                'received',
                ?,
                ?,
                ?
            )
            ON CONFLICT(provider, event_hash)
            DO NOTHING
        `).bind(
            eventHash,
            eventType,
            reference || null,
            rawBody,
            now,
            now
        ).run();

        /*
         * 5. Retrieve the persisted event.
         */
        storedEvent = await db.prepare(`
            SELECT *
            FROM payment_gateway_webhook_events
            WHERE provider = 'paystack'
              AND event_hash = ?
            LIMIT 1
        `).bind(eventHash).first();

        if (!storedEvent) {
            throw new Error(
                "Unable to retrieve stored webhook event."
            );
        }

        /*
         * 6. Acknowledge previously processed events.
         */
        if (storedEvent.status === "processed") {
            return new Response(
                "OK",
                { status: 200 }
            );
        }

        /*
         * 7. Process successful charge events.
         */
        if (eventType === "charge.success") {
            if (
                !reference ||
                !/^[A-Za-z0-9.=:-]+$/.test(reference)
            ) {
                throw new Error(
                    "Webhook contains an invalid transaction reference."
                );
            }

            /*
             * Confirm that the transaction belongs
             * to this Luxsome database.
             */
            const attempt = await db.prepare(`
                SELECT
                    id,
                    invoice_id,
                    status,
                    invoice_payment_id
                FROM payment_gateway_transactions
                WHERE provider = 'paystack'
                  AND provider_reference = ?
                LIMIT 1
            `).bind(reference).first();

            if (!attempt) {
                throw new Error(
                    "Webhook transaction reference is not registered in this environment."
                );
            }

            /*
             * 8. Verify independently with Paystack.
             *
             * The webhook event alone is not enough
             * to authorize financial changes.
             */
            const verified = await verifyPaystackTransaction(
                env,
                reference
            );

            const verifiedData = verified?.data || {};

            if (
                text(verifiedData.reference) !== reference
            ) {
                throw new Error(
                    "Paystack verification reference mismatch."
                );
            }

            if (text(verifiedData.status) !== "success") {
                throw new Error(
                    "Paystack has not confirmed the transaction as successful."
                );
            }

            /*
             * 9. Finalize the verified payment.
             *
             * The financial operations are atomic
             * and protected against duplicate recording.
             */
            const result =
                await finalizeSuccessfulPaystackPayment(
                    env,
                    reference,
                    verified
                );

            const paymentRecorded =
                result?.success === true &&
                Boolean(result?.paymentId);

            const requiresReview =
                result?.status === "manual_review" &&
                result?.requiresReview === true;

            /*
             * A verified payment requiring review
             * has been safely persisted.
             *
             * It does not require repeated webhook
             * delivery to trigger the same review.
             */
            if (!paymentRecorded && !requiresReview) {
                throw new Error(
                    "Verified payment was not recorded or safely flagged for review."
                );
            }

        } else {
            /*
             * Other event types are retained for
             * future refund and dispute reconciliation.
             *
             * No financial changes are performed.
             */
            console.info(
                "Paystack webhook event acknowledged",
                {
                    eventType,
                    eventHash
                }
            );
        }

        /*
         * 10. Mark the event as processed.
         *
         * Never overwrite the original processing
         * timestamp on repeated delivery.
         */
        const processedAt = new Date().toISOString();

        await db.prepare(`
            UPDATE payment_gateway_webhook_events
            SET
                status = 'processed',
                processed_at = COALESCE(
                    processed_at,
                    ?
                ),
                error_message = NULL,
                updated_at = ?
            WHERE id = ?
              AND provider = 'paystack'
              AND status <> 'processed'
        `).bind(
            processedAt,
            processedAt,
            storedEvent.id
        ).run();

        return new Response(
            "OK",
            { status: 200 }
        );

    } catch (error) {
        /*
         * 11. Persist processing failure.
         *
         * A concurrent failed request must never
         * overwrite a successfully processed event.
         */
        console.error(
            "Paystack webhook processing failed",
            error
        );

        if (storedEvent?.id) {
            try {
                const failureAt =
                    new Date().toISOString();

                await db.prepare(`
                    UPDATE payment_gateway_webhook_events
                    SET
                        status = 'failed',
                        error_message = ?,
                        updated_at = ?
                    WHERE id = ?
                      AND provider = 'paystack'
                      AND status <> 'processed'
                `).bind(
                    (
                        error instanceof Error
                            ? error.message
                            : String(error)
                    ).slice(0, 2000),
                    failureAt,
                    storedEvent.id
                ).run();

                /*
                 * Another request may have completed
                 * processing while this one failed.
                 */
                const currentEvent = await db.prepare(`
                    SELECT status
                    FROM payment_gateway_webhook_events
                    WHERE id = ?
                    LIMIT 1
                `).bind(storedEvent.id).first();

                if (
                    currentEvent?.status === "processed"
                ) {
                    return new Response(
                        "OK",
                        { status: 200 }
                    );
                }

            } catch (databaseError) {
                console.error(
                    "Unable to persist webhook failure",
                    databaseError
                );
            }
        }

        /*
         * Return a non-success response so that
         * Paystack can retry the webhook delivery.
         */
        return new Response(
            "Webhook processing failed.",
            { status: 500 }
        );
    }
}

async function handlePublicInvoiceRequest(request, env, url) {
    const match = url.pathname.match(
        /^\/public\/invoices\/([a-f0-9]{64})(?:\/([a-z-]+))?$/
    );

    if (!match) {
        return jsonResponse(
            { success: false, message: "Invoice link not found." },
            404,
            request,
            env
        );
    }

    const token = match[1];
    const action = match[2] || "";

    if (request.method === "GET" && !action) {
        return await handlePublicInvoiceView(request, env, token);
    }

    if (request.method === "POST" && action === "confirm-payment") {
        return await handlePublicInvoicePaymentConfirmation(
            request,
            env,
            token
        );
    }

    if (request.method === "POST" && action === "paystack-initialize") {
        return await handlePublicInvoicePaystackInitialize(
            request,
            env,
            token
        );
    }

    if (request.method === "GET" && action === "paystack-verify") {
        return await handlePublicInvoicePaystackVerify(
            request,
            env,
            token,
            url
        );
    }

    return jsonResponse(
        { success: false, message: "Invoice action not found." },
        404,
        request,
        env
    );
}

async function handlePublicInvoiceView(request, env, publicToken) {
    const invoice = await env.DB.prepare(`
        SELECT
            id,
            invoice_reference,
            status,
            customer_name,
            brand_name,
            currency,
            issue_date,
            due_date,
            subtotal,
            discount,
            delivery_fee,
            tax,
            grand_total,
            amount_paid,
            balance_due,
            payment_terms,
            payment_instructions,
            customer_note,
            sent_at,
            viewed_at,
            view_count,
            payment_confirmation_status,
            payment_confirmation_amount,
            payment_confirmation_reference,
            payment_confirmation_note,
            payment_confirmation_file_name,
            payment_confirmation_file_type,
            payment_confirmation_file_size,
            payment_confirmation_at
        FROM invoices
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!invoice || ["cancelled", "void"].includes(invoice.status)) {
        return jsonResponse(
            {
                success: false,
                message: "This invoice link is invalid or no longer available."
            },
            404,
            request,
            env
        );
    }

    const itemsResult = await env.DB.prepare(`
        SELECT description, details, quantity, unit_price, line_total
        FROM invoice_items
        WHERE invoice_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(invoice.id).all();

    const now = new Date().toISOString();
    const firstView = !invoice.viewed_at;

    await env.DB.prepare(`
        UPDATE invoices
        SET
            viewed_at = COALESCE(viewed_at, ?),
            view_count = COALESCE(view_count, 0) + 1,
            updated_at = ?
        WHERE id = ?
    `).bind(now, now, invoice.id).run();

    if (firstView) {
        await recordInvoiceActivity(env.DB, {
            invoiceId: invoice.id,
            activityType: "viewed",
            title: "Customer viewed invoice",
            details: null,
            actor: "customer",
            createdAt: now
        });
    }

    return jsonResponse(
        {
            success: true,
            invoice: {
                ...invoice,
                view_count: Number(invoice.view_count || 0) + 1,
                items: itemsResult.results || []
            }
        },
        200,
        request,
        env
    );
}

async function handlePublicInvoicePaymentConfirmation(
    request,
    env,
    publicToken
) {
    const invoice = await env.DB.prepare(`
        SELECT *
        FROM invoices
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!invoice || ["cancelled", "void"].includes(invoice.status)) {
        return jsonResponse(
            {
                success: false,
                message: "This invoice link is invalid or no longer available."
            },
            404,
            request,
            env
        );
    }

    if (invoice.status === "paid") {
        return jsonResponse(
            {
                success: false,
                message: "This invoice is already marked as paid."
            },
            409,
            request,
            env
        );
    }

    if (!env.PAYMENT_SLIPS) {
        return jsonResponse(
            {
                success: false,
                message: "Payment-slip storage is not configured."
            },
            500,
            request,
            env
        );
    }

    const contentType = request.headers.get("Content-Type") || "";

    if (!contentType.toLowerCase().includes("multipart/form-data")) {
        return jsonResponse(
            {
                success: false,
                message: "Submit the payment information with a payment-slip file."
            },
            415,
            request,
            env
        );
    }

    const formData = await request.formData().catch(() => null);

    if (!formData) {
        return jsonResponse(
            {
                success: false,
                message: "The payment form could not be read."
            },
            400,
            request,
            env
        );
    }

    const amount = Math.max(0, Number(formData.get("amount")) || 0);
    const reference = text(formData.get("reference")).slice(0, 200);
    const note = text(formData.get("note")).slice(0, 2000);
    const slip = formData.get("paymentSlip");

    if (!amount) {
        return jsonResponse(
            {
                success: false,
                message: "Enter the amount you paid."
            },
            422,
            request,
            env
        );
    }

    if (!(slip instanceof File) || !slip.size) {
        return jsonResponse(
            {
                success: false,
                message: "Attach your payment slip."
            },
            422,
            request,
            env
        );
    }

    const allowedTypes = new Set([
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf"
    ]);
    const maximumFileSize = 5 * 1024 * 1024;

    if (!allowedTypes.has(slip.type)) {
        return jsonResponse(
            {
                success: false,
                message: "Upload a JPG, PNG, WEBP or PDF payment slip."
            },
            422,
            request,
            env
        );
    }

    if (slip.size > maximumFileSize) {
        return jsonResponse(
            {
                success: false,
                message: "The payment slip must not exceed 5 MB."
            },
            422,
            request,
            env
        );
    }

    const now = new Date().toISOString();
    const extension = getPaymentSlipExtension(slip.type);
    const randomId = crypto.randomUUID();
    const objectKey =
        `payment-slips/${invoice.invoice_reference}/` +
        `${Date.now()}-${randomId}.${extension}`;

    await env.PAYMENT_SLIPS.put(objectKey, slip.stream(), {
        httpMetadata: {
            contentType: slip.type,
            contentDisposition:
                `inline; filename="${safeDownloadName(slip.name)}"`
        },
        customMetadata: {
            invoiceReference: invoice.invoice_reference,
            submittedAt: now
        }
    });

    try {
        await env.DB.prepare(`
            UPDATE invoices
            SET
                payment_confirmation_status = 'submitted',
                payment_confirmation_amount = ?,
                payment_confirmation_reference = ?,
                payment_confirmation_note = ?,
                payment_confirmation_file_key = ?,
                payment_confirmation_file_name = ?,
                payment_confirmation_file_type = ?,
                payment_confirmation_file_size = ?,
                payment_confirmation_at = ?,
                updated_at = ?
            WHERE id = ?
        `).bind(
            amount,
            reference || null,
            note || null,
            objectKey,
            safeDownloadName(slip.name),
            slip.type,
            slip.size,
            now,
            now,
            invoice.id
        ).run();
    } catch (error) {
        await env.PAYMENT_SLIPS.delete(objectKey).catch(() => {});
        throw error;
    }

    if (
        invoice.payment_confirmation_file_key &&
        invoice.payment_confirmation_file_key !== objectKey
    ) {
        await env.PAYMENT_SLIPS
            .delete(invoice.payment_confirmation_file_key)
            .catch(() => {});
    }

    await recordInvoiceActivity(env.DB, {
        invoiceId: invoice.id,
        activityType: "payment_confirmation",
        title: "Customer reported a payment",
        details: [
            `Amount: ${formatInvoiceMoney(amount, invoice.currency)}.`,
            reference ? `Reference: ${reference}.` : "",
            note ? `Note: ${note}` : "",
            `Payment slip attached: ${safeDownloadName(slip.name)}.`
        ].filter(Boolean).join(" "),
        actor: "customer",
        createdAt: now
    });

    await sendInvoicePaymentNotification(env, {
        invoice,
        amount,
        reference,
        note,
        now,
        slip
    });

    return jsonResponse(
        {
            success: true,
            message:
                "Your payment information and payment slip have been sent to Luxsome Packaging for verification.",
            confirmation: {
                status: "submitted",
                amount,
                fileName: safeDownloadName(slip.name),
                submittedAt: now
            }
        },
        200,
        request,
        env
    );
}

async function sendInvoicePaymentNotification(
    env,
    { invoice, amount, reference, note, now, slip }
) {
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !env.INTERNAL_EMAIL) {
        return;
    }

    const payload = {
        from: env.FROM_EMAIL,
        to: [env.INTERNAL_EMAIL],
        subject: `Payment reported: ${invoice.invoice_reference}`,
        html: `
            <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#2e1c15;">
                <h1 style="font-family:Georgia,serif;">Customer reported a payment</h1>
                <p><strong>Invoice:</strong> ${escapeHtml(invoice.invoice_reference)}</p>
                <p><strong>Customer:</strong> ${escapeHtml(
                    text(invoice.brand_name) ||
                    text(invoice.customer_name) ||
                    "Customer"
                )}</p>
                <p><strong>Amount reported:</strong> ${escapeHtml(
                    formatInvoiceMoney(amount, invoice.currency)
                )}</p>
                <p><strong>Payment reference:</strong> ${escapeHtml(
                    reference || "Not supplied"
                )}</p>
                <p><strong>Submitted:</strong> ${escapeHtml(now)}</p>
                ${
                    note
                        ? `<p><strong>Note:</strong><br>${escapeHtml(note)}</p>`
                        : ""
                }
                <p style="margin-top:24px;">Verify the payment before updating the invoice balance.</p>
            </div>
        `
    }; 

    if (slip instanceof File && slip.size) {
        const attachmentBuffer = await slip.arrayBuffer();
        payload.attachments = [
            {
                filename: safeDownloadName(slip.name),
                content: arrayBufferToBase64(attachmentBuffer)
            }
        ];
    }

    if (env.REPLY_TO_EMAIL) {
        payload.reply_to = env.REPLY_TO_EMAIL;
    }

    try {
        const response = await fetch(RESEND_EMAIL_ENDPOINT, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env.RESEND_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            console.error(
                "Invoice payment notification failed",
                await safeJson(response)
            );
        }
    } catch (error) {
        console.error("Invoice payment notification error", error);
    }
}

async function recordInvoiceActivity(
    db,
    {
        invoiceId,
        activityType,
        title,
        details = null,
        actor = "system",
        createdAt = new Date().toISOString()
    }
) {
    await db.prepare(`
        INSERT INTO invoice_activity (
            invoice_id,
            activity_type,
            title,
            details,
            actor,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
        invoiceId,
        activityType,
        title,
        details,
        actor,
        createdAt
    ).run();
}

function formatInvoiceMoney(value, currency = "NGN") {
    const amount = Number(value) || 0;

    try {
        return new Intl.NumberFormat("en-NG", {
            style: "currency",
            currency: text(currency) || "NGN",
            maximumFractionDigits: 0
        }).format(amount);
    } catch {
        return `₦${amount.toLocaleString("en-NG")}`;
    }
}

function buildInvoiceEmailHtml({
    invoice,
    items,
    invoiceUrl,
    optionalMessage
}) {
    const customer =
        text(invoice.brand_name) ||
        text(invoice.customer_name) ||
        "Valued customer";

    const itemRows = items.map((item) => `
        <tr>
            <td style="padding:13px 8px;border-bottom:1px solid #eadfd7;">
                <strong>${escapeHtml(text(item.description))}</strong>
                ${
                    text(item.details)
                        ? `<div style="margin-top:4px;color:#806b60;font-size:12px;">${escapeHtml(text(item.details))}</div>`
                        : ""
                }
            </td>
            <td style="padding:13px 8px;border-bottom:1px solid #eadfd7;text-align:center;">
                ${escapeHtml(String(item.quantity))}
            </td>
            <td style="padding:13px 8px;border-bottom:1px solid #eadfd7;text-align:right;">
                ${escapeHtml(formatInvoiceMoney(item.unit_price, invoice.currency))}
            </td>
            <td style="padding:13px 8px;border-bottom:1px solid #eadfd7;text-align:right;">
                ${escapeHtml(formatInvoiceMoney(item.line_total, invoice.currency))}
            </td>
        </tr>
    `).join("");

    return `
<!doctype html>
<html>
<body style="margin:0;background:#f8f4ef;color:#2e1c15;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8f4ef;">
<tr><td align="center" style="padding:32px 14px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:680px;background:#ffffff;border:1px solid #e4d8d0;">
<tr><td style="padding:34px 38px 20px;">
<p style="margin:0 0 7px;font:600 11px Arial,sans-serif;letter-spacing:2.2px;color:#8d654d;">LUXSOME PACKAGING</p>
<h1 style="margin:0;font:400 34px Georgia,serif;">Invoice ${escapeHtml(invoice.invoice_reference)}</h1>
<p style="margin:14px 0 0;font:400 15px/1.7 Arial,sans-serif;color:#6d574b;">Hello ${escapeHtml(customer)}, your invoice is ready.</p>
${optionalMessage ? `<div style="margin:22px 0;padding:16px 18px;background:#f8f4ef;font:400 14px/1.7 Arial,sans-serif;">${escapeHtml(optionalMessage)}</div>` : ""}
</td></tr>
<tr><td style="padding:0 38px 28px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td style="padding:18px;background:#2e1c15;color:#fff;">
<div style="font:600 10px Arial,sans-serif;letter-spacing:1.5px;color:#d8c4b7;">AMOUNT DUE</div>
<div style="margin-top:7px;font:400 30px Georgia,serif;">${escapeHtml(formatInvoiceMoney(invoice.balance_due, invoice.currency))}</div>
</td>
<td style="padding:18px;border:1px solid #e4d8d0;">
<div style="font:600 10px Arial,sans-serif;letter-spacing:1.5px;color:#8d654d;">DUE DATE</div>
<div style="margin-top:7px;font:600 15px Arial,sans-serif;">${escapeHtml(text(invoice.due_date) || "On receipt")}</div>
</td>
</tr>
</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px;border-collapse:collapse;font:400 13px Arial,sans-serif;">
<thead><tr style="background:#f3ece7;"><th align="left" style="padding:11px 8px;">Description</th><th style="padding:11px 8px;">Qty</th><th align="right" style="padding:11px 8px;">Unit price</th><th align="right" style="padding:11px 8px;">Total</th></tr></thead>
<tbody>${itemRows}</tbody>
</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:20px;font:400 13px Arial,sans-serif;">
<tr>
<td align="right" style="padding:5px;">Subtotal</td>
<td align="right" width="150" style="padding:5px;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.subtotal, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:5px;">Discount</td>
<td align="right" style="padding:5px;font-weight:700;">− ${escapeHtml(formatInvoiceMoney(invoice.discount, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:5px;">Delivery fee</td>
<td align="right" style="padding:5px;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.delivery_fee, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:5px;">VAT</td>
<td align="right" style="padding:5px;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.tax, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:9px 5px;border-top:1px solid #eadfd7;">Invoice total</td>
<td align="right" style="padding:9px 5px;border-top:1px solid #eadfd7;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.grand_total, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:5px;">Paid</td>
<td align="right" style="padding:5px;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.amount_paid, invoice.currency))}</td>
</tr>
<tr>
<td align="right" style="padding:8px 5px;font-size:15px;">Balance due</td>
<td align="right" style="padding:8px 5px;font-size:17px;font-weight:700;">${escapeHtml(formatInvoiceMoney(invoice.balance_due, invoice.currency))}</td>
</tr>
</table>
<div style="margin:28px 0;text-align:center;">
<a href="${escapeHtml(invoiceUrl)}" style="display:inline-block;padding:15px 24px;background:#881010;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:1px; border-radius:8px">VIEW INVOICE</a>
</div>
${text(invoice.payment_instructions) ? `<div style="padding:18px;background:#f8f4ef;font:400 13px/1.7 Arial,sans-serif;"><strong>Payment instructions</strong><br>${escapeHtml(text(invoice.payment_instructions))}</div>` : ""}
</td></tr>
<tr><td style="padding:22px 38px;border-top:1px solid #e4d8d0;text-align:center;font:400 11px/1.7 Arial,sans-serif;color:#806b60;">Luxsome Packaging · Lagos, Nigeria<br>hello@luxsomepackaging.com</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

async function handleAdminQuotationList(request, env, url) {
    const allowedStatuses = new Set([
        "draft",
        "sent",
        "accepted",
        "needs_revision",
        "declined",
        "expired",
        "cancelled"
    ]);

    const requestedStatus = text(url.searchParams.get("status"));
    const search = text(url.searchParams.get("search")).slice(0, 100);
    const limit = Math.min(
        Math.max(Number(url.searchParams.get("limit")) || 25, 1),
        100
    );
    const offset = Math.max(
        Number(url.searchParams.get("offset")) || 0,
        0
    );

    const where = [];
    const bindings = [];

    if (requestedStatus === "needs_revision") {
        where.push("q.response_type = 'needs_revision'");
    } else if (allowedStatuses.has(requestedStatus)) {
        where.push("q.status = ?");
        bindings.push(requestedStatus);
    }

    if (search) {
        where.push(`(
            q.quote_reference LIKE ? OR
            q.submission_reference LIKE ? OR
            q.customer_name LIKE ? OR
            q.brand_name LIKE ? OR
            q.customer_email LIKE ?
        )`);

        const term = `%${search}%`;
        bindings.push(term, term, term, term, term);
    }

    const whereSql = where.length
        ? `WHERE ${where.join(" AND ")}`
        : "";

    const countResult = await env.DB.prepare(`
        SELECT COUNT(*) AS total
        FROM quotations q
        ${whereSql}
    `).bind(...bindings).first();

    const rows = await env.DB.prepare(`
        SELECT
            q.id,
            q.quote_reference,
            q.submission_reference,
            q.status,
            q.response_type,
            q.customer_name,
            q.brand_name,
            q.customer_email,
            q.currency,
            q.subtotal,
            q.discount,
            q.delivery_fee,
            q.tax,
            q.grand_total,
            q.issue_date,
            q.expiry_date,
            q.sent_at,
            q.send_count,
            q.created_at,
            q.updated_at,
            COUNT(qi.id) AS item_count
        FROM quotations q
        LEFT JOIN quotation_items qi
            ON qi.quotation_id = q.id
        ${whereSql}
        GROUP BY q.id
        ORDER BY q.created_at DESC
        LIMIT ? OFFSET ?
    `).bind(...bindings, limit, offset).all();

    return jsonResponse(
        {
            success: true,
            quotations: (rows.results || []).map((quotation) => ({
                ...quotation,
                status:
                    quotation.response_type === "needs_revision"
                        ? "needs_revision"
                        : quotation.status
            })),
            pagination: {
                total: Number(countResult?.total || 0),
                limit,
                offset
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminQuotationCreate(request, env) {
    const body = await request.json().catch(() => ({}));
    const validation = validateQuotationPayload(body);

    if (validation.errors.length) {
        return jsonResponse(
            {
                success: false,
                message: validation.errors[0],
                errors: validation.errors.map((message) => ({ message }))
            },
            422,
            request,
            env
        );
    }

    const data = validation.data;
    const now = new Date().toISOString();
    const quoteReference = await generateQuoteReference(env.DB);

    let submission = null;

    if (data.submissionReference) {
        submission = await env.DB.prepare(`
            SELECT
                reference,
                submission_type,
                status,
                customer_name,
                brand_name,
                email,
                phone
            FROM submissions
            WHERE reference = ?
            LIMIT 1
        `).bind(data.submissionReference).first();

        if (!submission) {
            return jsonResponse(
                {
                    success: false,
                    message: "The selected project or enquiry was not found."
                },
                404,
                request,
                env
            );
        }

        const isSampleSubmission =
            submission.submission_type === "sample_request" ||
            String(submission.status || "").startsWith("sample_");

        if (isSampleSubmission) {
            const sampleReview = await readSampleReview(
                env.DB,
                submission.reference
            );

            if (
                text(sampleReview?.decision) !== "ready_for_sample_quote"
            ) {
                return jsonResponse(
                    {
                        success: false,
                        message:
                            "This sample request must be marked Ready for sample quotation before a quotation can be created."
                    },
                    409,
                    request,
                    env
                );
            }
        }
    }

    const customerName =
        data.customerName ||
        text(submission?.customer_name);

    const brandName =
        data.brandName ||
        text(submission?.brand_name);

    const customerEmail =
        data.customerEmail ||
        text(submission?.email).toLowerCase();

    const customerPhone =
        data.customerPhone ||
        text(submission?.phone);

    const customerId = await upsertQuotationCustomer(env.DB, {
        customerName,
        brandName,
        email: customerEmail,
        phone: customerPhone,
        now
    });

    const totals = calculateQuotationTotals(data);

    const quotationResult = await env.DB.prepare(`
        INSERT INTO quotations (
            quote_reference,
            submission_reference,
            customer_id,
            status,
            customer_name,
            brand_name,
            customer_email,
            customer_phone,
            currency,
            issue_date,
            expiry_date,
            production_timeline,
            payment_terms,
            notes,
            subtotal,
            discount,
            delivery_fee,
            tax,
            grand_total,
            created_at,
            updated_at
        )
        VALUES (
            ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?
        )
    `).bind(
        quoteReference,
        data.submissionReference,
        customerId,
        customerName,
        brandName,
        customerEmail,
        customerPhone,
        data.currency,
        data.issueDate,
        data.expiryDate,
        data.productionTimeline,
        data.paymentTerms,
        data.notes,
        totals.subtotal,
        totals.discount,
        totals.deliveryFee,
        totals.tax,
        totals.grandTotal,
        now,
        now
    ).run();

    const quotationId = quotationResult.meta?.last_row_id;

    if (!quotationId) {
        throw new Error("Quotation record could not be created.");
    }

    await replaceQuotationItems(
        env.DB,
        quotationId,
        data.items,
        now
    );

    if (data.submissionReference) {
        const nextSubmissionStatus =
            submission &&
            (
                submission.submission_type === "sample_request" ||
                String(submission.status || "").startsWith("sample_")
            )
                ? "sample_quoted"
                : "quoted";

        await env.DB.prepare(`
            UPDATE submissions
            SET status = ?, updated_at = ?
            WHERE reference = ?
        `).bind(
            nextSubmissionStatus,
            now,
            data.submissionReference
        ).run();
    }

    return jsonResponse(
        {
            success: true,
            message: "Quotation draft created.",
            quotation: {
                quoteReference,
                status: "draft",
                grandTotal: totals.grandTotal
            }
        },
        201,
        request,
        env
    );
}

async function handleAdminQuotationDetail(
    request,
    env,
    quoteReference
) {
    const quotation = await env.DB.prepare(`
        SELECT *
        FROM quotations
        WHERE quote_reference = ?
        LIMIT 1
    `).bind(quoteReference).first();

    if (!quotation) {
        return jsonResponse(
            {
                success: false,
                message: "Quotation not found."
            },
            404,
            request,
            env
        );
    }

    const items = await env.DB.prepare(`
        SELECT
            id,
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total
        FROM quotation_items
        WHERE quotation_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(quotation.id).all();

    const activity = await env.DB.prepare(`
        SELECT
            id,
            activity_type,
            title,
            details,
            actor,
            created_at
        FROM quotation_activity
        WHERE quotation_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT 100
    `).bind(quotation.id).all();

    const linkedInvoice = await env.DB.prepare(`
        SELECT
            invoice_reference,
            status
        FROM invoices
        WHERE
            quotation_id = ?
            AND status NOT IN ('cancelled', 'void')
        ORDER BY created_at DESC
        LIMIT 1
    `).bind(quotation.id).first();

    return jsonResponse(
        {
            success: true,
            quotation: {
                ...quotation,
                status:
                    quotation.response_type === "needs_revision"
                        ? "needs_revision"
                        : quotation.status,
                items: items.results || [],
                activity: activity.results || [],
                invoiceReference:
                    linkedInvoice?.invoice_reference || null,
                invoiceStatus:
                    linkedInvoice?.status || null
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminQuotationUpdate(
    request,
    env,
    quoteReference
) {
    const existing = await env.DB.prepare(`
        SELECT *
        FROM quotations
        WHERE quote_reference = ?
        LIMIT 1
    `).bind(quoteReference).first();

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message: "Quotation not found."
            },
            404,
            request,
            env
        );
    }

    if (await env.DB.prepare("SELECT id FROM invoices WHERE quotation_id=? AND status NOT IN ('cancelled','void') LIMIT 1").bind(existing.id).first()) return jsonResponse({success:false,message:"An active invoice exists. Review or cancel it before revising the quotation."},409,request,env);
    const lockedStatuses = new Set([
        "accepted",
        "declined",
        "expired",
        "cancelled"
    ]);

    if (lockedStatuses.has(existing.status)) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This quotation is locked and can no longer be edited."
            },
            409,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const allowedStatuses = new Set([
        "draft",
        "sent",
        "accepted",
        "declined",
        "expired",
        "cancelled"
    ]);

    if (
        body.status !== undefined &&
        !allowedStatuses.has(text(body.status))
    ) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid quotation status."
            },
            422,
            request,
            env
        );
    }

    let data = null;
    let totals = {
        subtotal: Number(existing.subtotal || 0),
        discount: Number(existing.discount || 0),
        deliveryFee: Number(existing.delivery_fee || 0),
        tax: Number(existing.tax || 0),
        grandTotal: Number(existing.grand_total || 0)
    };

    if (body.items !== undefined) {
        const validation = validateQuotationPayload({
            ...body,
            customerName:
                body.customerName ?? existing.customer_name,
            brandName:
                body.brandName ?? existing.brand_name,
            customerEmail:
                body.customerEmail ?? existing.customer_email,
            customerPhone:
                body.customerPhone ?? existing.customer_phone,
            currency:
                body.currency ?? existing.currency,
            issueDate:
                body.issueDate ?? existing.issue_date,
            expiryDate:
                body.expiryDate ?? existing.expiry_date,
            productionTimeline:
                body.productionTimeline ?? existing.production_timeline,
            paymentTerms:
                body.paymentTerms ?? existing.payment_terms,
            notes:
                body.notes ?? existing.notes,
            discount:
                body.discount ?? existing.discount,
            deliveryFee:
                body.deliveryFee ?? existing.delivery_fee,
            tax:
                body.tax ?? existing.tax
        });

        if (validation.errors.length) {
            return jsonResponse(
                {
                    success: false,
                    message: validation.errors[0],
                    errors: validation.errors.map((message) => ({ message }))
                },
                422,
                request,
                env
            );
        }

        data = validation.data;
        totals = calculateQuotationTotals(data);
    }

    const now = new Date().toISOString();

    const status = body.status !== undefined
        ? text(body.status)
        : existing.status;

    const customerName = text(
        body.customerName ?? existing.customer_name
    );

    const brandName = text(
        body.brandName ?? existing.brand_name
    );

    const customerEmail = text(
        body.customerEmail ?? existing.customer_email
    ).toLowerCase();

    const customerPhone = text(
        body.customerPhone ?? existing.customer_phone
    );

    const customerId = await upsertQuotationCustomer(env.DB, {
        customerName,
        brandName,
        email: customerEmail,
        phone: customerPhone,
        now
    });

    await env.DB.prepare(`
        UPDATE quotations
        SET
            customer_id = ?,
            status = ?,
            customer_name = ?,
            brand_name = ?,
            customer_email = ?,
            customer_phone = ?,
            currency = ?,
            issue_date = ?,
            expiry_date = ?,
            production_timeline = ?,
            payment_terms = ?,
            notes = ?,
            subtotal = ?,
            discount = ?,
            delivery_fee = ?,
            tax = ?,
            grand_total = ?,
            updated_at = ?
        WHERE quote_reference = ?
    `).bind(
        customerId,
        status,
        customerName,
        brandName,
        customerEmail,
        customerPhone,
        text(body.currency ?? existing.currency) || "NGN",
        text(body.issueDate ?? existing.issue_date),
        text(body.expiryDate ?? existing.expiry_date),
        text(body.productionTimeline ?? existing.production_timeline),
        text(body.paymentTerms ?? existing.payment_terms),
        text(body.notes ?? existing.notes),
        totals.subtotal,
        totals.discount,
        totals.deliveryFee,
        totals.tax,
        totals.grandTotal,
        now,
        quoteReference
    ).run();

    if (data?.items) {
        await replaceQuotationItems(
            env.DB,
            existing.id,
            data.items,
            now
        );
    }

    return jsonResponse(
        {
            success: true,
            message: "Quotation updated.",
            quotation: {
                quoteReference,
                status,
                grandTotal: totals.grandTotal
            }
        },
        200,
        request,
        env
    );
}



async function handlePublicQuotationRequest(request, env, url) {
    const match = url.pathname.match(
        /^\/public\/quotations\/([A-Za-z0-9_-]{32,})$/
    );

    if (!match) {
        return jsonResponse(
            {
                success: false,
                message: "Quotation link is invalid."
            },
            404,
            request,
            env
        );
    }

    if (request.method === "GET") {
        return await handlePublicQuotationView(request, env, match[1]);
    }

    if (request.method === "POST") {
        return await handlePublicQuotationResponse(request, env, match[1]);
    }

    return jsonResponse(
        {
            success: false,
            message: "Method not allowed."
        },
        405,
        request,
        env
    );
}

async function handlePublicQuotationView(request, env, publicToken) {
    const quotation = await env.DB.prepare(`
        SELECT *
        FROM quotations
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!quotation) {
        return jsonResponse(
            {
                success: false,
                message: "This quotation link is invalid or no longer available."
            },
            404,
            request,
            env
        );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    let status = text(quotation.status);

    if (
        quotation.expiry_date &&
        !["accepted", "declined", "cancelled"].includes(status)
    ) {
        const expiry = new Date(`${quotation.expiry_date}T23:59:59Z`);

        if (!Number.isNaN(expiry.getTime()) && now > expiry) {
            status = "expired";

            await env.DB.prepare(`
                UPDATE quotations
                SET status = 'expired', updated_at = ?
                WHERE id = ?
            `).bind(nowIso, quotation.id).run();

            if (quotation.status !== "expired") {
                await recordQuotationActivity(env.DB, {
                    quotationId: quotation.id,
                    activityType: "expired",
                    title: "Quotation expired",
                    details: "The quotation passed its validity date.",
                    actor: "system",
                    createdAt: nowIso
                });
            }
        }
    }

    const wasNeverViewed = !quotation.viewed_at;

    await env.DB.prepare(`
        UPDATE quotations
        SET
            viewed_at = COALESCE(viewed_at, ?),
            last_viewed_at = ?,
            view_count = COALESCE(view_count, 0) + 1,
            updated_at = ?
        WHERE id = ?
    `).bind(
        nowIso,
        nowIso,
        nowIso,
        quotation.id
    ).run();

    if (wasNeverViewed) {
        await recordQuotationActivity(env.DB, {
            quotationId: quotation.id,
            activityType: "viewed",
            title: "Customer viewed quotation",
            details: "The secure quotation page was opened.",
            actor: "customer",
            createdAt: nowIso
        });
    }

    const items = await env.DB.prepare(`
        SELECT
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total
        FROM quotation_items
        WHERE quotation_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(quotation.id).all();

    return jsonResponse(
        {
            success: true,
            quotation: {
                quoteReference: quotation.quote_reference,
                status,
                customerName: quotation.customer_name,
                brandName: quotation.brand_name,
                currency: quotation.currency,
                issueDate: quotation.issue_date,
                expiryDate: quotation.expiry_date,
                productionTimeline: quotation.production_timeline,
                paymentTerms: quotation.payment_terms,
                notes: quotation.notes,
                subtotal: Number(quotation.subtotal || 0),
                discount: Number(quotation.discount || 0),
                deliveryFee: Number(quotation.delivery_fee || 0),
                tax: Number(quotation.tax || 0),
                grandTotal: Number(quotation.grand_total || 0),
                respondedAt: quotation.responded_at,
                responseType: quotation.response_type,
                responseComment: quotation.response_comment,
                items: items.results || []
            }
        },
        200,
        request,
        env
    );
}

async function handlePublicQuotationResponse(request, env, publicToken) {
    const quotation = await env.DB.prepare(`
        SELECT *
        FROM quotations
        WHERE public_token = ?
        LIMIT 1
    `).bind(publicToken).first();

    if (!quotation) {
        return jsonResponse(
            {
                success: false,
                message: "This quotation link is invalid or no longer available."
            },
            404,
            request,
            env
        );
    }

    const body = await request.json().catch(() => ({}));
    const action = text(body.action);
    const comment = text(body.comment).slice(0, 3000);
    const reason = text(body.reason).slice(0, 500);

    const allowedActions = new Set([
        "accepted",
        "needs_revision",
        "declined"
    ]);

    if (!allowedActions.has(action)) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a valid response."
            },
            422,
            request,
            env
        );
    }

    if (action === "needs_revision" && !comment) {
        return jsonResponse(
            {
                success: false,
                message: "Please describe the changes you would like."
            },
            422,
            request,
            env
        );
    }

    if (action === "declined" && !reason) {
        return jsonResponse(
            {
                success: false,
                message: "Please select a reason for declining."
            },
            422,
            request,
            env
        );
    }

    if (quotation.status === "expired") {
        return jsonResponse(
            {
                success: false,
                message: "This quotation has expired. Please contact Luxsome Packaging."
            },
            409,
            request,
            env
        );
    }

    if (quotation.status === "cancelled") {
        return jsonResponse(
            {
                success: false,
                message: "This quotation is no longer active."
            },
            409,
            request,
            env
        );
    }

    if (action !== "accepted" && await env.DB.prepare("SELECT id FROM invoices WHERE quotation_id=? AND status NOT IN ('cancelled','void') LIMIT 1").bind(quotation.id).first()) return jsonResponse({success:false,message:"Please contact Luxsome to revise or decline this quotation while a payment invoice is active."},409,request,env);
    const now = new Date().toISOString();
    const databaseStatus =
        action === "needs_revision" ? "sent" : action;

    try {
        await env.DB.prepare(`
            UPDATE quotations
            SET
                status = ?,
                response_type = ?,
                response_comment = ?,
                response_reason = ?,
                responded_at = ?,
                accepted_at = CASE
                    WHEN ? = 'accepted' THEN ?
                    ELSE accepted_at
                END,
                declined_at = CASE
                    WHEN ? = 'declined' THEN ?
                    ELSE declined_at
                END,
                updated_at = ?
            WHERE id = ?
        `).bind(
            databaseStatus,
            action,
            comment || null,
            reason || null,
            now,
            action,
            now,
            action,
            now,
            now,
            quotation.id
        ).run();
    } catch (error) {
        console.error(
            "Public quotation response database update failed",
            {
                quoteReference: quotation.quote_reference,
                action,
                error
            }
        );

        console.error("Quotation update failed:", error);

        return jsonResponse(
            {
                success: false,
                message: String(error),
            },
            500,
            request,
            env
        );
    }

    const activityTitle = {
        accepted: "Customer accepted quotation",
        needs_revision: "Customer requested changes",
        declined: "Customer declined quotation"
    }[action];

    const detailParts = [];

    if (reason) detailParts.push(`Reason: ${reason}.`);
    if (comment) detailParts.push(`Comment: ${comment}`);

    /*
     * The customer response has already been saved. Activity logging and
     * email notification must not make the public response appear to fail.
     */
    try {
        await recordQuotationActivity(env.DB, {
            quotationId: quotation.id,
            activityType: action,
            title: activityTitle,
            details: detailParts.join(" ") || null,
            actor: "customer",
            createdAt: now
        });
    } catch (error) {
        console.error(
            "Quotation response activity could not be recorded",
            {
                quoteReference: quotation.quote_reference,
                action,
                error
            }
        );
    }

    try {
        await sendQuotationResponseNotification(env, {
            quotation,
            action,
            comment,
            reason,
            now
        });
    } catch (error) {
        console.error(
            "Quotation response notification could not be sent",
            {
                quoteReference: quotation.quote_reference,
                action,
                error
            }
        );
    }

    let automaticInvoice = null;
    let automaticInvoiceError = "";

    if (action === "accepted") {
        try {
            automaticInvoice =
                await createAndSendInvoiceForAcceptedQuotation(
                    env,
                    {
                        ...quotation,
                        status: "accepted",
                        response_type: "accepted",
                        accepted_at: now
                    }
                );
        } catch (error) {
            automaticInvoiceError =
                error instanceof Error
                    ? error.message
                    : String(error);

            console.error(
                "Accepted quotation invoice automation failed",
                {
                    quoteReference: quotation.quote_reference,
                    error
                }
            );

            try {
                await recordQuotationActivity(env.DB, {
                    quotationId: quotation.id,
                    activityType: "invoice_automation_failed",
                    title: "Automatic invoice delivery failed",
                    details: automaticInvoiceError,
                    actor: "system",
                    createdAt: new Date().toISOString()
                });
            } catch (activityError) {
                console.error(
                    "Invoice automation failure activity could not be recorded",
                    activityError
                );
            }
        }
    }

    return jsonResponse(
        {
            success: true,
            message: {
                accepted:
                    automaticInvoice
                        ? "Quotation accepted. Your invoice has been emailed and is ready for payment."
                        : "Quotation accepted. Your response has been recorded.",
                needs_revision:
                    "Your change request has been sent to Luxsome Packaging.",
                declined:
                    "Your response has been recorded. Thank you for letting us know."
            }[action],
            response: {
                status: action,
                respondedAt: now,
                invoiceReference:
                    automaticInvoice?.invoiceReference || null,
                invoiceSent:
                    Boolean(automaticInvoice?.sent),
                invoiceAutomationError:
                    automaticInvoiceError || null
            }
        },
        200,
        request,
        env
    );
}

async function sendQuotationResponseNotification(
    env,
    { quotation, action, comment, reason, now }
) {
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !env.INTERNAL_EMAIL) {
        return;
    }

    const label = {
        accepted: "Accepted",
        needs_revision: "Changes requested",
        declined: "Declined"
    }[action];

    const details = [
        reason ? `<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : "",
        comment ? `<p><strong>Comment:</strong> ${escapeHtml(comment)}</p>` : ""
    ].join("");

    const payload = {
        from: env.FROM_EMAIL,
        to: [env.INTERNAL_EMAIL],
        subject: `${label}: ${quotation.quote_reference}`,
        html: `
            <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#2e1c15;">
                <h1 style="font-family:Georgia,serif;">Quotation response</h1>
                <p><strong>Quotation:</strong> ${escapeHtml(quotation.quote_reference)}</p>
                <p><strong>Customer:</strong> ${escapeHtml(
                    text(quotation.brand_name) ||
                    text(quotation.customer_name)
                )}</p>
                <p><strong>Response:</strong> ${escapeHtml(label)}</p>
                <p><strong>Responded:</strong> ${escapeHtml(now)}</p>
                ${details}
                <p style="margin-top:24px;">Open the Luxsome CRM to review the quotation.</p>
            </div>
        `
    };

    if (env.REPLY_TO_EMAIL) {
        payload.reply_to = env.REPLY_TO_EMAIL;
    }

    try {
        const response = await fetch(RESEND_EMAIL_ENDPOINT, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env.RESEND_API_KEY}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            console.error(
                "Quotation response notification failed",
                await safeJson(response)
            );
        }
    } catch (error) {
        console.error("Quotation response notification error", error);
    }
}

async function recordQuotationActivity(
    db,
    {
        quotationId,
        activityType,
        title,
        details = null,
        actor = "system",
        createdAt = new Date().toISOString()
    }
) {
    await db.prepare(`
        INSERT INTO quotation_activity (
            quotation_id,
            activity_type,
            title,
            details,
            actor,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
        quotationId,
        activityType,
        title,
        details,
        actor,
        createdAt
    ).run();
}

function generatePublicToken() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);

    return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

async function handleAdminQuotationSend(
    request,
    env,
    quoteReference
) {
    const quotation = await env.DB.prepare(`
        SELECT *
        FROM quotations
        WHERE quote_reference = ?
        LIMIT 1
    `).bind(quoteReference).first();

    if (!quotation) {
        return jsonResponse(
            {
                success: false,
                message: "Quotation not found."
            },
            404,
            request,
            env
        );
    }

    if (
        ["accepted", "declined", "expired", "cancelled"].includes(
            quotation.status
        )
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This quotation is locked and cannot be sent again."
            },
            409,
            request,
            env
        );
    }

    const customerEmail = text(quotation.customer_email).toLowerCase();

    if (!isValidEmail(customerEmail)) {
        return jsonResponse(
            {
                success: false,
                message: "Please add a valid customer email before sending."
            },
            422,
            request,
            env
        );
    }

    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
        return jsonResponse(
            {
                success: false,
                message: "Quotation email delivery is not configured."
            },
            500,
            request,
            env
        );
    }

    let publicToken = text(quotation.public_token);

    if (!publicToken) {
        publicToken = generatePublicToken();

        await env.DB.prepare(`
            UPDATE quotations
            SET public_token = ?, updated_at = ?
            WHERE id = ?
        `).bind(
            publicToken,
            new Date().toISOString(),
            quotation.id
        ).run();

        quotation.public_token = publicToken;
    }

    const publicSiteUrl = text(env.PUBLIC_SITE_URL) ||
        "https://www.luxsomepackaging.com";

    const quotationUrl =
        `${publicSiteUrl.replace(/\/$/, "")}/quotation/?token=${encodeURIComponent(publicToken)}`;

    const itemsResult = await env.DB.prepare(`
        SELECT
            description,
            details,
            quantity,
            unit_price,
            line_total
        FROM quotation_items
        WHERE quotation_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(quotation.id).all();

    const items = itemsResult.results || [];
    const body = await request.json().catch(() => ({}));
    const optionalMessage = text(body.message);
    const recipientName =
        text(quotation.customer_name) ||
        text(quotation.brand_name) ||
        "there";

    const subject =
        `Luxsome Packaging quotation ${quotation.quote_reference}`;

    const html = buildQuotationEmailHtml({
        quotation,
        items,
        recipientName,
        optionalMessage,
        quotationUrl
    });

    const emailPayload = {
        from: env.FROM_EMAIL,
        to: [customerEmail],
        subject,
        html
    };

    if (env.REPLY_TO_EMAIL) {
        emailPayload.reply_to = env.REPLY_TO_EMAIL;
    }

    const resendResponse = await fetch(RESEND_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(emailPayload)
    });

    const resendData = await safeJson(resendResponse);

    if (!resendResponse.ok) {
        console.error("Resend rejected the quotation email", {
            status: resendResponse.status,
            response: resendData,
            quoteReference
        });

        return jsonResponse(
            {
                success: false,
                message: "The quotation email could not be sent.",
                error:
                    text(resendData?.message) ||
                    "Resend rejected the email request."
            },
            502,
            request,
            env
        );
    }

    const now = new Date().toISOString();

    await env.DB.prepare(`
        UPDATE quotations
        SET
            status = 'sent',
            response_type = NULL,
            response_comment = NULL,
            response_reason = NULL,
            responded_at = NULL,
            sent_at = ?,
            send_count = COALESCE(send_count, 0) + 1,
            resend_email_id = ?,
            updated_at = ?
        WHERE quote_reference = ?
    `).bind(
        now,
        text(resendData?.id),
        now,
        quoteReference
    ).run();

    await recordQuotationActivity(env.DB, {
        quotationId: quotation.id,
        activityType: "sent",
        title: Number(quotation.send_count || 0) > 0
            ? "Quotation resent"
            : "Quotation emailed",
        details: `Sent to ${customerEmail}.`,
        actor: "admin",
        createdAt: now
    });

    return jsonResponse(
        {
            success: true,
            message: "Quotation sent to the customer.",
            quotation: {
                quoteReference,
                status: "sent",
                sentAt: now,
                emailId: text(resendData?.id)
            }
        },
        200,
        request,
        env
    );
}

function buildQuotationEmailHtml({
    quotation,
    items,
    recipientName,
    optionalMessage,
    quotationUrl
}) {
    const brand =
        text(quotation.brand_name) ||
        text(quotation.customer_name) ||
        "Valued customer";

    const itemRows = items.map((item) => `
        <tr>
            <td style="padding:14px 10px;border-bottom:1px solid #ded5ce;vertical-align:top;">
                <strong style="display:block;color:#2e1c15;">
                    ${escapeHtml(text(item.description))}
                </strong>
                ${
                    text(item.details)
                        ? `<span style="display:block;margin-top:5px;color:#795c4d;font-size:12px;line-height:1.5;">${escapeHtml(text(item.details))}</span>`
                        : ""
                }
            </td>
            <td style="padding:14px 10px;border-bottom:1px solid #ded5ce;text-align:center;">
                ${escapeHtml(formatQuotationQuantity(item.quantity))}
            </td>
            <td style="padding:14px 10px;border-bottom:1px solid #ded5ce;text-align:right;">
                ${escapeHtml(formatQuotationMoney(item.unit_price))}
            </td>
            <td style="padding:14px 10px;border-bottom:1px solid #ded5ce;text-align:right;font-weight:700;">
                ${escapeHtml(formatQuotationMoney(item.line_total))}
            </td>
        </tr>
    `).join("");

    const messageBlock = optionalMessage
        ? `<p style="margin:0 0 20px;padding:14px 16px;border-left:3px solid #2e1c15;background:#f8f4ef;line-height:1.7;">${escapeHtml(optionalMessage)}</p>`
        : "";

    return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#eee8e2;font-family:Arial,sans-serif;color:#2e1c15;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eee8e2;padding:28px 12px;">
        <tr>
            <td align="center">
                <table role="presentation" width="680" cellspacing="0" cellpadding="0" style="width:100%;max-width:680px;background:#fffdf9;border-collapse:collapse;">
                    <tr>
                        <td style="padding:30px 34px 22px;border-bottom:2px solid #2e1c15;">
                            <table role="presentation" width="100%">
                                <tr>
                                    <td>
                                        <div style="font-family:Georgia,serif;font-size:27px;letter-spacing:3px;">LUXSOME</div>
                                        <div style="font-size:9px;letter-spacing:5px;margin-top:3px;">PACKAGING</div>
                                    </td>
                                    <td align="right">
                                        <div style="font-size:10px;letter-spacing:3px;">QUOTATION</div>
                                        <div style="font-family:Georgia,serif;font-size:24px;margin-top:6px;">${escapeHtml(text(quotation.quote_reference))}</div>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>

                    <tr>
                        <td style="padding:30px 34px;">
                            <p style="margin:0 0 12px;">Hello ${escapeHtml(recipientName)},</p>
                            <p style="margin:0 0 20px;line-height:1.7;">
                                Thank you for considering Luxsome Packaging. Please find below our quotation for
                                <strong>${escapeHtml(brand)}</strong>.
                            </p>

                            ${messageBlock}

                            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 28px;">
                                <tr>
                                    <td align="center">
                                        <a href="${escapeHtml(quotationUrl)}"
                                           style="display:inline-block;padding:14px 25px;background:#881010;color:#fffdf9;text-decoration:none;font-weight:700;letter-spacing:1px; border-radius: 8px;">
                                            VIEW AND RESPOND TO QUOTATION
                                        </a>
                                    </td>
                                </tr>
                            </table>

                            <table role="presentation" width="100%" style="margin-bottom:24px;background:#f8f4ef;border:1px solid #ded5ce;">
                                <tr>
                                    <td style="padding:12px 14px;">
                                        <span style="display:block;color:#795c4d;font-size:10px;">ISSUE DATE</span>
                                        <strong>${escapeHtml(formatQuotationDate(quotation.issue_date))}</strong>
                                    </td>
                                    <td style="padding:12px 14px;">
                                        <span style="display:block;color:#795c4d;font-size:10px;">VALID UNTIL</span>
                                        <strong>${escapeHtml(formatQuotationDate(quotation.expiry_date))}</strong>
                                    </td>
                                    <td style="padding:12px 14px;">
                                        <span style="display:block;color:#795c4d;font-size:10px;">GRAND TOTAL</span>
                                        <strong>${escapeHtml(formatQuotationMoney(quotation.grand_total))}</strong>
                                    </td>
                                </tr>
                            </table>

                            <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:25px;">
                                <thead>
                                    <tr style="background:#2e1c15;color:#fffdf9;">
                                        <th align="left" style="padding:11px 10px;font-size:11px;">DESCRIPTION</th>
                                        <th style="padding:11px 10px;font-size:11px;">QTY</th>
                                        <th align="right" style="padding:11px 10px;font-size:11px;">UNIT PRICE</th>
                                        <th align="right" style="padding:11px 10px;font-size:11px;">TOTAL</th>
                                    </tr>
                                </thead>
                                <tbody>${itemRows}</tbody>
                            </table>

                            <table role="presentation" align="right" width="330" style="width:100%;max-width:330px;border:1px solid #ded5ce;margin-bottom:28px;">
                                <tr><td style="padding:10px 12px;color:#795c4d;">Subtotal</td><td align="right" style="padding:10px 12px;font-weight:700;">${escapeHtml(formatQuotationMoney(quotation.subtotal))}</td></tr>
                                <tr><td style="padding:10px 12px;color:#795c4d;">Discount</td><td align="right" style="padding:10px 12px;font-weight:700;">- ${escapeHtml(formatQuotationMoney(quotation.discount))}</td></tr>
                                <tr><td style="padding:10px 12px;color:#795c4d;">Delivery</td><td align="right" style="padding:10px 12px;font-weight:700;">${escapeHtml(formatQuotationMoney(quotation.delivery_fee))}</td></tr>
                                <tr><td style="padding:10px 12px;color:#795c4d;">Tax</td><td align="right" style="padding:10px 12px;font-weight:700;">${escapeHtml(formatQuotationMoney(quotation.tax))}</td></tr>
                                <tr style="background:#2e1c15;color:#fffdf9;"><td style="padding:13px 12px;">Grand total</td><td align="right" style="padding:13px 12px;font-family:Georgia,serif;font-size:20px;">${escapeHtml(formatQuotationMoney(quotation.grand_total))}</td></tr>
                            </table>

                            <div style="clear:both;"></div>

                            <div style="margin-top:26px;padding-top:20px;border-top:1px solid #ded5ce;">
                                <p style="margin:0 0 6px;color:#795c4d;font-size:10px;letter-spacing:2px;">PRODUCTION TIMELINE</p>
                                <p style="margin:0 0 18px;line-height:1.6;">${escapeHtml(text(quotation.production_timeline) || "To be confirmed.")}</p>

                                <p style="margin:0 0 6px;color:#795c4d;font-size:10px;letter-spacing:2px;">PAYMENT TERMS</p>
                                <p style="margin:0 0 18px;line-height:1.6;">${escapeHtml(text(quotation.payment_terms) || "To be confirmed.")}</p>

                                ${
                                    text(quotation.notes)
                                        ? `<p style="margin:0 0 6px;color:#795c4d;font-size:10px;letter-spacing:2px;">NOTES</p><p style="margin:0;line-height:1.6;">${escapeHtml(text(quotation.notes))}</p>`
                                        : ""
                                }
                            </div>
                        </td>
                    </tr>

                    <tr>
                        <td style="padding:22px 34px;background:#2e1c15;color:#fffdf9;">
                            <strong style="font-family:Georgia,serif;font-size:16px;">Packaging is not a product.</strong>
                            <span style="display:block;margin-top:5px;color:#d8cec7;font-size:12px;">It is a system, and we build it end to end.</span>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
}

function formatQuotationMoney(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 0
    }).format(Number(value) || 0);
}

function formatQuotationDate(value) {
    if (!value) return "—";

    const parsed = new Date(`${value}T00:00:00Z`);

    if (Number.isNaN(parsed.getTime())) return text(value);

    return new Intl.DateTimeFormat("en-NG", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC"
    }).format(parsed);
}

function formatQuotationQuantity(value) {
    const number = Number(value);

    if (!Number.isFinite(number)) return "0";

    return Number.isInteger(number)
        ? String(number)
        : number.toFixed(2).replace(/\.?0+$/, "");
}

function validateQuotationPayload(body) {
    const errors = [];
    const items = Array.isArray(body.items)
        ? body.items
        : [];

    const cleanItems = items.map((item, index) => {
        const description = text(item.description);
        const details = text(item.details);
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);

        if (!description) {
            errors.push(
                `Quotation item ${index + 1} needs a description.`
            );
        }

        if (!Number.isFinite(quantity) || quantity <= 0) {
            errors.push(
                `Quotation item ${index + 1} needs a valid quantity.`
            );
        }

        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
            errors.push(
                `Quotation item ${index + 1} needs a valid unit price.`
            );
        }

        return {
            description: description.slice(0, 240),
            details: details.slice(0, 1000),
            quantity,
            unitPrice: Math.round(unitPrice)
        };
    });

    if (!cleanItems.length) {
        errors.push("Add at least one quotation item.");
    }

    const issueDate = text(body.issueDate);
    const expiryDate = text(body.expiryDate);

    if (!isIsoDate(issueDate)) {
        errors.push("Please provide a valid quotation issue date.");
    }

    if (!isIsoDate(expiryDate)) {
        errors.push("Please provide a valid quotation expiry date.");
    }

    if (
        isIsoDate(issueDate) &&
        isIsoDate(expiryDate) &&
        expiryDate < issueDate
    ) {
        errors.push(
            "The quotation expiry date cannot be before the issue date."
        );
    }

    const discount = normaliseMoney(body.discount);
    const deliveryFee = normaliseMoney(body.deliveryFee);
    const tax = normaliseMoney(body.tax);

    if (discount < 0 || deliveryFee < 0 || tax < 0) {
        errors.push(
            "Discount, delivery fee and tax cannot be negative."
        );
    }

    const customerEmail = text(body.customerEmail).toLowerCase();

    if (customerEmail && !isValidEmail(customerEmail)) {
        errors.push("Please provide a valid customer email address.");
    }

    return {
        errors: [...new Set(errors)],
        data: {
            submissionReference: text(body.submissionReference) || null,
            customerName: text(body.customerName).slice(0, 160),
            brandName: text(body.brandName).slice(0, 160),
            customerEmail,
            customerPhone: text(body.customerPhone).slice(0, 60),
            currency: text(body.currency).toUpperCase().slice(0, 3) || "NGN",
            issueDate,
            expiryDate,
            productionTimeline:
                text(body.productionTimeline).slice(0, 500),
            paymentTerms:
                text(body.paymentTerms).slice(0, 2000),
            notes: text(body.notes).slice(0, 3000),
            discount,
            deliveryFee,
            tax,
            items: cleanItems
        }
    };
}

function calculateQuotationTotals(data) {
    const subtotal = data.items.reduce((sum, item) => {
        return sum + Math.round(item.quantity * item.unitPrice);
    }, 0);

    const discount = Math.min(data.discount, subtotal);
    const deliveryFee = data.deliveryFee;
    const tax = data.tax;
    const grandTotal = Math.max(
        0,
        subtotal - discount + deliveryFee + tax
    );

    return {
        subtotal,
        discount,
        deliveryFee,
        tax,
        grandTotal
    };
}

async function replaceQuotationItems(
    db,
    quotationId,
    items,
    now
) {
    const statements = [
        db.prepare(`
            DELETE FROM quotation_items
            WHERE quotation_id = ?
        `).bind(quotationId)
    ];

    items.forEach((item, index) => {
        statements.push(
            db.prepare(`
                INSERT INTO quotation_items (
                    quotation_id,
                    item_order,
                    description,
                    details,
                    quantity,
                    unit_price,
                    line_total,
                    created_at,
                    updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(
                quotationId,
                index + 1,
                item.description,
                item.details,
                item.quantity,
                item.unitPrice,
                Math.round(item.quantity * item.unitPrice),
                now,
                now
            )
        );
    });

    await db.batch(statements);
}

async function upsertQuotationCustomer(db, customer) {
    const email = text(customer.email).toLowerCase();

    if (!email) {
        return null;
    }

    await db.prepare(`
        INSERT INTO customers (
            customer_name,
            brand_name,
            email,
            phone,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
            customer_name = CASE
                WHEN excluded.customer_name <> ''
                THEN excluded.customer_name
                ELSE customers.customer_name
            END,
            brand_name = CASE
                WHEN excluded.brand_name <> ''
                THEN excluded.brand_name
                ELSE customers.brand_name
            END,
            phone = CASE
                WHEN excluded.phone <> ''
                THEN excluded.phone
                ELSE customers.phone
            END,
            updated_at = excluded.updated_at
    `).bind(
        customer.customerName || "",
        customer.brandName || "",
        email,
        customer.phone || "",
        customer.now,
        customer.now
    ).run();

    const row = await db.prepare(`
        SELECT id
        FROM customers
        WHERE email = ?
        LIMIT 1
    `).bind(email).first();

    return row?.id || null;
}

async function generateQuoteReference(db) {
    const year = new Date().getUTCFullYear();

    for (let attempt = 0; attempt < 8; attempt += 1) {
        const random =
            crypto.getRandomValues(new Uint32Array(1))[0] %
            90000 +
            10000;

        const reference = `LQ-${year}-${random}`;

        const existing = await db.prepare(`
            SELECT id
            FROM quotations
            WHERE quote_reference = ?
            LIMIT 1
        `).bind(reference).first();

        if (!existing) {
            return reference;
        }
    }

    throw new Error("A unique quotation reference could not be generated.");
}

function normaliseMoney(value) {
    const number = Number(value || 0);

    if (!Number.isFinite(number)) {
        return 0;
    }

    return Math.round(number);
}

function isIsoDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(text(value));
}

function assertAdminEnvironment(env) {
    if (!env.DB) {
        throw new Error("Missing Cloudflare D1 binding: DB");
    }

    if (!env.ADMIN_API_TOKEN) {
        throw new Error(
            "Missing Worker environment variable: ADMIN_API_TOKEN"
        );
    }
}

function isAdminAuthorised(request, env) {
    const authorisation = request.headers.get("Authorization") || "";
    const providedToken = authorisation.startsWith("Bearer ")
        ? authorisation.slice(7).trim()
        : "";

    return Boolean(
        providedToken &&
        env.ADMIN_API_TOKEN &&
        constantTimeEqual(providedToken, env.ADMIN_API_TOKEN)
    );
}

function constantTimeEqual(left, right) {
    if (left.length !== right.length) return false;

    let result = 0;

    for (let index = 0; index < left.length; index += 1) {
        result |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }

    return result === 0;
}


function projectRequestIntent(data) {
    const configuration = parseProjectConfiguration(data);
    const rawIntent = text(
        data.project_intent ||
        data.shop_project_intent ||
        configuration.project_intent
    ).toLowerCase();

    if (rawIntent === "sample_first") return "sample_first";
    if (rawIntent === "bulk_quotation") return "bulk_quotation";

    return "";
}

function projectRequestType(data) {
    const intent = projectRequestIntent(data);

    if (intent === "sample_first") return "Sample Request";
    if (intent === "bulk_quotation") return "Bulk Quotation Request";

    return text(data.request_type) || "Project Request";
}

function projectSubmissionType(data) {
    return projectRequestIntent(data) === "sample_first"
        ? "sample_request"
        : "project";
}

function projectSubmissionStatus(data) {
    return projectRequestIntent(data) === "sample_first"
        ? "sample_requested"
        : "new";
}

function projectInternalSubject(data, reference, brandName) {
    const intent = projectRequestIntent(data);

    if (intent === "sample_first") {
        return `New Sample Request | ${reference} | ${brandName}`;
    }

    if (intent === "bulk_quotation") {
        return `New Bulk Quotation Request | ${reference} | ${brandName}`;
    }

    return `New Project Brief | ${reference} | ${brandName}`;
}

function projectCustomerSubject(data, reference) {
    const intent = projectRequestIntent(data);

    if (intent === "sample_first") {
        return `We’ve received your sample request — ${reference}`;
    }

    if (intent === "bulk_quotation") {
        return `We’ve received your quotation request — ${reference}`;
    }

    return `We’ve received your project — ${reference}`;
}

function projectEmailTypeTag(data, audience) {
    const intent = projectRequestIntent(data);
    const prefix = audience === "internal" ? "internal" : "customer";

    if (intent === "sample_first") {
        return `${prefix}_sample_request`;
    }

    if (intent === "bulk_quotation") {
        return `${prefix}_bulk_quotation_request`;
    }

    return audience === "internal"
        ? "internal_project_brief"
        : "customer_confirmation";
}

async function handleProjectSubmission(request, env) {
    try {
        assertEnvironment(env);

        const contentLength = Number(request.headers.get("Content-Length") || 0);
        if (contentLength > 150_000) {
            return jsonResponse(
                {
                    success: false,
                    message: "The project brief is too large. Please shorten the notes and try again."
                },
                413,
                request,
                env
            );
        }

        const formData = await request.formData();
        const data = normaliseFormData(formData);

        // Honeypot: return a normal success response so bots receive no useful signal.
        if (text(data._gotcha)) {
            return jsonResponse(
                {
                    success: true,
                    reference: safeProjectReference(data.project_reference)
                },
                200,
                request,
                env
            );
        }

        const validationErrors = validateProject(data);
        if (validationErrors.length) {
            return jsonResponse(
                {
                    success: false,
                    message: validationErrors[0],
                    errors: validationErrors.map((message) => ({ message }))
                },
                422,
                request,
                env
            );
        }

        const projectReference = safeProjectReference(data.project_reference);
        const customerEmail = text(data.email).toLowerCase();
        const brandName = text(data.brand_name) || "Unnamed Brand";
        const customerName = text(data.name);
        const requestIntent = projectRequestIntent(data);
        const requestType = projectRequestType(data);

        data.project_intent = requestIntent;
        data.request_type = requestType;

        await saveSubmission(env.DB, {
            reference: projectReference,
            submissionType: projectSubmissionType(data),
            status: projectSubmissionStatus(data),
            customerName,
            brandName,
            email: customerEmail,
            phone: text(data.phone),
            summary: text(data.project_summary) || text(data.submitted_packaging_system),
            payload: data
        });

        const internalEmail = buildInternalEmail(data, projectReference);
        const customerEmailHtml = buildCustomerEmail(data, projectReference);

        const resendResponse = await fetch(RESEND_BATCH_ENDPOINT, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env.RESEND_API_KEY}`,
                "Content-Type": "application/json",
                "Idempotency-Key": `luxsome-${requestIntent || "project"}/${projectReference}`
            },
            body: JSON.stringify([
                {
                    from: env.FROM_EMAIL,
                    to: [env.INTERNAL_EMAIL],
                    reply_to: customerEmail,
                    subject: projectInternalSubject(data, projectReference, brandName),
                    html: internalEmail,
                    text: buildInternalText(data, projectReference),
                    tags: [
                        { name: "email_type", value: projectEmailTypeTag(data, "internal") },
                        { name: "project_reference", value: tagValue(projectReference) }
                    ]
                },
                {
                    from: env.FROM_EMAIL,
                    to: [customerEmail],
                    reply_to: env.REPLY_TO_EMAIL,
                    subject: projectCustomerSubject(data, projectReference),
                    html: customerEmailHtml,
                    text: buildCustomerText(data, projectReference),
                    tags: [
                        { name: "email_type", value: projectEmailTypeTag(data, "customer") },
                        { name: "project_reference", value: tagValue(projectReference) }
                    ]
                }
            ])
        });

        const resendData = await safeJson(resendResponse);

        if (!resendResponse.ok) {
            console.error("Resend rejected the project emails", {
                status: resendResponse.status,
                response: resendData,
                projectReference
            });

            await updateSubmissionEmailStatus(
                env.DB,
                projectReference,
                "failed",
                JSON.stringify(resendData || {})
            );

            return jsonResponse(
                {
                    success: false,
                    message: "Your brief could not be delivered right now. Please wait a moment and try again."
                },
                502,
                request,
                env
            );
        }

        await updateSubmissionEmailStatus(
            env.DB,
            projectReference,
            "sent",
            ""
        );

        return jsonResponse(
            {
                success: true,
                message:
                    requestIntent === "sample_first"
                        ? "Sample request submitted successfully."
                        : requestIntent === "bulk_quotation"
                            ? "Bulk quotation request submitted successfully."
                            : "Project brief submitted successfully.",
                reference: projectReference,
                projectIntent: requestIntent,
                requestType,
                customer: {
                    name: customerName,
                    email: customerEmail
                }
            },
            200,
            request,
            env
        );
    } catch (error) {
        console.error("Project submission failed", error);

        return jsonResponse(
            {
                success: false,
                message: "We could not submit your project brief. Please check your connection and try again."
            },
            500,
            request,
            env
        );
    }
}


async function handleWebsiteSalesRequest(request, env, requestType) {
    try {
        assertEnvironment(env);

        const isSample = requestType === "sample_request";
        const maxBytes = isSample ? 12_000_000 : 120_000;
        const contentLength = Number(
            request.headers.get("Content-Length") || 0
        );

        if (contentLength > maxBytes) {
            return jsonResponse(
                {
                    success: false,
                    message: isSample
                        ? "Your sample request is too large. Please use one JPG, PNG, WEBP or PDF file up to 10MB."
                        : "Your quotation request is too large. Please shorten the notes and try again."
                },
                413,
                request,
                env
            );
        }

        const formData = await request.formData();
        const data = normaliseFormData(formData);

        if (text(data._gotcha)) {
            return jsonResponse(
                {
                    success: true,
                    message: "Request received.",
                    reference: generateWebsiteSalesReference(
                        isSample ? "LSR" : "LQR"
                    )
                },
                200,
                request,
                env
            );
        }

        const brandName = text(data.brandName).slice(0, 100);
        const customerName = text(
            data.customerName || data.contactName || data.name
        ).slice(0, 160);
        const customerEmail = text(
            data.emailAddress || data.email
        ).toLowerCase().slice(0, 180);
        const phoneNumber = text(data.phoneNumber || data.phone).slice(0, 60);
        const customerNote = text(
            data.customer_note || data.message
        ).slice(0, 1500);
        const selectedQuantity = text(
            data.selected_quantity
        ).slice(0, 80);
        const sampleBasis = text(data.sample_basis).slice(0, 80);
        const selectedProducts = parseWebsiteSelectedProducts(
            data.selected_products_json || data.selected_products
        );

        const errors = validateWebsiteSalesRequest({
            brandName,
            customerEmail,
            phoneNumber,
            selectedProducts
        });

        if (errors.length) {
            return jsonResponse(
                {
                    success: false,
                    message: errors[0],
                    errors: errors.map(message => ({ message }))
                },
                422,
                request,
                env
            );
        }

        const reference = generateWebsiteSalesReference(
            isSample ? "LSR" : "LQR"
        );

        let attachment = null;
        const uploadedFile = formData.get("attachment");

        if (
            isSample &&
            uploadedFile &&
            typeof uploadedFile === "object" &&
            typeof uploadedFile.arrayBuffer === "function" &&
            Number(uploadedFile.size || 0) > 0
        ) {
            attachment = await storeWebsiteSampleAttachment(
                env,
                reference,
                uploadedFile
            );
        }

        /*
         * `submissions.submission_type` currently has a CHECK constraint that
         * accepts project/contact/sample_request. To avoid another risky table
         * rebuild, quotation requests use submission_type=project plus a
         * payload marker. The admin API exposes this as virtual type
         * quotation_request.
         */
        const storedSubmissionType = isSample
            ? "sample_request"
            : "project";

        const status = isSample
            ? "sample_requested"
            : "new";

        const payload = {
            request_type: requestType,
            source: "contact_page",
            selected_products_json: JSON.stringify(selectedProducts),
            selected_products: selectedProducts,
            quotation_items: selectedProducts,
            selected_quantity: selectedQuantity,
            sample_basis: isSample ? sampleBasis : "",
            customer_note: customerNote,
            message: customerNote,
            attachment
        };

        const productSummary = selectedProducts
            .map(item => item.product)
            .filter(Boolean)
            .join(", ");

        const summary = [
            isSample ? "Sample request" : "Quotation request",
            productSummary,
            selectedQuantity ? `Qty: ${selectedQuantity}` : ""
        ].filter(Boolean).join(" · ").slice(0, 240);

        await saveSubmission(env.DB, {
            reference,
            submissionType: storedSubmissionType,
            status,
            customerName,
            brandName,
            email: customerEmail,
            phone: phoneNumber,
            summary,
            payload
        });

        let emailWarning = "";

        try {
            const resendResponse = await fetch(RESEND_BATCH_ENDPOINT, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${env.RESEND_API_KEY}`,
                    "Content-Type": "application/json",
                    "Idempotency-Key":
                        `luxsome-${requestType}/${reference}`
                },
                body: JSON.stringify([
                    {
                        from: env.FROM_EMAIL,
                        to: [env.INTERNAL_EMAIL],
                        reply_to: customerEmail,
                        subject:
                            `${isSample ? "New Sample Request" : "New Quotation Request"} | ${reference} | ${brandName}`,
                        html: buildWebsiteSalesInternalEmail({
                            reference,
                            requestType,
                            brandName,
                            customerName,
                            customerEmail,
                            phoneNumber,
                            selectedProducts,
                            selectedQuantity,
                            sampleBasis,
                            customerNote,
                            attachment
                        }),
                        text: buildWebsiteSalesInternalText({
                            reference,
                            requestType,
                            brandName,
                            customerName,
                            customerEmail,
                            phoneNumber,
                            selectedProducts,
                            selectedQuantity,
                            sampleBasis,
                            customerNote,
                            attachment
                        }),
                        tags: [
                            {
                                name: "email_type",
                                value: isSample
                                    ? "internal_sample_request"
                                    : "internal_quotation_request"
                            },
                            {
                                name: "enquiry_reference",
                                value: tagValue(reference)
                            }
                        ]
                    },
                    {
                        from: env.FROM_EMAIL,
                        to: [customerEmail],
                        reply_to: env.REPLY_TO_EMAIL,
                        subject:
                            `${isSample ? "We received your sample request" : "We received your quotation request"} — ${reference}`,
                        html: buildWebsiteSalesCustomerEmail({
                            reference,
                            requestType,
                            brandName,
                            selectedProducts,
                            selectedQuantity
                        }),
                        text: buildWebsiteSalesCustomerText({
                            reference,
                            requestType,
                            brandName,
                            selectedProducts,
                            selectedQuantity
                        }),
                        tags: [
                            {
                                name: "email_type",
                                value: isSample
                                    ? "customer_sample_confirmation"
                                    : "customer_quotation_confirmation"
                            },
                            {
                                name: "enquiry_reference",
                                value: tagValue(reference)
                            }
                        ]
                    }
                ])
            });

            const resendData = await safeJson(resendResponse);

            if (!resendResponse.ok) {
                emailWarning =
                    "The request was saved, but the confirmation email could not be sent.";
                await updateSubmissionEmailStatus(
                    env.DB,
                    reference,
                    "failed",
                    JSON.stringify(resendData || {})
                );
            } else {
                await updateSubmissionEmailStatus(
                    env.DB,
                    reference,
                    "sent",
                    ""
                );
            }
        } catch (emailError) {
            console.error("Website sales request email failed", {
                reference,
                emailError
            });
            emailWarning =
                "The request was saved, but the confirmation email could not be sent.";
            await updateSubmissionEmailStatus(
                env.DB,
                reference,
                "failed",
                String(emailError?.message || emailError)
            );
        }

        return jsonResponse(
            {
                success: true,
                message: isSample
                    ? "Your sample request has been received."
                    : "Your quotation request has been received.",
                reference,
                requestType,
                emailWarning
            },
            201,
            request,
            env
        );
    } catch (error) {
        console.error("Website sales request failed", {
            requestType,
            error
        });

        return jsonResponse(
            {
                success: false,
                message:
                    "We could not submit your request. Please check your connection and try again."
            },
            500,
            request,
            env
        );
    }
}

function validateWebsiteSalesRequest({
    brandName,
    customerEmail,
    phoneNumber,
    selectedProducts
}) {
    const errors = [];
    const phoneDigits = phoneNumber.replace(/\D/g, "");

    if (brandName.length < 2 || brandName.length > 100) {
        errors.push("Please enter a valid brand name.");
    }

    if (
        !/^\+?[0-9\s()-]+$/.test(phoneNumber) ||
        phoneDigits.length < 10 ||
        phoneDigits.length > 15
    ) {
        errors.push(
            "Please enter a valid phone number with 10 to 15 digits."
        );
    }

    if (!isValidEmail(customerEmail)) {
        errors.push("Please enter a valid email address.");
    }

    if (!selectedProducts.length) {
        errors.push("Please choose at least one packaging item.");
    }

    return [...new Set(errors)];
}

function parseWebsiteSelectedProducts(value) {
    if (Array.isArray(value)) {
        return normaliseWebsiteProductArray(value);
    }

    const raw = text(value);
    if (!raw) return [];

    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return normaliseWebsiteProductArray(parsed);
        }
    } catch (_) {
        // Fall through to comma-separated compatibility.
    }

    return raw
        .split(",")
        .map(item => item.trim())
        .filter(Boolean)
        .slice(0, 30)
        .map(product => ({
            category: "",
            product: product.slice(0, 160)
        }));
}

function normaliseWebsiteProductArray(items) {
    return items
        .slice(0, 30)
        .map(item => {
            if (typeof item === "string") {
                return {
                    category: "",
                    product: text(item).slice(0, 160)
                };
            }

            return {
                category: text(
                    item?.category || item?.group || item?.type
                ).slice(0, 120),
                product: text(
                    item?.product ||
                    item?.name ||
                    item?.label ||
                    item?.description
                ).slice(0, 160)
            };
        })
        .filter(item => item.product);
}

function generateWebsiteSalesReference(prefix) {
    const now = new Date();
    const date = [
        now.getUTCFullYear(),
        String(now.getUTCMonth() + 1).padStart(2, "0"),
        String(now.getUTCDate()).padStart(2, "0")
    ].join("");

    const random =
        crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000;

    return `${prefix}-${date}-${random}`;
}

async function storeWebsiteSampleAttachment(env, reference, file) {
    if (!env.ARTWORK_BUCKET) {
        throw new Error(
            "Sample attachment storage is not configured."
        );
    }

    const allowedTypes = new Set([
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf"
    ]);

    const size = Number(file.size || 0);
    const contentType = text(file.type).toLowerCase();

    if (!allowedTypes.has(contentType)) {
        throw new Error(
            "Please upload a JPG, PNG, WEBP or PDF file."
        );
    }

    if (size > 10 * 1024 * 1024) {
        throw new Error(
            "The uploaded reference must not exceed 10MB."
        );
    }

    const originalName =
        text(file.name).replace(/[^\w.\- ()]/g, "_").slice(0, 180) ||
        "sample-reference";

    const extension =
        originalName.includes(".")
            ? originalName.split(".").pop().toLowerCase()
            : contentType === "application/pdf"
                ? "pdf"
                : contentType === "image/png"
                    ? "png"
                    : contentType === "image/webp"
                        ? "webp"
                        : "jpg";

    const objectKey =
        `sample-requests/${reference}/${crypto.randomUUID()}.${extension}`;

    await env.ARTWORK_BUCKET.put(
        objectKey,
        await file.arrayBuffer(),
        {
            httpMetadata: {
                contentType
            },
            customMetadata: {
                reference,
                originalName
            }
        }
    );

    return {
        objectKey,
        originalName,
        contentType,
        size
    };
}

function websiteSalesReferenceBlock(reference, label) {
    return `<div style="margin:30px 0;padding:21px 24px;background:#2e1c15;text-align:center;">
        <p style="margin:0 0 7px;color:#d5c1b4;font:600 10px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">${escapeHtml(label)}</p>
        <p style="margin:0;color:#fff;font:400 23px/1.2 Georgia,serif;letter-spacing:1.5px;">${escapeHtml(reference)}</p>
    </div>`;
}

function buildWebsiteSalesInternalEmail(data) {
    const isSample = data.requestType === "sample_request";
    const items = data.selectedProducts
        .map(item => `<li style="margin:0 0 7px;">${escapeHtml(
            item.category
                ? `${item.category} — ${item.product}`
                : item.product
        )}</li>`)
        .join("");

    return emailShell(`
        <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">${isSample ? "New sample request" : "New quotation request"}</p>
        <h1 style="margin:0 0 14px;font:400 34px/1.15 Georgia,serif;color:#2e1c15;">${escapeHtml(data.brandName)} is ready for the next step.</h1>
        ${websiteSalesReferenceBlock(
            data.reference,
            isSample ? "Sample request reference" : "Quotation request reference"
        )}
        ${section("Contact details", [
            row("Brand name", data.brandName),
            row("Customer", data.customerName || "Not supplied"),
            row("Email", data.customerEmail),
            row("Phone", data.phoneNumber),
            row("Requested quantity", data.selectedQuantity || "Not supplied"),
            ...(isSample ? [row("Sample basis", data.sampleBasis || "Not supplied")] : [])
        ])}
        <div style="margin:28px 0 0;padding:22px 24px;background:#fff;border:1px solid #eadfd7;">
            <p style="margin:0 0 10px;font:600 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#8d654d;">Requested packaging</p>
            <ul style="margin:0;padding-left:20px;color:#3f3029;font:400 14px/1.65 Arial,sans-serif;">${items}</ul>
        </div>
        ${data.customerNote ? `<div style="margin:18px 0 0;padding:22px 24px;background:#fff;border:1px solid #eadfd7;"><p style="margin:0;white-space:pre-wrap;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">${escapeHtml(data.customerNote)}</p></div>` : ""}
        ${data.attachment ? `<p style="margin:18px 0;color:#6d574b;font:400 13px Arial,sans-serif;">Attachment saved: <strong>${escapeHtml(data.attachment.originalName)}</strong>. Open the request in the CRM to view it securely.</p>` : ""}
    `, `${isSample ? "Sample request" : "Quotation request"} · ${data.reference}`);
}

function buildWebsiteSalesCustomerEmail(data) {
    const isSample = data.requestType === "sample_request";
    const itemNames = data.selectedProducts
        .map(item => item.product)
        .join(", ");

    return emailShell(`
        <div style="text-align:center;padding:5px 0 2px;">
            <div style="width:54px;height:54px;margin:0 auto 22px;border:1px solid #a77b5f;border-radius:50%;font:400 28px/54px Georgia,serif;color:#7b513b;">✓</div>
            <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">${isSample ? "Sample request received" : "Quotation request received"}</p>
            <h1 style="margin:0 0 15px;font:400 36px/1.15 Georgia,serif;color:#2e1c15;">Thank you, ${escapeHtml(data.brandName)}.</h1>
            <p style="max-width:520px;margin:0 auto;color:#6d574b;font:400 15px/1.8 Arial,sans-serif;">${isSample ? "We will review your requested sample and any reference you supplied, then confirm the sample cost and next step." : "We will review your selected packaging and prepare the quotation details for you."}</p>
        </div>
        ${websiteSalesReferenceBlock(
            data.reference,
            isSample ? "Sample request reference" : "Quotation request reference"
        )}
        <div style="margin:28px 0;padding:24px;background:#fff;border:1px solid #eadfd7;">
            <p style="margin:0 0 8px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>Requested:</strong> ${escapeHtml(itemNames)}</p>
            ${data.selectedQuantity ? `<p style="margin:0;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>Approximate quantity:</strong> ${escapeHtml(data.selectedQuantity)}</p>` : ""}
        </div>
        <p style="margin:30px 0 0;text-align:center;color:#806b60;font:italic 15px/1.7 Georgia,serif;">Packaging created to be remembered.</p>
    `, `${isSample ? "Sample request" : "Quotation request"} received · ${data.reference}`);
}

function buildWebsiteSalesInternalText(data) {
    return [
        `LUXSOME PACKAGING — ${data.requestType === "sample_request" ? "SAMPLE REQUEST" : "QUOTATION REQUEST"}`,
        `Reference: ${data.reference}`,
        `Brand: ${data.brandName}`,
        `Customer: ${data.customerName || "Not supplied"}`,
        `Email: ${data.customerEmail}`,
        `Phone: ${data.phoneNumber}`,
        `Quantity: ${data.selectedQuantity || "Not supplied"}`,
        "",
        "Requested packaging:",
        ...data.selectedProducts.map(item =>
            `- ${item.category ? `${item.category} — ` : ""}${item.product}`
        ),
        "",
        data.customerNote ? `Notes: ${data.customerNote}` : "",
        data.attachment
            ? `Attachment: ${data.attachment.originalName}`
            : ""
    ].filter(Boolean).join("\n");
}

function buildWebsiteSalesCustomerText(data) {
    return [
        `Thank you, ${data.brandName}.`,
        "",
        data.requestType === "sample_request"
            ? "We received your sample request."
            : "We received your quotation request.",
        `Reference: ${data.reference}`,
        "",
        `Requested: ${data.selectedProducts.map(item => item.product).join(", ")}`,
        data.selectedQuantity
            ? `Approximate quantity: ${data.selectedQuantity}`
            : "",
        "",
        data.requestType === "sample_request"
            ? "We will review the sample request and confirm the cost and next step."
            : "We will review the request and prepare the next quotation step.",
        "",
        "Luxsome Packaging",
        "hello@luxsomepackaging.com"
    ].filter(Boolean).join("\n");
}

async function handleContactSubmission(request, env) {
    try {
        assertEnvironment(env);

        const contentLength = Number(request.headers.get("Content-Length") || 0);
        if (contentLength > 40_000) {
            return jsonResponse(
                {
                    success: false,
                    message: "Your message is too large. Please shorten it and try again."
                },
                413,
                request,
                env
            );
        }

        const formData = await request.formData();
        const data = normaliseFormData(formData);

        // Honeypot: return a normal success response without sending email.
        if (text(data._gotcha)) {
            return jsonResponse(
                {
                    success: true,
                    message: "Message received."
                },
                200,
                request,
                env
            );
        }

        const validationErrors = validateContact(data);
        if (validationErrors.length) {
            return jsonResponse(
                {
                    success: false,
                    message: validationErrors[0],
                    errors: validationErrors.map((message) => ({ message }))
                },
                422,
                request,
                env
            );
        }

        const enquiryReference = safeContactReference(data.enquiry_reference);
        const customerEmail = text(data.emailAddress || data.email).toLowerCase();
        const brandName = text(data.brandName);
        const phoneNumber = text(data.phoneNumber);
        const message = text(data.message);

        await saveSubmission(env.DB, {
            reference: enquiryReference,
            submissionType: "contact",
            status: "new",
            customerName: "",
            brandName,
            email: customerEmail,
            phone: phoneNumber,
            summary: message.slice(0, 240),
            payload: data
        });

        const resendResponse = await fetch(RESEND_BATCH_ENDPOINT, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env.RESEND_API_KEY}`,
                "Content-Type": "application/json",
                "Idempotency-Key": `luxsome-contact/${enquiryReference}`
            },
            body: JSON.stringify([
                {
                    from: env.FROM_EMAIL,
                    to: [env.INTERNAL_EMAIL],
                    reply_to: customerEmail,
                    subject: `New Contact Enquiry | ${enquiryReference} | ${brandName}`,
                    html: buildContactInternalEmail(data, enquiryReference),
                    text: buildContactInternalText(data, enquiryReference),
                    tags: [
                        { name: "email_type", value: "internal_contact_enquiry" },
                        { name: "enquiry_reference", value: tagValue(enquiryReference) }
                    ]
                },
                {
                    from: env.FROM_EMAIL,
                    to: [customerEmail],
                    reply_to: env.REPLY_TO_EMAIL,
                    subject: `We’ve received your message — ${enquiryReference}`,
                    html: buildContactCustomerEmail(data, enquiryReference),
                    text: buildContactCustomerText(data, enquiryReference),
                    tags: [
                        { name: "email_type", value: "customer_contact_confirmation" },
                        { name: "enquiry_reference", value: tagValue(enquiryReference) }
                    ]
                }
            ])
        });

        const resendData = await safeJson(resendResponse);

        if (!resendResponse.ok) {
            console.error("Resend rejected the contact emails", {
                status: resendResponse.status,
                response: resendData,
                enquiryReference
            });

            await updateSubmissionEmailStatus(
                env.DB,
                enquiryReference,
                "failed",
                JSON.stringify(resendData || {})
            );

            return jsonResponse(
                {
                    success: false,
                    message: "Your message could not be delivered right now. Please wait a moment and try again."
                },
                502,
                request,
                env
            );
        }

        await updateSubmissionEmailStatus(
            env.DB,
            enquiryReference,
            "sent",
            ""
        );

        return jsonResponse(
            {
                success: true,
                message: "Your message has been sent successfully.",
                reference: enquiryReference,
                customer: {
                    brandName,
                    email: customerEmail,
                    phone: phoneNumber
                }
            },
            200,
            request,
            env
        );
    } catch (error) {
        console.error("Contact submission failed", error);

        return jsonResponse(
            {
                success: false,
                message: "We could not send your message. Please check your connection and try again."
            },
            500,
            request,
            env
        );
    }
}

function validateContact(data) {
    const errors = [];
    const brandName = text(data.brandName);
    const phoneNumber = text(data.phoneNumber);
    const emailAddress = text(data.emailAddress || data.email);
    const message = text(data.message);
    const phoneDigits = phoneNumber.replace(/\D/g, "");

    if (brandName.length < 2 || brandName.length > 100) {
        errors.push("Please enter a valid brand name.");
    }

    if (!/^\+?[0-9\s()-]+$/.test(phoneNumber)) {
        errors.push("Phone number must contain only numbers and valid phone symbols.");
    } else if (phoneDigits.length < 10 || phoneDigits.length > 15) {
        errors.push("Please enter a valid phone number with 10 to 15 digits.");
    }

    if (!isValidEmail(emailAddress)) {
        errors.push("Please enter a valid email address.");
    }

    if (message.length < 10) {
        errors.push("Please provide a little more information about your enquiry.");
    } else if (message.length > 1500) {
        errors.push("Your message must not exceed 1,500 characters.");
    }

    return [...new Set(errors)];
}

function buildContactInternalEmail(data, reference) {
    const customerEmail = text(data.emailAddress || data.email);
    const phoneNumber = text(data.phoneNumber);
    const phoneLink = whatsappLink(phoneNumber);

    return emailShell(`
        <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">New contact enquiry</p>
        <h1 style="margin:0 0 14px;font:400 34px/1.15 Georgia,serif;color:#2e1c15;">A new message is waiting for your response.</h1>
        <p style="margin:0;color:#6d574b;font:400 15px/1.75 Arial,sans-serif;">${escapeHtml(text(data.brandName))} contacted Luxsome through the website contact page.</p>

        ${contactReferenceBlock(reference)}

        ${section("Contact details", [
            row("Brand name", data.brandName),
            row("Email", customerEmail),
            row("Phone", phoneNumber)
        ])}

        <div style="margin:28px 0 0;padding:22px 24px;background:#fff;border:1px solid #eadfd7;">
            <p style="margin:0 0 10px;font:600 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#8d654d;">Customer message</p>
            <p style="margin:0;white-space:pre-wrap;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">${escapeHtml(text(data.message))}</p>
        </div>

        <table role="presentation" cellspacing="0" cellpadding="0" style="margin:30px 0 4px;"><tr>
            <td style="padding-right:10px;"><a href="mailto:${encodeURIComponent(customerEmail)}?subject=${encodeURIComponent(`Re: Luxsome enquiry ${reference}`)}" style="display:inline-block;padding:13px 18px;background:#2e1c15;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.7px;">REPLY BY EMAIL</a></td>
            <td><a href="${phoneLink}" style="display:inline-block;padding:12px 18px;border:1px solid #2e1c15;color:#2e1c15;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.7px;">OPEN WHATSAPP</a></td>
        </tr></table>
    `, `New contact enquiry · ${reference}`);
}

function buildContactCustomerEmail(data, reference) {
    const brandName = escapeHtml(text(data.brandName));

    return emailShell(`
        <div style="text-align:center;padding:5px 0 2px;">
            <div style="width:54px;height:54px;margin:0 auto 22px;border:1px solid #a77b5f;border-radius:50%;font:400 28px/54px Georgia,serif;color:#7b513b;">✓</div>
            <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">Message received</p>
            <h1 style="margin:0 0 15px;font:400 36px/1.15 Georgia,serif;color:#2e1c15;">Thank you, ${brandName}.</h1>
            <p style="max-width:520px;margin:0 auto;color:#6d574b;font:400 15px/1.8 Arial,sans-serif;">Your enquiry has reached the Luxsome team. We will review your message and respond using the contact details you provided.</p>
        </div>

        ${contactReferenceBlock(reference)}

        <div style="margin:28px 0;padding:24px;background:#fff;border:1px solid #eadfd7;">
            <p style="margin:0 0 13px;font:600 11px Arial,sans-serif;letter-spacing:1.8px;text-transform:uppercase;color:#8d654d;">What happens next</p>
            <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>1.</strong> We review your question and identify the most helpful response.</p>
            <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>2.</strong> A member of our team replies within one business day.</p>
            <p style="margin:0;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>3.</strong> For a full packaging brief, you can also use our guided Start a Project form.</p>
        </div>

        <div style="text-align:center;margin-top:30px;">
            <a href="https://www.luxsomepackaging.com/start-project/" style="display:inline-block;padding:14px 22px;background:#2e1c15;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.8px;">START A PROJECT</a>
        </div>

        <p style="margin:30px 0 0;text-align:center;color:#806b60;font:italic 15px/1.7 Georgia,serif;">Packaging created to be remembered.</p>
    `, `We received your message · ${reference}`);
}

function buildContactInternalText(data, reference) {
    return [
        "LUXSOME PACKAGING — NEW CONTACT ENQUIRY",
        `Reference: ${reference}`,
        "",
        `Brand: ${text(data.brandName)}`,
        `Email: ${text(data.emailAddress || data.email)}`,
        `Phone: ${text(data.phoneNumber)}`,
        "",
        "Message:",
        text(data.message)
    ].join("\n");
}

function buildContactCustomerText(data, reference) {
    return [
        `Thank you, ${text(data.brandName)}.`,
        "",
        "We have received your message.",
        `Enquiry reference: ${reference}`,
        "",
        "A member of the Luxsome team will review your enquiry and reply within one business day.",
        "",
        "Luxsome Packaging",
        "hello@luxsomepackaging.com"
    ].join("\n");
}

function safeContactReference(value) {
    const candidate = text(value).toUpperCase();
    if (/^LC-\d{8}-\d{4}$/.test(candidate)) return candidate;

    const now = new Date();
    const date = [
        now.getUTCFullYear(),
        String(now.getUTCMonth() + 1).padStart(2, "0"),
        String(now.getUTCDate()).padStart(2, "0")
    ].join("");
    const random = crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000;
    return `LC-${date}-${random}`;
}

function contactReferenceBlock(reference) {
    return `<div style="margin:30px 0;padding:21px 24px;background:#2e1c15;text-align:center;">
        <p style="margin:0 0 7px;color:#d5c1b4;font:600 10px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">Enquiry reference</p>
        <p style="margin:0;color:#fff;font:400 23px/1.2 Georgia,serif;letter-spacing:1.5px;">${escapeHtml(reference)}</p>
    </div>`;
}

async function saveSubmission(db, submission) {
    const now = new Date().toISOString();

    await db.prepare(`
        INSERT INTO submissions (
            reference,
            submission_type,
            status,
            customer_name,
            brand_name,
            email,
            phone,
            summary,
            payload_json,
            email_status,
            email_error,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)
        ON CONFLICT(reference) DO UPDATE SET
            customer_name = excluded.customer_name,
            brand_name = excluded.brand_name,
            email = excluded.email,
            phone = excluded.phone,
            summary = excluded.summary,
            payload_json = excluded.payload_json,
            updated_at = excluded.updated_at
    `).bind(
        submission.reference,
        submission.submissionType,
        submission.status,
        submission.customerName || "",
        submission.brandName || "",
        submission.email || "",
        submission.phone || "",
        submission.summary || "",
        JSON.stringify(submission.payload || {}),
        now,
        now
    ).run();
}

/* ==========================================================
   PRODUCTION SCHEDULE TEMPLATE PLANNER
========================================================== */

function addProductionScheduleDays(
    dateString,
    amount
) {
    const match =
        /^(\d{4})-(\d{2})-(\d{2})$/
            .exec(
                String(dateString || "")
            );

    if (!match) {
        throw new Error(
            "Invalid production schedule date."
        );
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    const date =
        new Date(
            Date.UTC(
                year,
                month - 1,
                day
            )
        );

    /* Reject dates such as 2026-02-31. */
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw new Error(
            "Invalid production schedule date."
        );
    }

    date.setUTCDate(
        date.getUTCDate() +
        Number(amount || 0)
    );

    return date
        .toISOString()
        .slice(0, 10);
}


async function getProductionScheduleOrderContext(
    db,
    orderReference,
    orderItemId
) {
    const order =
        await db.prepare(`
            SELECT
                id,
                order_reference,
                customer_id,
                customer_name,
                brand_name,
                status,
                priority,
                production_deadline,
                expected_delivery_date
            FROM orders
            WHERE order_reference = ?
            LIMIT 1
        `)
            .bind(orderReference)
            .first();

    if (!order) {
        return {
            error: {
                status: 404,
                message: "Order not found."
            }
        };
    }

    const numericOrderItemId =
        Number(orderItemId);

    if (
        !Number.isInteger(
            numericOrderItemId
        ) ||
        numericOrderItemId <= 0
    ) {
        return {
            error: {
                status: 422,
                message:
                    "A valid order item is required."
            }
        };
    }

    const orderItem =
        await db.prepare(`
            SELECT
                id,
                order_id,
                item_order,
                description,
                details,
                quantity,
                unit_price,
                line_total,
                production_notes
            FROM order_items
            WHERE id = ?
              AND order_id = ?
            LIMIT 1
        `)
            .bind(
                numericOrderItemId,
                order.id
            )
            .first();

    if (!orderItem) {
        return {
            error: {
                status: 422,
                message:
                    "The selected order item does not belong to this order."
            }
        };
    }

    return {
        order,
        orderItem
    };
}


async function findProductionTemplateMatch(
    db,
    itemDescription
) {
    const description =
        text(itemDescription)
            .toLowerCase();

    if (!description) {
        return null;
    }

    return await db.prepare(`
        SELECT
            pt.id,
            pt.template_key,
            pt.name,
            pt.description,
            pt.product_category,
            pt.sort_order,

            rule.id AS rule_id,
            rule.match_type,
            rule.match_value,
            rule.priority AS rule_priority

        FROM production_task_templates pt

        INNER JOIN production_template_item_rules rule
            ON rule.template_id = pt.id

        WHERE pt.is_active = 1
          AND rule.is_active = 1
          AND (
                (
                    rule.match_type = 'exact'
                    AND lower(?) =
                        lower(rule.match_value)
                )
                OR
                (
                    rule.match_type = 'contains'
                    AND instr(
                        lower(?),
                        lower(rule.match_value)
                    ) > 0
                )
          )

        ORDER BY
            CASE
                WHEN rule.match_type = 'exact'
                    THEN 1
                ELSE 2
            END ASC,
            rule.priority DESC,
            pt.sort_order ASC,
            rule.id ASC

        LIMIT 1
    `)
        .bind(
            description,
            description
        )
        .first();
}


async function getProductionTemplateSteps(
    db,
    templateId
) {
    const result =
        await db.prepare(`
            SELECT
                id,
                template_id,
                step_key,
                task_name,
                task_type,
                description,
                default_duration_days,
                default_priority,
                default_assigned_to,
                dependency_step_id,
                sort_order,
                is_active
            FROM production_task_template_steps
            WHERE template_id = ?
              AND is_active = 1
            ORDER BY
                sort_order ASC,
                id ASC
        `)
            .bind(templateId)
            .all();

    return result.results || [];
}


async function getExistingOrderItemScheduleCount(
    db,
    orderId,
    orderItemId
) {
    const row =
        await db.prepare(`
            SELECT COUNT(*) AS total
            FROM production_schedule_tasks
            WHERE order_id = ?
              AND order_item_id = ?
        `)
            .bind(
                orderId,
                orderItemId
            )
            .first();

    return Number(
        row?.total || 0
    );
}


function buildProductionSchedulePlan(
    steps,
    startDate
) {
    if (!steps.length) {
        return [];
    }

    /* Validate the supplied start date before planning. */
    addProductionScheduleDays(
        startDate,
        0
    );

    const stepById =
        new Map(
            steps.map(
                step => [
                    Number(step.id),
                    step
                ]
            )
        );

    for (const step of steps) {
        if (
            step.dependency_step_id &&
            !stepById.has(
                Number(
                    step.dependency_step_id
                )
            )
        ) {
            throw new Error(
                `Template step "${step.task_name}" references an invalid dependency.`
            );
        }

        if (
            Number(
                step.dependency_step_id
            ) === Number(step.id)
        ) {
            throw new Error(
                `Template step "${step.task_name}" cannot depend on itself.`
            );
        }
    }

    const planByStepId =
        new Map();

    const unresolved =
        new Map(
            steps.map(
                step => [
                    Number(step.id),
                    step
                ]
            )
        );

    while (unresolved.size > 0) {
        let resolvedThisPass = 0;

        for (
            const [stepId, step]
            of unresolved
        ) {
            const dependencyStepId =
                step.dependency_step_id
                    ? Number(
                        step.dependency_step_id
                    )
                    : null;

            if (
                dependencyStepId &&
                !planByStepId.has(
                    dependencyStepId
                )
            ) {
                continue;
            }

            const duration =
                Math.max(
                    1,
                    Math.round(
                        Number(
                            step.default_duration_days ||
                            1
                        )
                    )
                );

            let plannedStartDate =
                startDate;

            if (dependencyStepId) {
                const dependencyPlan =
                    planByStepId.get(
                        dependencyStepId
                    );

                plannedStartDate =
                    addProductionScheduleDays(
                        dependencyPlan
                            .plannedEndDate,
                        1
                    );
            }

            const plannedEndDate =
                addProductionScheduleDays(
                    plannedStartDate,
                    duration - 1
                );

            planByStepId.set(
                stepId,
                {
                    templateStepId:
                        stepId,
                    dependencyTemplateStepId:
                        dependencyStepId,
                    stepKey:
                        step.step_key,
                    taskName:
                        step.task_name,
                    taskType:
                        step.task_type || null,
                    description:
                        step.description || null,
                    durationDays:
                        duration,
                    priority:
                        step.default_priority ||
                        "normal",
                    assignedTo:
                        step.default_assigned_to ||
                        null,
                    sortOrder:
                        Number(
                            step.sort_order || 0
                        ),
                    plannedStartDate,
                    plannedEndDate
                }
            );

            unresolved.delete(stepId);
            resolvedThisPass += 1;
        }

        if (resolvedThisPass === 0) {
            const problematicSteps =
                Array.from(
                    unresolved.values()
                )
                    .map(
                        step =>
                            step.task_name
                    )
                    .join(", ");

            throw new Error(
                `The production template contains a circular or unresolved dependency: ${problematicSteps}.`
            );
        }
    }

    return steps
        .map(
            step =>
                planByStepId.get(
                    Number(step.id)
                )
        )
        .filter(Boolean);
}


async function prepareProductionSchedulePlan(
    env,
    {
        orderReference,
        orderItemId,
        startDate,
        skipDefaultTemplateSeed = false
    }
) {
    if (!skipDefaultTemplateSeed) {
        await ensureLuxsomeDefaultProductionTemplates(env.DB);
    }

    const context =
        await getProductionScheduleOrderContext(
            env.DB,
            orderReference,
            orderItemId
        );

    if (context.error) {
        return {
            error: context.error
        };
    }

    const {
        order,
        orderItem
    } = context;

    const normalisedStartDate =
        normaliseScheduleDate(
            startDate
        );

    if (
        startDate &&
        !normalisedStartDate
    ) {
        return {
            error: {
                status: 422,
                message:
                    "Start date must use YYYY-MM-DD."
            }
        };
    }

    const finalStartDate =
        normalisedStartDate ||
        new Date()
            .toISOString()
            .slice(0, 10);

    /* Catch syntactically valid but impossible dates. */
    try {
        addProductionScheduleDays(
            finalStartDate,
            0
        );
    } catch (_) {
        return {
            error: {
                status: 422,
                message:
                    "Start date must be a valid calendar date using YYYY-MM-DD."
            }
        };
    }

    const template =
        await findProductionTemplateMatch(
            env.DB,
            orderItem.description
        );

    if (!template) {
        return {
            error: {
                status: 404,
                message:
                    `No active production template matches "${orderItem.description}".`
            }
        };
    }

    const steps =
        await getProductionTemplateSteps(
            env.DB,
            template.id
        );

    if (!steps.length) {
        return {
            error: {
                status: 409,
                message:
                    "The matched production template has no active steps."
            }
        };
    }

    let tasks;

    try {
        tasks =
            buildProductionSchedulePlan(
                steps,
                finalStartDate
            );
    } catch (error) {
        return {
            error: {
                status: 409,
                message:
                    error instanceof Error
                        ? error.message
                        : "The production schedule could not be calculated."
            }
        };
    }

    const existingTaskCount =
        await getExistingOrderItemScheduleCount(
            env.DB,
            order.id,
            orderItem.id
        );

    return {
        order,
        orderItem,
        template,
        steps,
        tasks,
        startDate: finalStartDate,
        existingTaskCount,
        alreadyScheduled:
            existingTaskCount > 0
    };
}


/* ==========================================================
   ADMIN — PRODUCTION SCHEDULE PREVIEW
========================================================== */

async function handleAdminProductionSchedulePreview(
    request,
    env,
    orderReference
) {
    const body =
        await request
            .json()
            .catch(() => ({}));

    const prepared =
        await prepareProductionSchedulePlan(
            env,
            {
                orderReference,
                orderItemId:
                    body.orderItemId,
                startDate:
                    body.startDate
            }
        );

    if (prepared.error) {
        return jsonResponse(
            {
                success: false,
                message:
                    prepared.error.message
            },
            prepared.error.status,
            request,
            env
        );
    }

    const {
        order,
        orderItem,
        template,
        tasks,
        startDate,
        alreadyScheduled,
        existingTaskCount
    } = prepared;

    return jsonResponse(
        {
            success: true,
            message:
                alreadyScheduled
                    ? "This order item already has a production schedule."
                    : "Production schedule preview ready.",
            alreadyScheduled,
            existingTaskCount,
            order: {
                id: order.id,
                orderReference:
                    order.order_reference,
                customerName:
                    order.customer_name,
                brandName:
                    order.brand_name,
                status:
                    order.status,
                priority:
                    order.priority,
                productionDeadline:
                    order.production_deadline,
                expectedDeliveryDate:
                    order.expected_delivery_date
            },
            orderItem: {
                id: orderItem.id,
                itemOrder:
                    orderItem.item_order,
                description:
                    orderItem.description,
                details:
                    orderItem.details,
                quantity:
                    Number(
                        orderItem.quantity || 0
                    )
            },
            template: {
                id: template.id,
                templateKey:
                    template.template_key,
                name:
                    template.name,
                description:
                    template.description,
                productCategory:
                    template.product_category,
                matchedBy: {
                    ruleId:
                        template.rule_id,
                    type:
                        template.match_type,
                    value:
                        template.match_value,
                    priority:
                        Number(
                            template.rule_priority || 0
                        )
                }
            },
            startDate,
            taskCount:
                tasks.length,
            tasks:
                tasks.map(
                    task => ({
                        templateStepId:
                            task.templateStepId,
                        dependencyTemplateStepId:
                            task.dependencyTemplateStepId,
                        taskKey:
                            task.stepKey,
                        taskName:
                            task.taskName,
                        taskType:
                            task.taskType,
                        description:
                            task.description,
                        durationDays:
                            task.durationDays,
                        priority:
                            task.priority,
                        assignedTo:
                            task.assignedTo,
                        sortOrder:
                            task.sortOrder,
                        plannedStartDate:
                            task.plannedStartDate,
                        plannedEndDate:
                            task.plannedEndDate
                    })
                )
        },
        200,
        request,
        env
    );
}


/* ==========================================================
   ADMIN — GENERATE PRODUCTION SCHEDULE
========================================================== */

async function handleAdminGenerateProductionSchedule(
    request,
    env,
    orderReference
) {
    const body =
        await request
            .json()
            .catch(() => ({}));

    const prepared =
        await prepareProductionSchedulePlan(
            env,
            {
                orderReference,
                orderItemId:
                    body.orderItemId,
                startDate:
                    body.startDate
            }
        );

    if (prepared.error) {
        return jsonResponse(
            {
                success: false,
                message:
                    prepared.error.message
            },
            prepared.error.status,
            request,
            env
        );
    }

    const {
        order,
        orderItem,
        template,
        tasks,
        startDate,
        alreadyScheduled,
        existingTaskCount
    } = prepared;

    if (
        alreadyScheduled &&
        body.force !== true
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This order item already has production tasks.",
                alreadyScheduled: true,
                existingTaskCount
            },
            409,
            request,
            env
        );
    }

    const now =
        new Date()
            .toISOString();

    const taskIdByTemplateStepId =
        new Map();

    const generatedTasks = [];

    /* First pass: create tasks without dependencies. */
    for (const task of tasks) {
        const result =
            await env.DB.prepare(`
                INSERT INTO production_schedule_tasks (
                    order_id,
                    order_item_id,
                    task_key,
                    task_name,
                    task_type,
                    status,
                    priority,
                    assigned_to,
                    planned_start_date,
                    planned_end_date,
                    actual_start_date,
                    actual_end_date,
                    progress,
                    dependency_task_id,
                    sort_order,
                    notes,
                    created_at,
                    updated_at
                )
                VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
            `)
                .bind(
                    order.id,
                    orderItem.id,
                    task.stepKey || null,
                    task.taskName,
                    task.taskType || null,
                    "not_started",
                    task.priority ||
                        "normal",
                    task.assignedTo || null,
                    task.plannedStartDate,
                    task.plannedEndDate,
                    null,
                    null,
                    0,
                    null,
                    task.sortOrder,
                    task.description || null,
                    now,
                    now
                )
                .run();

        const taskId =
            Number(
                result.meta
                    ?.last_row_id
            );

        if (!taskId) {
            throw new Error(
                `Could not create production task "${task.taskName}".`
            );
        }

        taskIdByTemplateStepId.set(
            Number(
                task.templateStepId
            ),
            taskId
        );

        generatedTasks.push({
            id: taskId,
            templateStepId:
                task.templateStepId,
            taskKey:
                task.stepKey,
            taskName:
                task.taskName,
            taskType:
                task.taskType,
            priority:
                task.priority,
            assignedTo:
                task.assignedTo,
            plannedStartDate:
                task.plannedStartDate,
            plannedEndDate:
                task.plannedEndDate,
            durationDays:
                task.durationDays,
            dependencyTaskId:
                null,
            sortOrder:
                task.sortOrder
        });
    }

    /* Second pass: translate template dependencies. */
    for (const task of tasks) {
        if (
            !task.dependencyTemplateStepId
        ) {
            continue;
        }

        const generatedTaskId =
            taskIdByTemplateStepId.get(
                Number(
                    task.templateStepId
                )
            );

        const generatedDependencyId =
            taskIdByTemplateStepId.get(
                Number(
                    task.dependencyTemplateStepId
                )
            );

        if (
            !generatedTaskId ||
            !generatedDependencyId
        ) {
            throw new Error(
                `Could not resolve the dependency for "${task.taskName}".`
            );
        }

        await env.DB.prepare(`
            UPDATE production_schedule_tasks
            SET
                dependency_task_id = ?,
                updated_at = ?
            WHERE id = ?
              AND order_id = ?
        `)
            .bind(
                generatedDependencyId,
                now,
                generatedTaskId,
                order.id
            )
            .run();

        const generated =
            generatedTasks.find(
                item =>
                    Number(item.id) ===
                    Number(
                        generatedTaskId
                    )
            );

        if (generated) {
            generated.dependencyTaskId =
                generatedDependencyId;
        }
    }

    await recordOrderActivity(
        env.DB,
        {
            orderId:
                order.id,
            activityType:
                "production_schedule_generated",
            title:
                "Production schedule generated",
            details:
                `${generatedTasks.length} production tasks were generated for ${orderItem.description} using the ${template.name} template.`,
            createdAt:
                now
        }
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Production schedule generated.",
            order: {
                id: order.id,
                orderReference:
                    order.order_reference,
                customerName:
                    order.customer_name,
                brandName:
                    order.brand_name
            },
            orderItem: {
                id: orderItem.id,
                itemOrder:
                    orderItem.item_order,
                description:
                    orderItem.description,
                quantity:
                    Number(
                        orderItem.quantity || 0
                    )
            },
            template: {
                id: template.id,
                templateKey:
                    template.template_key,
                name:
                    template.name,
                productCategory:
                    template.product_category,
                matchedBy: {
                    ruleId:
                        template.rule_id,
                    type:
                        template.match_type,
                    value:
                        template.match_value,
                    priority:
                        Number(
                            template.rule_priority || 0
                        )
                }
            },
            startDate,
            taskCount:
                generatedTasks.length,
            tasks:
                generatedTasks
        },
        201,
        request,
        env
    );
}

/* ==========================================================
   FULL-ORDER PRODUCTION SCHEDULE
========================================================== */

async function getProductionOrderForFullSchedule(db, orderReference) {
    return await db.prepare(`
        SELECT
            id,
            order_reference,
            customer_id,
            customer_name,
            brand_name,
            status,
            priority,
            production_deadline,
            expected_delivery_date
        FROM orders
        WHERE order_reference = ?
        LIMIT 1
    `).bind(orderReference).first();
}

async function getProductionOrderItemsForFullSchedule(db, orderId) {
    const result = await db.prepare(`
        SELECT
            id,
            order_id,
            item_order,
            description,
            details,
            quantity,
            unit_price,
            line_total,
            production_notes
        FROM order_items
        WHERE order_id = ?
        ORDER BY item_order ASC, id ASC
    `).bind(orderId).all();

    return result.results || [];
}

function serialiseProductionPlanTemplate(template) {
    if (!template) return null;

    return {
        id: template.id,
        templateKey: template.template_key,
        name: template.name,
        description: template.description,
        productCategory: template.product_category,
        matchedBy: {
            ruleId: template.rule_id,
            type: template.match_type,
            value: template.match_value,
            priority: Number(template.rule_priority || 0)
        }
    };
}

function serialiseProductionPlanTasks(tasks) {
    return (tasks || []).map(task => ({
        templateStepId: task.templateStepId,
        dependencyTemplateStepId: task.dependencyTemplateStepId,
        taskKey: task.stepKey,
        taskName: task.taskName,
        taskType: task.taskType,
        description: task.description,
        durationDays: task.durationDays,
        priority: task.priority,
        assignedTo: task.assignedTo,
        sortOrder: task.sortOrder,
        plannedStartDate: task.plannedStartDate,
        plannedEndDate: task.plannedEndDate
    }));
}

async function prepareFullProductionSchedulePlan(
    env,
    { orderReference, startDate }
) {
    await ensureLuxsomeDefaultProductionTemplates(env.DB);

    const order = await getProductionOrderForFullSchedule(
        env.DB,
        orderReference
    );

    if (!order) {
        return {
            error: {
                status: 404,
                message: "Order not found."
            }
        };
    }

    const normalisedStartDate = normaliseScheduleDate(startDate);

    if (startDate && !normalisedStartDate) {
        return {
            error: {
                status: 422,
                message: "Start date must use YYYY-MM-DD."
            }
        };
    }

    const finalStartDate =
        normalisedStartDate ||
        new Date().toISOString().slice(0, 10);

    try {
        addProductionScheduleDays(finalStartDate, 0);
    } catch (_) {
        return {
            error: {
                status: 422,
                message:
                    "Start date must be a valid calendar date using YYYY-MM-DD."
            }
        };
    }

    const orderItems = await getProductionOrderItemsForFullSchedule(
        env.DB,
        order.id
    );

    if (!orderItems.length) {
        return {
            error: {
                status: 409,
                message: "This order has no items to schedule."
            }
        };
    }

    const itemPlans = [];

    for (const orderItem of orderItems) {
        const prepared = await prepareProductionSchedulePlan(env, {
            orderReference,
            orderItemId: orderItem.id,
            startDate: finalStartDate,
            skipDefaultTemplateSeed: true
        });

        if (prepared.error) {
            const noTemplate =
                prepared.error.status === 404 &&
                String(prepared.error.message || "").startsWith(
                    "No active production template matches"
                );

            itemPlans.push({
                status: noTemplate ? "no_template" : "error",
                orderItem,
                template: null,
                tasks: [],
                existingTaskCount: 0,
                message: prepared.error.message
            });
            continue;
        }

        itemPlans.push({
            status: prepared.alreadyScheduled
                ? "already_scheduled"
                : "ready",
            orderItem: prepared.orderItem,
            template: prepared.template,
            tasks: prepared.tasks,
            existingTaskCount: prepared.existingTaskCount,
            message: prepared.alreadyScheduled
                ? "A production schedule already exists for this item."
                : "Ready to generate."
        });
    }

    const readyItems = itemPlans.filter(item => item.status === "ready");
    const alreadyScheduledItems = itemPlans.filter(
        item => item.status === "already_scheduled"
    );
    const noTemplateItems = itemPlans.filter(
        item => item.status === "no_template"
    );
    const errorItems = itemPlans.filter(item => item.status === "error");

    return {
        order,
        startDate: finalStartDate,
        items: itemPlans,
        itemCount: itemPlans.length,
        eligibleItemCount: readyItems.length,
        eligibleTaskCount: readyItems.reduce(
            (total, item) => total + item.tasks.length,
            0
        ),
        alreadyScheduledItemCount: alreadyScheduledItems.length,
        noTemplateItemCount: noTemplateItems.length,
        errorItemCount: errorItems.length
    };
}

function serialiseFullProductionScheduleItem(item) {
    const orderItem = item.orderItem;

    return {
        status: item.status,
        message: item.message,
        orderItem: {
            id: orderItem.id,
            itemOrder: orderItem.item_order,
            description: orderItem.description,
            details: orderItem.details,
            quantity: Number(orderItem.quantity || 0)
        },
        template: serialiseProductionPlanTemplate(item.template),
        existingTaskCount: Number(item.existingTaskCount || 0),
        taskCount: item.tasks.length,
        tasks: serialiseProductionPlanTasks(item.tasks)
    };
}

async function handleAdminFullProductionSchedulePreview(
    request,
    env,
    orderReference
) {
    const body = await request.json().catch(() => ({}));

    const prepared = await prepareFullProductionSchedulePlan(env, {
        orderReference,
        startDate: body.startDate
    });

    if (prepared.error) {
        return jsonResponse(
            {
                success: false,
                message: prepared.error.message
            },
            prepared.error.status,
            request,
            env
        );
    }

    const order = prepared.order;

    return jsonResponse(
        {
            success: true,
            message: prepared.eligibleItemCount
                ? "Full production schedule preview ready."
                : "No unscheduled order items are currently ready for automatic generation.",
            order: {
                id: order.id,
                orderReference: order.order_reference,
                customerName: order.customer_name,
                brandName: order.brand_name,
                status: order.status,
                priority: order.priority,
                productionDeadline: order.production_deadline,
                expectedDeliveryDate: order.expected_delivery_date
            },
            startDate: prepared.startDate,
            itemCount: prepared.itemCount,
            eligibleItemCount: prepared.eligibleItemCount,
            eligibleTaskCount: prepared.eligibleTaskCount,
            alreadyScheduledItemCount: prepared.alreadyScheduledItemCount,
            noTemplateItemCount: prepared.noTemplateItemCount,
            errorItemCount: prepared.errorItemCount,
            items: prepared.items.map(serialiseFullProductionScheduleItem)
        },
        200,
        request,
        env
    );
}

async function generatePreparedProductionScheduleRows(
    env,
    prepared,
    now = new Date().toISOString()
) {
    const { order, orderItem, tasks } = prepared;
    const taskIdByTemplateStepId = new Map();
    const generatedTasks = [];

    for (const task of tasks) {
        const result = await env.DB.prepare(`
            INSERT INTO production_schedule_tasks (
                order_id,
                order_item_id,
                task_key,
                task_name,
                task_type,
                status,
                priority,
                assigned_to,
                planned_start_date,
                planned_end_date,
                actual_start_date,
                actual_end_date,
                progress,
                dependency_task_id,
                sort_order,
                notes,
                created_at,
                updated_at
            )
            VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
        `).bind(
            order.id,
            orderItem.id,
            task.stepKey || null,
            task.taskName,
            task.taskType || null,
            "not_started",
            task.priority || "normal",
            task.assignedTo || null,
            task.plannedStartDate,
            task.plannedEndDate,
            null,
            null,
            0,
            null,
            task.sortOrder,
            task.description || null,
            now,
            now
        ).run();

        const taskId = Number(result.meta?.last_row_id);

        if (!taskId) {
            throw new Error(
                `Could not create production task "${task.taskName}".`
            );
        }

        taskIdByTemplateStepId.set(
            Number(task.templateStepId),
            taskId
        );

        generatedTasks.push({
            id: taskId,
            templateStepId: task.templateStepId,
            taskKey: task.stepKey,
            taskName: task.taskName,
            taskType: task.taskType,
            priority: task.priority,
            assignedTo: task.assignedTo,
            plannedStartDate: task.plannedStartDate,
            plannedEndDate: task.plannedEndDate,
            durationDays: task.durationDays,
            dependencyTaskId: null,
            sortOrder: task.sortOrder
        });
    }

    for (const task of tasks) {
        if (!task.dependencyTemplateStepId) continue;

        const generatedTaskId = taskIdByTemplateStepId.get(
            Number(task.templateStepId)
        );
        const generatedDependencyId = taskIdByTemplateStepId.get(
            Number(task.dependencyTemplateStepId)
        );

        if (!generatedTaskId || !generatedDependencyId) {
            throw new Error(
                `Could not resolve the dependency for "${task.taskName}".`
            );
        }

        await env.DB.prepare(`
            UPDATE production_schedule_tasks
            SET
                dependency_task_id = ?,
                updated_at = ?
            WHERE id = ?
              AND order_id = ?
        `).bind(
            generatedDependencyId,
            now,
            generatedTaskId,
            order.id
        ).run();

        const generated = generatedTasks.find(
            item => Number(item.id) === Number(generatedTaskId)
        );

        if (generated) {
            generated.dependencyTaskId = generatedDependencyId;
        }
    }

    return generatedTasks;
}

async function handleAdminGenerateFullProductionSchedule(
    request,
    env,
    orderReference
) {
    const body = await request.json().catch(() => ({}));

    const prepared = await prepareFullProductionSchedulePlan(env, {
        orderReference,
        startDate: body.startDate
    });

    if (prepared.error) {
        return jsonResponse(
            {
                success: false,
                message: prepared.error.message
            },
            prepared.error.status,
            request,
            env
        );
    }

    const readyItems = prepared.items.filter(
        item => item.status === "ready"
    );

    if (!readyItems.length) {
        return jsonResponse(
            {
                success: false,
                message:
                    "There are no unscheduled order items with matching production templates to generate.",
                eligibleItemCount: 0,
                alreadyScheduledItemCount:
                    prepared.alreadyScheduledItemCount,
                noTemplateItemCount: prepared.noTemplateItemCount,
                errorItemCount: prepared.errorItemCount
            },
            409,
            request,
            env
        );
    }

    const now = new Date().toISOString();
    const generatedItems = [];
    const failedItems = [];
    let totalTaskCount = 0;

    for (const item of readyItems) {
        try {
            const latestExistingCount =
                await getExistingOrderItemScheduleCount(
                    env.DB,
                    prepared.order.id,
                    item.orderItem.id
                );

            if (latestExistingCount > 0) {
                failedItems.push({
                    orderItemId: item.orderItem.id,
                    description: item.orderItem.description,
                    reason:
                        "A production schedule was created before this request finished."
                });
                continue;
            }

            const generatedTasks =
                await generatePreparedProductionScheduleRows(
                    env,
                    {
                        order: prepared.order,
                        orderItem: item.orderItem,
                        tasks: item.tasks
                    },
                    now
                );

            totalTaskCount += generatedTasks.length;

            generatedItems.push({
                orderItemId: item.orderItem.id,
                description: item.orderItem.description,
                template: serialiseProductionPlanTemplate(item.template),
                taskCount: generatedTasks.length,
                tasks: generatedTasks
            });
        } catch (error) {
            console.error(
                "Full production schedule item generation failed",
                {
                    orderReference,
                    orderItemId: item.orderItem.id,
                    error
                }
            );

            failedItems.push({
                orderItemId: item.orderItem.id,
                description: item.orderItem.description,
                reason: error instanceof Error
                    ? error.message
                    : "The item schedule could not be generated."
            });
        }
    }

    if (!generatedItems.length) {
        return jsonResponse(
            {
                success: false,
                message: "No production schedules were generated.",
                failedItems
            },
            409,
            request,
            env
        );
    }

    await recordOrderActivity(
        env.DB,
        {
            orderId: prepared.order.id,
            activityType: "production_full_schedule_generated",
            title: "Full production schedule generated",
            details:
                `${totalTaskCount} production tasks were generated across ${generatedItems.length} order item${generatedItems.length === 1 ? "" : "s"}.`,
            createdAt: now
        }
    );

    return jsonResponse(
        {
            success: true,
            message: failedItems.length
                ? "Production schedules were generated for the eligible order items, but one or more items could not be completed."
                : "Full production schedule generated.",
            partial: failedItems.length > 0,
            order: {
                id: prepared.order.id,
                orderReference: prepared.order.order_reference,
                customerName: prepared.order.customer_name,
                brandName: prepared.order.brand_name
            },
            startDate: prepared.startDate,
            generatedItemCount: generatedItems.length,
            taskCount: totalTaskCount,
            generatedItems,
            failedItems,
            skipped: {
                alreadyScheduledItemCount:
                    prepared.alreadyScheduledItemCount,
                noTemplateItemCount: prepared.noTemplateItemCount,
                errorItemCount: prepared.errorItemCount
            }
        },
        201,
        request,
        env
    );
}


async function updateSubmissionEmailStatus(
    db,
    reference,
    emailStatus,
    emailError = ""
) {
    await db.prepare(`
        UPDATE submissions
        SET email_status = ?, email_error = ?, updated_at = ?
        WHERE reference = ?
    `).bind(
        emailStatus,
        emailError.slice(0, 2000),
        new Date().toISOString(),
        reference
    ).run();
}


/* ==========================================================
   INVENTORY V1
========================================================== */

const INVENTORY_MOVEMENT_TYPES = new Set([
    "stock_in",
    "stock_out",
    "adjustment_in",
    "adjustment_out",
    "production_usage",
    "return_to_stock"
]);

const INVENTORY_RESERVATION_STATUSES = new Set([
    "active",
    "partially_consumed",
    "consumed",
    "released"
]);

function inventoryNumber(value, fallback = 0) {
    const number = Number(value);

    return Number.isFinite(number)
        ? number
        : fallback;
}

function inventoryStatus(item) {
    const onHand =
        inventoryNumber(item.quantity_on_hand);

    const reserved =
        inventoryNumber(item.quantity_reserved);

    const available =
        onHand - reserved;

    const reorderLevel =
        inventoryNumber(item.reorder_level);

    if (available <= 0) {
        return "out_of_stock";
    }

    if (available <= reorderLevel) {
        return "low_stock";
    }

    return "in_stock";
}

function inventoryItemPayload(row) {
    const quantityOnHand =
        inventoryNumber(row.quantity_on_hand);

    const quantityReserved =
        inventoryNumber(row.quantity_reserved);

    const available =
        quantityOnHand - quantityReserved;

    const unitCost =
        inventoryNumber(row.unit_cost);

    return {
        id: Number(row.id),
        sku: text(row.sku),
        name: text(row.name),
        description: text(row.description),
        categoryId:
            row.category_id === null
                ? null
                : Number(row.category_id),
        categoryName: text(row.category_name),
        unit: text(row.unit),
        quantityOnHand,
        quantityReserved,
        quantityAvailable: available,
        reorderLevel:
            inventoryNumber(row.reorder_level),
        unitCost,
        stockValue:
            Math.round(
                quantityOnHand *
                unitCost *
                100
            ) / 100,
        supplierName: text(row.supplier_name),
        storageLocation:
            text(row.storage_location),
        status: inventoryStatus(row),
        isActive:
            Number(row.is_active || 0) === 1,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

async function getInventoryItemOrNull(
    db,
    itemId
) {
    return await db.prepare(`
        SELECT
            item.*,
            category.name AS category_name
        FROM inventory_items item
        LEFT JOIN inventory_categories category
            ON category.id = item.category_id
        WHERE item.id = ?
        LIMIT 1
    `).bind(itemId).first();
}

async function handleAdminInventoryOverview(
    request,
    env
) {
    const items = await env.DB.prepare(`
        SELECT
            item.*,
            category.name AS category_name
        FROM inventory_items item
        LEFT JOIN inventory_categories category
            ON category.id = item.category_id
        WHERE item.is_active = 1
        ORDER BY item.name ASC
    `).all();

    const mapped =
        (items.results || [])
            .map(inventoryItemPayload);

    const lowStock =
        mapped.filter(
            item =>
                item.status === "low_stock"
        );

    const outOfStock =
        mapped.filter(
            item =>
                item.status === "out_of_stock"
        );

    const totalReserved =
        mapped.reduce(
            (total, item) =>
                total +
                item.quantityReserved,
            0
        );

    const totalStockValue =
        mapped.reduce(
            (total, item) =>
                total +
                item.stockValue,
            0
        );

    const recentMovements =
        await env.DB.prepare(`
            SELECT
                movement.*,
                item.name AS item_name,
                item.sku AS item_sku,
                item.unit AS item_unit
            FROM inventory_movements movement
            INNER JOIN inventory_items item
                ON item.id =
                    movement.inventory_item_id
            ORDER BY movement.created_at DESC,
                     movement.id DESC
            LIMIT 12
        `).all();

    return jsonResponse(
        {
            success: true,
            overview: {
                totalItems: mapped.length,
                lowStockCount:
                    lowStock.length,
                outOfStockCount:
                    outOfStock.length,
                totalReserved,
                totalStockValue:
                    Math.round(
                        totalStockValue * 100
                    ) / 100,
                lowStockItems: lowStock,
                outOfStockItems: outOfStock,
                recentMovements:
                    recentMovements.results || []
            }
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryCategoryList(
    request,
    env
) {
    const result = await env.DB.prepare(`
        SELECT *
        FROM inventory_categories
        WHERE is_active = 1
        ORDER BY sort_order ASC, name ASC
    `).all();

    return jsonResponse(
        {
            success: true,
            categories:
                result.results || []
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryItemList(
    request,
    env,
    url
) {
    const search =
        text(
            url.searchParams.get("search")
        );

    const category =
        text(
            url.searchParams.get("category")
        );

    const status =
        text(
            url.searchParams.get("status")
        ).toLowerCase();

    const params = [];
    const where = [
        "item.is_active = 1"
    ];

    if (search) {
        where.push(`
            (
                lower(item.name)
                    LIKE lower(?)
                OR lower(item.sku)
                    LIKE lower(?)
                OR lower(item.description)
                    LIKE lower(?)
            )
        `);

        const pattern = `%${search}%`;
        params.push(
            pattern,
            pattern,
            pattern
        );
    }

    if (category) {
        where.push(
            "lower(category.slug) = lower(?)"
        );
        params.push(category);
    }

    const result = await env.DB.prepare(`
        SELECT
            item.*,
            category.name AS category_name
        FROM inventory_items item
        LEFT JOIN inventory_categories category
            ON category.id = item.category_id
        WHERE ${where.join(" AND ")}
        ORDER BY item.name ASC
    `).bind(...params).all();

    let items =
        (result.results || [])
            .map(inventoryItemPayload);

    if (
        [
            "in_stock",
            "low_stock",
            "out_of_stock"
        ].includes(status)
    ) {
        items = items.filter(
            item => item.status === status
        );
    }

    return jsonResponse(
        {
            success: true,
            items
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryItemCreate(
    request,
    env
) {
    const body =
        await request.json()
            .catch(() => ({}));

    const sku =
        text(body.sku).toUpperCase();

    const name =
        text(body.name);

    const unit =
        text(body.unit);

    if (!sku || !name || !unit) {
        return jsonResponse(
            {
                success: false,
                message:
                    "SKU, item name and unit are required."
            },
            422,
            request,
            env
        );
    }

    const quantityOnHand =
        Math.max(
            0,
            inventoryNumber(
                body.quantityOnHand
            )
        );

    const reorderLevel =
        Math.max(
            0,
            inventoryNumber(
                body.reorderLevel
            )
        );

    const unitCost =
        Math.max(
            0,
            inventoryNumber(
                body.unitCost
            )
        );

    const categoryId =
        body.categoryId
            ? Number(body.categoryId)
            : null;

    if (
        categoryId !== null &&
        !Number.isInteger(categoryId)
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Invalid inventory category."
            },
            422,
            request,
            env
        );
    }

    const existing =
        await env.DB.prepare(`
            SELECT id
            FROM inventory_items
            WHERE upper(sku) = upper(?)
            LIMIT 1
        `).bind(sku).first();

    if (existing) {
        return jsonResponse(
            {
                success: false,
                message:
                    "An inventory item with this SKU already exists."
            },
            409,
            request,
            env
        );
    }

    const now =
        new Date().toISOString();

    const result =
        await env.DB.prepare(`
            INSERT INTO inventory_items (
                sku,
                name,
                description,
                category_id,
                unit,
                quantity_on_hand,
                quantity_reserved,
                reorder_level,
                unit_cost,
                supplier_name,
                storage_location,
                is_active,
                created_at,
                updated_at
            )
            VALUES (
                ?, ?, ?, ?, ?,
                ?, 0, ?, ?, ?, ?,
                1, ?, ?
            )
        `).bind(
            sku,
            name,
            text(body.description) || null,
            categoryId,
            unit,
            quantityOnHand,
            reorderLevel,
            unitCost,
            text(body.supplierName) || null,
            text(body.storageLocation) || null,
            now,
            now
        ).run();

    const itemId =
        Number(
            result.meta?.last_row_id || 0
        );

    if (!itemId) {
        throw new Error(
            "Inventory item could not be created."
        );
    }

    if (quantityOnHand > 0) {
        await env.DB.prepare(`
            INSERT INTO inventory_movements (
                inventory_item_id,
                movement_type,
                quantity,
                quantity_before,
                quantity_after,
                reference,
                reason,
                notes,
                created_at
            )
            VALUES (
                ?, 'stock_in', ?,
                0, ?, ?,
                'Opening balance',
                ?, ?
            )
        `).bind(
            itemId,
            quantityOnHand,
            quantityOnHand,
            `OPENING-${itemId}`,
            "Opening inventory balance",
            now
        ).run();
    }

    const item =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    await maybeSendInventoryThresholdAlert(
        env,
        item
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Inventory item created.",
            item:
                inventoryItemPayload(item)
        },
        201,
        request,
        env
    );
}

async function handleAdminInventoryItemDetail(
    request,
    env,
    itemId
) {
    const item =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    if (!item) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory item not found."
            },
            404,
            request,
            env
        );
    }

    const movements =
        await env.DB.prepare(`
            SELECT *
            FROM inventory_movements
            WHERE inventory_item_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 50
        `).bind(itemId).all();

    const reservations =
        await env.DB.prepare(`
            SELECT *
            FROM inventory_reservations
            WHERE inventory_item_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 50
        `).bind(itemId).all();

    return jsonResponse(
        {
            success: true,
            item:
                inventoryItemPayload(item),
            movements:
                movements.results || [],
            reservations:
                reservations.results || []
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryItemUpdate(
    request,
    env,
    itemId
) {
    const existing =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory item not found."
            },
            404,
            request,
            env
        );
    }

    const body =
        await request.json()
            .catch(() => ({}));

    const now =
        new Date().toISOString();

    const name =
        body.name !== undefined
            ? text(body.name)
            : existing.name;

    const description =
        body.description !== undefined
            ? text(body.description) || null
            : existing.description;

    const categoryId =
        body.categoryId !== undefined
            ? (
                body.categoryId
                    ? Number(body.categoryId)
                    : null
            )
            : existing.category_id;

    const unit =
        body.unit !== undefined
            ? text(body.unit)
            : existing.unit;

    const reorderLevel =
        body.reorderLevel !== undefined
            ? Math.max(
                0,
                inventoryNumber(
                    body.reorderLevel
                )
            )
            : inventoryNumber(
                existing.reorder_level
            );

    const unitCost =
        body.unitCost !== undefined
            ? Math.max(
                0,
                inventoryNumber(
                    body.unitCost
                )
            )
            : inventoryNumber(
                existing.unit_cost
            );

    const supplierName =
        body.supplierName !== undefined
            ? text(body.supplierName) || null
            : existing.supplier_name;

    const storageLocation =
        body.storageLocation !== undefined
            ? text(body.storageLocation) || null
            : existing.storage_location;

    const isActive =
        body.isActive !== undefined
            ? body.isActive ? 1 : 0
            : Number(existing.is_active || 0);

    if (!name || !unit) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Item name and unit are required."
            },
            422,
            request,
            env
        );
    }

    await env.DB.prepare(`
        UPDATE inventory_items
        SET
            name = ?,
            description = ?,
            category_id = ?,
            unit = ?,
            reorder_level = ?,
            unit_cost = ?,
            supplier_name = ?,
            storage_location = ?,
            is_active = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        name,
        description,
        categoryId,
        unit,
        reorderLevel,
        unitCost,
        supplierName,
        storageLocation,
        isActive,
        now,
        itemId
    ).run();

    const updated =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    await maybeSendInventoryThresholdAlert(
        env,
        updated
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Inventory item updated.",
            item:
                inventoryItemPayload(updated)
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryMovementCreate(
    request,
    env,
    itemId
) {
    const existing =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    if (!existing) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory item not found."
            },
            404,
            request,
            env
        );
    }

    const body =
        await request.json()
            .catch(() => ({}));

    const movementType =
        text(
            body.movementType
        ).toLowerCase();

    if (
        !INVENTORY_MOVEMENT_TYPES.has(
            movementType
        )
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Please select a valid inventory movement type."
            },
            422,
            request,
            env
        );
    }

    const quantity =
        inventoryNumber(
            body.quantity
        );

    if (!(quantity > 0)) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Movement quantity must be greater than zero."
            },
            422,
            request,
            env
        );
    }

    const increaseTypes =
        new Set([
            "stock_in",
            "adjustment_in",
            "return_to_stock"
        ]);

    const before =
        inventoryNumber(
            existing.quantity_on_hand
        );

    const after =
        increaseTypes.has(movementType)
            ? before + quantity
            : before - quantity;

    if (after < 0) {
        return jsonResponse(
            {
                success: false,
                message:
                    "This movement would make physical stock negative."
            },
            409,
            request,
            env
        );
    }

    const now =
        new Date().toISOString();

    await env.DB.prepare(`
        UPDATE inventory_items
        SET
            quantity_on_hand = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        after,
        now,
        itemId
    ).run();

    await env.DB.prepare(`
        INSERT INTO inventory_movements (
            inventory_item_id,
            movement_type,
            quantity,
            quantity_before,
            quantity_after,
            order_reference,
            order_item_id,
            production_task_id,
            reference,
            reason,
            notes,
            created_at
        )
        VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?
        )
    `).bind(
        itemId,
        movementType,
        quantity,
        before,
        after,
        text(body.orderReference) || null,
        body.orderItemId
            ? Number(body.orderItemId)
            : null,
        body.productionTaskId
            ? Number(body.productionTaskId)
            : null,
        text(body.reference) || null,
        text(body.reason) || null,
        text(body.notes) || null,
        now
    ).run();

    const updated =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    await maybeSendInventoryThresholdAlert(
        env,
        updated
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Inventory movement recorded.",
            item:
                inventoryItemPayload(updated)
        },
        201,
        request,
        env
    );
}

async function handleAdminInventoryMovementList(
    request,
    env,
    url
) {
    const itemId =
        Number(
            url.searchParams.get(
                "item_id"
            ) || 0
        );

    const limit =
        Math.min(
            200,
            Math.max(
                1,
                Number(
                    url.searchParams.get(
                        "limit"
                    ) || 50
                )
            )
        );

    const where = [];
    const params = [];

    if (
        Number.isInteger(itemId) &&
        itemId > 0
    ) {
        where.push(
            "movement.inventory_item_id = ?"
        );
        params.push(itemId);
    }

    const result =
        await env.DB.prepare(`
            SELECT
                movement.*,
                item.name AS item_name,
                item.sku AS item_sku,
                item.unit AS item_unit
            FROM inventory_movements movement
            INNER JOIN inventory_items item
                ON item.id =
                    movement.inventory_item_id
            ${
                where.length
                    ? `WHERE ${where.join(" AND ")}`
                    : ""
            }
            ORDER BY
                movement.created_at DESC,
                movement.id DESC
            LIMIT ${limit}
        `).bind(...params).all();

    return jsonResponse(
        {
            success: true,
            movements:
                result.results || []
        },
        200,
        request,
        env
    );
}

async function handleAdminInventoryReservationCreate(
    request,
    env
) {
    const body =
        await request.json()
            .catch(() => ({}));

    const itemId =
        Number(body.inventoryItemId);

    const quantity =
        inventoryNumber(
            body.quantity
        );

    const orderReference =
        text(body.orderReference);

    if (
        !Number.isInteger(itemId) ||
        itemId < 1 ||
        !(quantity > 0) ||
        !orderReference
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory item, order reference and reservation quantity are required."
            },
            422,
            request,
            env
        );
    }

    const item =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    if (!item) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory item not found."
            },
            404,
            request,
            env
        );
    }

    const available =
        inventoryNumber(
            item.quantity_on_hand
        ) -
        inventoryNumber(
            item.quantity_reserved
        );

    if (quantity > available) {
        return jsonResponse(
            {
                success: false,
                message:
                    `Only ${available} ${text(item.unit)} are currently available to reserve.`
            },
            409,
            request,
            env
        );
    }

    const now =
        new Date().toISOString();

    const result =
        await env.DB.prepare(`
            INSERT INTO inventory_reservations (
                inventory_item_id,
                order_reference,
                order_item_id,
                quantity_reserved,
                quantity_consumed,
                status,
                notes,
                created_at,
                updated_at
            )
            VALUES (
                ?, ?, ?, ?, 0,
                'active', ?, ?, ?
            )
        `).bind(
            itemId,
            orderReference,
            body.orderItemId
                ? Number(body.orderItemId)
                : null,
            quantity,
            text(body.notes) || null,
            now,
            now
        ).run();

    await env.DB.prepare(`
        UPDATE inventory_items
        SET
            quantity_reserved =
                quantity_reserved + ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        quantity,
        now,
        itemId
    ).run();

    const updated =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    await maybeSendInventoryThresholdAlert(
        env,
        updated
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Inventory reserved for order.",
            reservationId:
                Number(
                    result.meta
                        ?.last_row_id || 0
                ),
            item:
                inventoryItemPayload(updated)
        },
        201,
        request,
        env
    );
}

async function handleAdminInventoryReservationUpdate(
    request,
    env,
    reservationId
) {
    const reservation =
        await env.DB.prepare(`
            SELECT *
            FROM inventory_reservations
            WHERE id = ?
            LIMIT 1
        `).bind(reservationId).first();

    if (!reservation) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Inventory reservation not found."
            },
            404,
            request,
            env
        );
    }

    const body =
        await request.json()
            .catch(() => ({}));

    const action =
        text(body.action)
            .toLowerCase();

    if (
        ![
            "consume",
            "release"
        ].includes(action)
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    "Reservation action must be consume or release."
            },
            422,
            request,
            env
        );
    }

    const itemId =
        Number(
            reservation.inventory_item_id
        );

    const item =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    if (!item) {
        throw new Error(
            "Reserved inventory item no longer exists."
        );
    }

    const reserved =
        inventoryNumber(
            reservation.quantity_reserved
        );

    const consumed =
        inventoryNumber(
            reservation.quantity_consumed
        );

    const remaining =
        Math.max(
            0,
            reserved - consumed
        );

    const now =
        new Date().toISOString();

    if (action === "release") {
        if (
            reservation.status ===
            "consumed"
        ) {
            return jsonResponse(
                {
                    success: false,
                    message:
                        "A fully consumed reservation cannot be released."
                },
                409,
                request,
                env
            );
        }

        await env.DB.prepare(`
            UPDATE inventory_items
            SET
                quantity_reserved =
                    max(
                        0,
                        quantity_reserved - ?
                    ),
                updated_at = ?
            WHERE id = ?
        `).bind(
            remaining,
            now,
            itemId
        ).run();

        await env.DB.prepare(`
            UPDATE inventory_reservations
            SET
                status = 'released',
                updated_at = ?
            WHERE id = ?
        `).bind(
            now,
            reservationId
        ).run();

        const updated =
            await getInventoryItemOrNull(
                env.DB,
                itemId
            );

        await maybeSendInventoryThresholdAlert(
            env,
            updated
        );

        return jsonResponse(
            {
                success: true,
                message:
                    "Inventory reservation released.",
                item:
                    inventoryItemPayload(updated)
            },
            200,
            request,
            env
        );
    }

    const consumeQuantity =
        inventoryNumber(
            body.quantity
        );

    if (
        !(consumeQuantity > 0) ||
        consumeQuantity > remaining
    ) {
        return jsonResponse(
            {
                success: false,
                message:
                    `Consumption quantity must be greater than zero and no more than the remaining reservation (${remaining}).`
            },
            422,
            request,
            env
        );
    }

    const before =
        inventoryNumber(
            item.quantity_on_hand
        );

    const after =
        before - consumeQuantity;

    if (after < 0) {
        return jsonResponse(
            {
                success: false,
                message:
                    "There is not enough physical stock to consume this reservation."
            },
            409,
            request,
            env
        );
    }

    const newConsumed =
        consumed + consumeQuantity;

    const newStatus =
        newConsumed >= reserved
            ? "consumed"
            : "partially_consumed";

    await env.DB.prepare(`
        UPDATE inventory_items
        SET
            quantity_on_hand = ?,
            quantity_reserved =
                max(
                    0,
                    quantity_reserved - ?
                ),
            updated_at = ?
        WHERE id = ?
    `).bind(
        after,
        consumeQuantity,
        now,
        itemId
    ).run();

    await env.DB.prepare(`
        UPDATE inventory_reservations
        SET
            quantity_consumed = ?,
            status = ?,
            updated_at = ?
        WHERE id = ?
    `).bind(
        newConsumed,
        newStatus,
        now,
        reservationId
    ).run();

    await env.DB.prepare(`
        INSERT INTO inventory_movements (
            inventory_item_id,
            movement_type,
            quantity,
            quantity_before,
            quantity_after,
            order_reference,
            order_item_id,
            reference,
            reason,
            notes,
            created_at
        )
        VALUES (
            ?,
            'production_usage',
            ?, ?, ?, ?, ?,
            ?,
            'Reserved material consumed',
            ?,
            ?
        )
    `).bind(
        itemId,
        consumeQuantity,
        before,
        after,
        reservation.order_reference,
        reservation.order_item_id,
        `RESERVATION-${reservationId}`,
        text(body.notes) || null,
        now
    ).run();

    const updated =
        await getInventoryItemOrNull(
            env.DB,
            itemId
        );

    await maybeSendInventoryThresholdAlert(
        env,
        updated
    );

    return jsonResponse(
        {
            success: true,
            message:
                "Reserved inventory consumed.",
            reservationStatus:
                newStatus,
            item:
                inventoryItemPayload(updated)
        },
        200,
        request,
        env
    );
}

function inventoryAlertRecipients(env) {
    const raw =
        text(
            env.INVENTORY_ALERT_EMAILS
        ) ||
        text(env.INTERNAL_EMAIL);

    return raw
        .split(",")
        .map(email => email.trim())
        .filter(Boolean);
}

async function inventoryCurrentAlertItems(
    db
) {
    const result =
        await db.prepare(`
            SELECT
                item.*,
                category.name AS category_name
            FROM inventory_items item
            LEFT JOIN inventory_categories category
                ON category.id =
                    item.category_id
            WHERE item.is_active = 1
            ORDER BY item.name ASC
        `).all();

    return (result.results || [])
        .map(inventoryItemPayload)
        .filter(
            item =>
                item.status === "low_stock" ||
                item.status === "out_of_stock"
        );
}

async function maybeSendInventoryThresholdAlert(
    env,
    rawItem
) {
    if (!rawItem) return;

    const item =
        inventoryItemPayload(rawItem);

    if (
        ![
            "low_stock",
            "out_of_stock"
        ].includes(item.status)
    ) {
        return;
    }

    const existing =
        await env.DB.prepare(`
            SELECT id
            FROM inventory_alert_events
            WHERE inventory_item_id = ?
              AND alert_status = ?
              AND resolved_at IS NULL
            LIMIT 1
        `).bind(
            item.id,
            item.status
        ).first();

    if (existing) {
        return;
    }

    /*
     * Resolve previous open alerts for the same item before
     * recording the new status transition.
     */
    const now =
        new Date().toISOString();

    await env.DB.prepare(`
        UPDATE inventory_alert_events
        SET resolved_at = ?
        WHERE inventory_item_id = ?
          AND resolved_at IS NULL
    `).bind(
        now,
        item.id
    ).run();

    await env.DB.prepare(`
        INSERT INTO inventory_alert_events (
            inventory_item_id,
            alert_status,
            quantity_on_hand,
            quantity_reserved,
            quantity_available,
            reorder_level,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
        item.id,
        item.status,
        item.quantityOnHand,
        item.quantityReserved,
        item.quantityAvailable,
        item.reorderLevel,
        now
    ).run();

    await sendInventoryAlertEmail(
        env,
        [item],
        {
            subjectPrefix:
                item.status === "out_of_stock"
                    ? "OUT OF STOCK"
                    : "LOW INVENTORY",
            reason:
                "Inventory threshold crossed"
        }
    );
}

async function runInventoryLowStockAlertScan(
    env,
    { force = false } = {}
) {
    const items =
        await inventoryCurrentAlertItems(
            env.DB
        );

    if (!items.length) {
        return {
            alertCount: 0,
            emailSent: false
        };
    }

    /*
     * Daily cron sends a consolidated safety summary.
     * The manual /alerts/check endpoint can force a scan as well.
     */
    const today =
        new Date()
            .toISOString()
            .slice(0, 10);

    const scanKey =
        `daily-inventory-summary:${today}`;

    if (!force) {
        const existing =
            await env.DB.prepare(`
                SELECT id
                FROM inventory_alert_runs
                WHERE run_key = ?
                LIMIT 1
            `).bind(scanKey).first();

        if (existing) {
            return {
                alertCount:
                    items.length,
                emailSent: false,
                skipped:
                    "Daily summary already sent."
            };
        }
    }

    const sent =
        await sendInventoryAlertEmail(
            env,
            items,
            {
                subjectPrefix:
                    "INVENTORY ALERT",
                reason:
                    "Daily low-stock and out-of-stock summary"
            }
        );

    if (sent && !force) {
        await env.DB.prepare(`
            INSERT OR IGNORE
            INTO inventory_alert_runs (
                run_key,
                alert_count,
                created_at
            )
            VALUES (?, ?, ?)
        `).bind(
            scanKey,
            items.length,
            new Date().toISOString()
        ).run();
    }

    return {
        alertCount:
            items.length,
        emailSent: sent
    };
}

async function sendInventoryAlertEmail(
    env,
    items,
    {
        subjectPrefix =
            "INVENTORY ALERT",
        reason = ""
    } = {}
) {
    const recipients =
        inventoryAlertRecipients(env);

    if (
        !recipients.length ||
        !env.RESEND_API_KEY ||
        !env.FROM_EMAIL
    ) {
        console.warn(
            "Inventory alert email skipped because email configuration is incomplete."
        );

        return false;
    }

    const outCount =
        items.filter(
            item =>
                item.status ===
                "out_of_stock"
        ).length;

    const lowCount =
        items.filter(
            item =>
                item.status ===
                "low_stock"
        ).length;

    const rows =
        items.map(item => `
            <tr>
                <td style="padding:12px;border-bottom:1px solid #eadfd7;">
                    <strong>${escapeHtml(item.name)}</strong><br>
                    <span style="color:#756159;font-size:12px;">
                        ${escapeHtml(item.sku)}
                    </span>
                </td>
                <td style="padding:12px;border-bottom:1px solid #eadfd7;">
                    ${escapeHtml(
                        item.status === "out_of_stock"
                            ? "Out of stock"
                            : "Low stock"
                    )}
                </td>
                <td style="padding:12px;border-bottom:1px solid #eadfd7;text-align:right;">
                    ${escapeHtml(
                        String(
                            item.quantityAvailable
                        )
                    )}
                    ${escapeHtml(item.unit)}
                </td>
                <td style="padding:12px;border-bottom:1px solid #eadfd7;text-align:right;">
                    ${escapeHtml(
                        String(
                            item.reorderLevel
                        )
                    )}
                    ${escapeHtml(item.unit)}
                </td>
            </tr>
        `).join("");

    const subject =
        `${subjectPrefix} | ${outCount} out of stock · ${lowCount} low`;

    const payload = {
        from: env.FROM_EMAIL,
        to: recipients,
        subject,
        html: emailShell(`
            <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">
                Inventory control
            </p>

            <h1 style="margin:0 0 14px;font:400 34px/1.15 Georgia,serif;color:#2e1c15;">
                Inventory needs attention.
            </h1>

            <p style="margin:0 0 24px;color:#6d574b;font:400 15px/1.75 Arial,sans-serif;">
                ${escapeHtml(reason)}
            </p>

            <div style="display:flex;gap:12px;margin:0 0 24px;">
                <div style="padding:14px 18px;background:#fff;border:1px solid #e3d8d0;">
                    <strong style="display:block;font-size:22px;color:#8b1e1e;">${outCount}</strong>
                    <span style="font-size:12px;color:#756159;">Out of stock</span>
                </div>

                <div style="padding:14px 18px;background:#fff;border:1px solid #e3d8d0;">
                    <strong style="display:block;font-size:22px;color:#9a5b18;">${lowCount}</strong>
                    <span style="font-size:12px;color:#756159;">Low stock</span>
                </div>
            </div>

            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e3d8d0;">
                <thead>
                    <tr style="background:#f4ece6;color:#2e1c15;">
                        <th align="left" style="padding:12px;">Item</th>
                        <th align="left" style="padding:12px;">Status</th>
                        <th align="right" style="padding:12px;">Available</th>
                        <th align="right" style="padding:12px;">Reorder level</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>

            <p style="margin:24px 0 0;color:#6d574b;font:400 13px/1.7 Arial,sans-serif;">
                Please review stock levels in the Luxsome CRM before new production commitments are made.
            </p>
        `, subject)
    };

    if (env.REPLY_TO_EMAIL) {
        payload.reply_to =
            env.REPLY_TO_EMAIL;
    }

    try {
        const response =
            await fetch(
                RESEND_EMAIL_ENDPOINT,
                {
                    method: "POST",
                    headers: {
                        Authorization:
                            `Bearer ${env.RESEND_API_KEY}`,
                        "Content-Type":
                            "application/json"
                    },
                    body:
                        JSON.stringify(payload)
                }
            );

        if (!response.ok) {
            console.error(
                "Inventory alert email failed",
                await safeJson(response)
            );

            return false;
        }

        return true;
    } catch (error) {
        console.error(
            "Inventory alert email error",
            error
        );

        return false;
    }
}

function assertEnvironment(env) {
    const required = [
        "RESEND_API_KEY",
        "INTERNAL_EMAIL",
        "FROM_EMAIL",
        "REPLY_TO_EMAIL",
        "ALLOWED_ORIGIN"
    ];

    const missing = required.filter((key) => !env[key]);
    if (missing.length) {
        throw new Error(`Missing Worker configuration: ${missing.join(", ")}`);
    }

    if (!env.DB) {
        throw new Error("Missing Cloudflare D1 binding: DB");
    }
}

function normaliseFormData(formData) {
    const result = {};

    for (const [key, value] of formData.entries()) {
        if (value instanceof File) continue;

        const cleanKey = key.endsWith("[]") ? key.slice(0, -2) : key;
        const cleanValue = String(value).trim();

        if (Object.prototype.hasOwnProperty.call(result, cleanKey)) {
            result[cleanKey] = Array.isArray(result[cleanKey])
                ? [...result[cleanKey], cleanValue]
                : [result[cleanKey], cleanValue];
        } else {
            result[cleanKey] = key.endsWith("[]") ? [cleanValue] : cleanValue;
        }
    }

    return result;
}

function validateProject(data) {
    const errors = [];

    /*
     * These are the only required customer fields currently present
     * on the simplified Start a Project page.
     *
     * Product choices are carried in shop_configuration and the
     * submitted_* hidden fields, so the Worker must not require the
     * old product-category, brand-stage, package-type, component,
     * box-style or required-date fields.
     */
    const requiredFields = [
        {
            field: "name",
            message: "Please enter your full name."
        },
        {
            field: "brand_name",
            message:
                "Please enter your brand or business name."
        },
        {
            field: "email",
            message: "Please enter your email address."
        },
        {
            field: "phone",
            message:
                "Please enter your phone or WhatsApp number."
        },
        {
            field: "business_location",
            message:
                "Please enter your business location."
        },
        {
            field: "contact_consent",
            message:
                "Please agree to be contacted about this project request."
        }
    ];

    for (const { field, message } of requiredFields) {
        if (!text(data[field])) {
            errors.push(message);
        }
    }

    const email = text(data.email).toLowerCase();

    if (email && !isValidEmail(email)) {
        errors.push("Please enter a valid email address.");
    }

    const phoneDigits = text(data.phone).replace(/\D/g, "");

    if (phoneDigits && phoneDigits.length < 7) {
        errors.push(
            "Please enter a valid phone or WhatsApp number."
        );
    }

    return [...new Set(errors)];
}



function parseProjectConfiguration(data) {
    const candidates = [
        data.shop_configuration,
        data.configuration,
        data.project_configuration
    ];

    for (const candidate of candidates) {
        if (
            candidate &&
            typeof candidate === "object" &&
            !Array.isArray(candidate)
        ) {
            return candidate;
        }

        const rawValue = text(candidate);

        if (!rawValue) continue;

        try {
            const parsed = JSON.parse(rawValue);

            if (
                parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
            ) {
                return parsed;
            }
        } catch (_) {
            // Continue to the next source.
        }
    }

    return {};
}

function configurationValue(
    configuration,
    keys,
    fallback = ""
) {
    for (const key of keys) {
        const value = configuration?.[key];

        if (Array.isArray(value)) {
            const joined = value
                .map(item => text(item))
                .filter(Boolean)
                .join(", ");

            if (joined) return joined;
            continue;
        }

        if (text(value)) {
            return text(value);
        }
    }

    return fallback;
}

function formatProjectQuantity(value) {
    const quantity = text(value);

    if (!quantity) return "";

    if (/piece|box|unit/i.test(quantity)) {
        return quantity;
    }

    return `${quantity} pieces`;
}

function projectDimensions(configuration) {
    const length = configurationValue(
        configuration,
        [
            "finished_length",
            "finishedLength",
            "box_length_cm",
            "box_length",
            "boxLength",
            "boxLengthDisplay",
            "length"
        ]
    );

    const breadth = configurationValue(
        configuration,
        [
            "finished_width",
            "finished_breadth",
            "finishedWidth",
            "finishedBreadth",
            "box_breadth_cm",
            "box_breadth",
            "boxBreadth",
            "boxBreadthDisplay",
            "breadth",
            "width"
        ]
    );

    const height = configurationValue(
        configuration,
        [
            "finished_height",
            "finishedHeight",
            "box_height_cm",
            "box_height",
            "boxHeight",
            "boxHeightDisplay",
            "height"
        ]
    );

    if (!length || !breadth || !height) {
        return configurationValue(
            configuration,
            [
                "finished_dimensions",
                "finishedDimensions",
                "box_dimensions",
                "boxDimensions",
                "dimensions"
            ]
        );
    }

    const values = [length, breadth, height];
    const explicitUnit = values
        .map(value => text(value).match(/\b(mm|cm|in|inch|inches)\b/i)?.[1])
        .find(Boolean);

    const unit = explicitUnit
        ? explicitUnit.toLowerCase().replace("inches", "in").replace("inch", "in")
        : "cm";

    const cleanDimension = value => text(value)
        .replace(/\s*(mm|cm|in|inch|inches)\s*$/i, "")
        .trim();

    return `${cleanDimension(length)} × ${cleanDimension(breadth)} × ${cleanDimension(height)} ${unit}`;
}

function isBespokePackagingSystem(packagingSystem, configuration = {}) {
    const candidates = [
        packagingSystem,
        configuration.system,
        configuration.product_name,
        configuration.product_slug,
        configuration.package_type,
        configuration.project_type
    ]
        .map(value => text(value).toLowerCase())
        .filter(Boolean);

    return candidates.some(value => (
        value === "bespoke" ||
        value.includes("bespoke packaging") ||
        value.includes("bespoke system") ||
        value.includes("/bespoke") ||
        value.includes("shop-bespoke")
    ));
}

function projectEmailSummary(data) {
    const configuration = parseProjectConfiguration(data);

    const packagingSystem =
        configurationValue(
            configuration,
            ["system", "product_name"]
        ) ||
        text(data.submitted_packaging_system) ||
        text(data.package_type);

    const isBespoke = isBespokePackagingSystem(
        packagingSystem,
        configuration
    );

    const packagingPieces = isBespoke
        ? configurationValue(
            configuration,
            ["packaging_pieces"]
        ) || displayList(
            data.submitted_components || data.components,
            "To be confirmed"
        )
        : "";

    const boxQuantity = isBespoke
        ? formatProjectQuantity(
            configurationValue(
                configuration,
                ["box_quantity"]
            )
        )
        : "";

    const otherQuantity = isBespoke
        ? formatProjectQuantity(
            configurationValue(
                configuration,
                ["other_pieces_quantity"]
            )
        )
        : "";

    const generalQuantity = isBespoke
        ? ""
        : formatProjectQuantity(
            configurationValue(
                configuration,
                ["quantity"]
            ) || data.quantity
        );

    const dimensions =
        projectDimensions(configuration) ||
        text(data.finished_dimensions) ||
        text(data.dimensions);

    return {
        configuration,
        packagingSystem,
        isBespoke,
        projectType: isBespoke
            ? configurationValue(configuration, ["project_type"])
            : "",
        packagingPieces,
        boxStyle: configurationValue(configuration, ["box_style"]),
        generalQuantity,
        boxQuantity,
        otherQuantity,
        dimensions,
        weight: configurationValue(configuration, ["volumetric_weight_kg"]),
        colours: projectColours(configuration)
    };
}

function projectPackagingRows(summary) {
    const rows = [
        row("Selected system", summary.packagingSystem)
    ];

    if (summary.isBespoke) {
        rows.push(
            row("Project type", summary.projectType),
            row("Packaging pieces", summary.packagingPieces),
            row("Box style", summary.boxStyle),
            row("Box quantity", summary.boxQuantity),
            row("Other packaging quantity", summary.otherQuantity)
        );
    } else {
        rows.push(
            row("Box style", summary.boxStyle),
            row("Quantity", summary.generalQuantity)
        );
    }

    return rows;
}

function projectPackagingTextLines(summary) {
    const lines = [
        `System: ${summary.packagingSystem || "Not supplied"}`
    ];

    if (summary.isBespoke) {
        lines.push(
            `Project type: ${summary.projectType || "Not supplied"}`,
            `Packaging pieces: ${summary.packagingPieces || "Not supplied"}`,
            `Box style: ${summary.boxStyle || "Not supplied"}`,
            `Box quantity: ${summary.boxQuantity || "Not supplied"}`,
            `Other packaging quantity: ${summary.otherQuantity || "Not supplied"}`
        );
    } else {
        lines.push(
            `Box style: ${summary.boxStyle || "Not supplied"}`,
            `Quantity: ${summary.generalQuantity || "Not supplied"}`
        );
    }

    return lines;
}

function projectColours(configuration) {
    const colours = [
        configurationValue(
            configuration,
            ["primary_colour", "primary_color"]
        ),
        configurationValue(
            configuration,
            ["custom_colour", "custom_color"]
        ),
        configurationValue(
            configuration,
            ["secondary_colour", "secondary_color"]
        ),
        configurationValue(
            configuration,
            ["accent_colour", "accent_color"]
        ),
        configurationValue(
            configuration,
            ["pantone_reference"]
        )
    ].filter(Boolean);

    return [...new Set(colours)].join(", ");
}

function projectPieceDetails(configuration) {
    return [
        ["Hang tag", configurationValue(
            configuration,
            ["tag_style"]
        )],
        ["Thank-you card", configurationValue(
            configuration,
            ["thank_you_card"]
        )],
        ["Sticker seal", configurationValue(
            configuration,
            ["sticker_style"]
        )],
        ["Branded tissue", configurationValue(
            configuration,
            ["tissue_style"]
        )],
        ["Envelope", configurationValue(
            configuration,
            ["envelope_style"]
        )],
        ["Branded ribbon", configurationValue(
            configuration,
            ["ribbon_style"]
        )],
        ["Ribbon colour", configurationValue(
            configuration,
            ["ribbon_colour", "ribbon_color"]
        )]
    ].filter(([, value]) => value);
}

function parseAdditionalProjects(value) {
    if (Array.isArray(value)) {
        return value.filter(
            project =>
                project &&
                typeof project === "object"
        );
    }

    const rawValue = text(value);

    if (!rawValue) return [];

    try {
        const parsed = JSON.parse(rawValue);

        return Array.isArray(parsed)
            ? parsed.filter(
                project =>
                    project &&
                    typeof project === "object"
            )
            : [];
    } catch (_) {
        return [];
    }
}

function additionalProjectsEmail(projects) {
    if (!projects.length) return "";

    const cards = projects.map((project, index) => {
        const brandName =
            text(project.brand_name) ||
            `Additional project ${index + 1}`;

        const pieces = Array.isArray(
            project.packaging_pieces
        )
            ? project.packaging_pieces
                .map(item => text(item))
                .filter(Boolean)
                .join(", ")
            : text(project.packaging_pieces);

        const details = [
            row("Packaging pieces", pieces),
            row("Box style", project.box_style),
            row(
                "Box quantity",
                formatProjectQuantity(
                    project.box_quantity
                )
            ),
            row(
                "Other packaging quantity",
                formatProjectQuantity(
                    project.other_pieces_quantity
                )
            ),
            row("Notes", project.notes)
        ].filter(Boolean).join("");

        return `
            <div style="margin:14px 0 0;padding:18px;background:#fff;border:1px solid #eadfd7;">
                <h3 style="margin:0 0 10px;color:#2e1c15;font:400 19px/1.3 Georgia,serif;">
                    ${escapeHtml(brandName)}
                </h3>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                    ${details}
                </table>
            </div>
        `;
    }).join("");

    return `
        <div style="margin:28px 0 0;">
            <h2 style="margin:0;padding-bottom:11px;border-bottom:1px solid #d9cbc2;color:#2e1c15;font:400 22px/1.3 Georgia,serif;">
                Additional brand projects
            </h2>

            ${cards}
        </div>
    `;
}

function additionalProjectsText(projects) {
    if (!projects.length) return [];

    return projects.flatMap((project, index) => {
        const pieces = Array.isArray(
            project.packaging_pieces
        )
            ? project.packaging_pieces
                .map(item => text(item))
                .filter(Boolean)
                .join(", ")
            : text(project.packaging_pieces);

        return [
            "",
            `ADDITIONAL PROJECT ${index + 1}: ${
                text(project.brand_name) ||
                "Unnamed project"
            }`,
            `Packaging pieces: ${
                pieces || "Not supplied"
            }`,
            `Box style: ${
                text(project.box_style) ||
                "Not supplied"
            }`,
            `Box quantity: ${
                formatProjectQuantity(
                    project.box_quantity
                ) || "Not supplied"
            }`,
            `Other packaging quantity: ${
                formatProjectQuantity(
                    project.other_pieces_quantity
                ) || "Not supplied"
            }`,
            `Notes: ${
                text(project.notes) ||
                "None supplied"
            }`
        ];
    });
}

function buildInternalEmail(data, reference) {
    const summary = projectEmailSummary(data);
    const { configuration } = summary;
    const intent = projectRequestIntent(data);
    const requestType = projectRequestType(data);
    const emailLabel =
        intent === "sample_first"
            ? "New sample request"
            : intent === "bulk_quotation"
                ? "New bulk quotation request"
                : "New project enquiry";
    const emailHeading =
        intent === "sample_first"
            ? "A physical sample request is ready for review."
            : intent === "bulk_quotation"
                ? "A bulk quotation request is ready for review."
                : "A new packaging request is ready for review.";

    const additionalProjects = parseAdditionalProjects(
        configuration.additional_projects || data.additional_projects
    );

    const phoneLink = whatsappLink(text(data.phone));
    const instagram = text(data.instagram_handle);

    const selectedDetailRows = projectPieceDetails(configuration).map(
        ([label, value]) => row(label, value)
    );

    return emailShell(`
        <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">
            ${escapeHtml(emailLabel)}
        </p>

        <h1 style="margin:0 0 14px;font:400 34px/1.15 Georgia,serif;color:#2e1c15;">
            ${escapeHtml(emailHeading)}
        </h1>

        <p style="margin:0;color:#6d574b;font:400 15px/1.75 Arial,sans-serif;">
            ${escapeHtml(text(data.brand_name))}
            has submitted a packaging request through the Luxsome Shop.
        </p>

        ${referenceBlock(reference)}

        ${section("Client information", [
            row("Contact person", data.name),
            row("Brand", data.brand_name),
            row("Email", data.email),
            row("Phone / WhatsApp", data.phone),
            row("Instagram", instagram || "Not supplied"),
            row("Location", data.business_location)
        ])}

        ${section(
            "Packaging system",
            [
                row("Request type", requestType),
                ...projectPackagingRows(summary)
            ]
        )}

        ${
            selectedDetailRows.length
                ? section("Selected packaging details", selectedDetailRows)
                : ""
        }

        ${section("Specifications and branding", [
            row("Finished dimensions", summary.dimensions),
            row(
                "Volumetric weight",
                summary.weight ? `${summary.weight} kg` : ""
            ),
            row("Preferred colours", summary.colours),
            row(
                "Logo finish",
                configurationValue(configuration, ["logo_finish"])
            ),
            row(
                "Logo and artwork status",
                configurationValue(configuration, ["artwork_status"]) ||
                data.artwork_status
            ),
            row(
                "Accessories",
                configurationValue(configuration, ["accessories"])
            )
        ])}

        ${notesBlock(
            configurationValue(configuration, ["comments"]) ||
            data.project_notes
        )}

        ${additionalProjectsEmail(additionalProjects)}

        <table role="presentation" cellspacing="0" cellpadding="0" style="margin:30px 0 4px;">
            <tr>
                <td style="padding-right:10px;">
                    <a
                        href="mailto:${encodeURIComponent(text(data.email))}?subject=${encodeURIComponent(`Re: Luxsome project ${reference}`)}"
                        style="display:inline-block;padding:13px 18px;background:#2e1c15;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.7px;"
                    >
                        REPLY BY EMAIL
                    </a>
                </td>

                <td>
                    <a
                        href="${phoneLink}"
                        style="display:inline-block;padding:12px 18px;border:1px solid #2e1c15;color:#2e1c15;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.7px;"
                    >
                        OPEN WHATSAPP
                    </a>
                </td>
            </tr>
        </table>
    `, `Internal project brief · ${reference}`);
}

function buildCustomerEmail(data, reference) {
    const summary = projectEmailSummary(data);
    const { configuration } = summary;
    const intent = projectRequestIntent(data);
    const requestType = projectRequestType(data);

    const receivedLabel =
        intent === "sample_first"
            ? "Sample request received"
            : intent === "bulk_quotation"
                ? "Bulk quotation request received"
                : "Project request received";

    const introCopy =
        intent === "sample_first"
            ? "Your physical sample request is now with the Luxsome team. We will review the submitted selections and artwork for sample feasibility, then contact you with the next step."
            : intent === "bulk_quotation"
                ? "Your bulk production quotation request is now with the Luxsome team. We will review the submitted selections and contact you to confirm any details needed for your quotation."
                : "Your packaging request is now with the Luxsome team. We will review the submitted selections and contact you within the next 24 hours through your preferred communication method.";

    const nextSteps =
        intent === "sample_first"
            ? `
                <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>1.</strong> We review your packaging selections, dimensions and artwork for sample feasibility.</p>
                <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>2.</strong> If the sample can proceed, we send a separate sample-production quotation for approval and payment.</p>
                <p style="margin:0;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>3.</strong> After the physical sample is produced and approved, your bulk-production quotation can be finalised.</p>
            `
            : intent === "bulk_quotation"
                ? `
                    <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>1.</strong> We review your selected packaging pieces, specifications and artwork status.</p>
                    <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>2.</strong> We contact you to confirm any details needed before preparing the bulk-production quotation.</p>
                    <p style="margin:0;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;"><strong>3.</strong> You may still request a physical sample before bulk production is authorised.</p>
                `
                : `
                    ${nextSteps}
                `;

    const firstName = escapeHtml(
        text(data.name).split(/\s+/)[0] || "there"
    );

    const requestRows = [
        row("Request type", requestType),
        row("Brand", data.brand_name),
        ...projectPackagingRows(summary).map((value, index) => {
            if (index !== 0) return value;
            return row("Packaging system", summary.packagingSystem);
        }),
        row("Finished dimensions", summary.dimensions),
        row("Preferred colours", summary.colours),
        row(
            "Logo and artwork status",
            configurationValue(configuration, ["artwork_status"]) ||
            data.artwork_status
        )
    ];

    return emailShell(`
        <div style="text-align:center;padding:5px 0 2px;">
            <div style="width:54px;height:54px;margin:0 auto 22px;border:1px solid #a77b5f;border-radius:50%;font:400 28px/54px Georgia,serif;color:#7b513b;">
                ✓
            </div>

            <p style="margin:0 0 10px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:2.3px;text-transform:uppercase;color:#8d654d;">
                ${escapeHtml(receivedLabel)}
            </p>

            <h1 style="margin:0 0 15px;font:400 36px/1.15 Georgia,serif;color:#2e1c15;">
                Thank you, ${firstName}.
            </h1>

            <p style="max-width:520px;margin:0 auto;color:#6d574b;font:400 15px/1.8 Arial,sans-serif;">
${escapeHtml(introCopy)}
            </p>
        </div>

        ${referenceBlock(reference)}

        ${section("Your request at a glance", requestRows)}

        <div style="margin:28px 0;padding:24px;background:#fff;border:1px solid #eadfd7;">
            <p style="margin:0 0 13px;font:600 11px Arial,sans-serif;letter-spacing:1.8px;text-transform:uppercase;color:#8d654d;">
                What happens next
            </p>

            <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">
                <strong>1.</strong>
                We review your selected packaging pieces,
                specifications and artwork status.
            </p>

            <p style="margin:0 0 10px;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">
                <strong>2.</strong>
                We contact you within 24 hours to confirm any details needed
                before preparing your quotation.
            </p>

            <p style="margin:0;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">
                <strong>3.</strong>
                Once the scope and quotation are approved,
                the project can move into design and production.
            </p>
        </div>

        <div style="text-align:center;margin-top:30px;">
            <a
                href="https://wa.me/2349068804133?text=${encodeURIComponent(`Hello Luxsome, I have submitted project ${reference}.`)}"
                style="display:inline-block;padding:14px 22px;background:#2e1c15;color:#fff;text-decoration:none;font:600 12px Arial,sans-serif;letter-spacing:.8px;"
            >
                CHAT WITH LUXSOME
            </a>
        </div>

        <p style="margin:30px 0 0;text-align:center;color:#806b60;font:italic 15px/1.7 Georgia,serif;">
            Packaging is not a product. It is a system—and
            we build it end to end.
        </p>
    `, `Project confirmation · ${reference}`);
}

function emailShell(content, previewText) {
    return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eee7e1;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(previewText)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#eee7e1;">
        <tr><td align="center" style="padding:32px 14px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:660px;background:#f8f4ef;border:1px solid #e3d8d0;">
                <tr><td style="padding:24px 38px;border-bottom:1px solid #e3d8d0;text-align:center;">
                    <div style="font:600 15px/1 Arial,sans-serif;letter-spacing:4px;color:#2e1c15;">LUXSOME</div>
                    <div style="margin-top:6px;font:400 8px/1 Arial,sans-serif;letter-spacing:2.2px;color:#806b60;">PACKAGING</div>
                </td></tr>
                <tr><td style="padding:42px 38px;">${content}</td></tr>
                <tr><td style="padding:24px 38px;border-top:1px solid #e3d8d0;text-align:center;color:#806b60;font:400 11px/1.7 Arial,sans-serif;">
                    Luxsome Packaging · Lagos, Nigeria<br>
                    <a href="mailto:hello@luxsomepackaging.com" style="color:#5e4030;text-decoration:none;">hello@luxsomepackaging.com</a>
                </td></tr>
            </table>
        </td></tr>
    </table>
</body>
</html>`;
}

function referenceBlock(reference) {
    return `<div style="margin:30px 0;padding:21px 24px;background:#2e1c15;text-align:center;">
        <p style="margin:0 0 7px;color:#d5c1b4;font:600 10px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">Project reference</p>
        <p style="margin:0;color:#fff;font:400 23px/1.2 Georgia,serif;letter-spacing:1.5px;">${escapeHtml(reference)}</p>
    </div>`;
}

function section(title, rows) {
    return `<div style="margin:28px 0 0;">
        <h2 style="margin:0;padding-bottom:11px;border-bottom:1px solid #d9cbc2;color:#2e1c15;font:400 22px/1.3 Georgia,serif;">${escapeHtml(title)}</h2>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows.filter(Boolean).join("")}</table>
    </div>`;
}

function row(label, value) {
    const shown = text(value) || "Not supplied";
    return `<tr>
        <td valign="top" style="width:39%;padding:11px 10px 11px 0;border-bottom:1px solid #eadfd7;color:#8a7062;font:600 11px/1.55 Arial,sans-serif;text-transform:uppercase;letter-spacing:.7px;">${escapeHtml(label)}</td>
        <td valign="top" style="padding:11px 0;border-bottom:1px solid #eadfd7;color:#3d2d25;font:400 14px/1.6 Arial,sans-serif;">${escapeHtml(shown)}</td>
    </tr>`;
}

function notesBlock(notes) {
    return `<div style="margin:28px 0 0;padding:22px 24px;background:#fff;border:1px solid #eadfd7;">
        <p style="margin:0 0 10px;font:600 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#8d654d;">Project notes</p>
        <p style="margin:0;white-space:pre-wrap;color:#3f3029;font:400 14px/1.75 Arial,sans-serif;">${escapeHtml(text(notes) || "No additional notes were supplied.")}</p>
    </div>`;
}

function buildInternalText(data, reference) {
    const summary = projectEmailSummary(data);
    const { configuration } = summary;

    const additionalProjects = parseAdditionalProjects(
        configuration.additional_projects || data.additional_projects
    );

    const detailLines = projectPieceDetails(configuration).map(
        ([label, value]) => `${label}: ${value}`
    );

    return [
        `LUXSOME PACKAGING — ${projectRequestType(data).toUpperCase()}`,
        `Reference: ${reference}`,
        `Request type: ${projectRequestType(data)}`,
        "",
        "CLIENT INFORMATION",
        `Contact: ${text(data.name)}`,
        `Brand: ${text(data.brand_name)}`,
        `Email: ${text(data.email)}`,
        `Phone: ${text(data.phone)}`,
        `Instagram: ${text(data.instagram_handle) || "Not supplied"}`,
        `Location: ${text(data.business_location)}`,
        "",
        "PACKAGING SYSTEM",
        ...projectPackagingTextLines(summary),
        ...detailLines,
        "",
        "SPECIFICATIONS AND BRANDING",
        `Finished dimensions: ${summary.dimensions || "Not supplied"}`,
        `Volumetric weight: ${summary.weight ? `${summary.weight} kg` : "Not supplied"}`,
        `Preferred colours: ${summary.colours || "Not supplied"}`,
        `Logo finish: ${configurationValue(configuration, ["logo_finish"]) || "Not supplied"}`,
        `Artwork status: ${configurationValue(configuration, ["artwork_status"]) || text(data.artwork_status) || "Not supplied"}`,
        `Accessories: ${configurationValue(configuration, ["accessories"]) || "Not supplied"}`,
        "",
        `Notes: ${configurationValue(configuration, ["comments"]) || text(data.project_notes) || "None supplied"}`,
        ...additionalProjectsText(additionalProjects)
    ].join("\n");
}

function buildCustomerText(data, reference) {
    const summary = projectEmailSummary(data);
    const intent = projectRequestIntent(data);

    const nextStep =
        intent === "sample_first"
            ? "We will review the project for sample feasibility. If approved, we will send a separate quotation for producing the physical sample before bulk production."
            : intent === "bulk_quotation"
                ? "We will review your submitted selections and contact you to confirm any details needed before preparing your bulk-production quotation. You may still request a physical sample before production."
                : "We will review your submitted selections and contact you to confirm any details needed before preparing your quotation.";

    return [
        `Thank you, ${text(data.name)}.`,
        "",
        `We have received your ${projectRequestType(data).toLowerCase()}.`,
        `Project reference: ${reference}`,
        `Request type: ${projectRequestType(data)}`,
        "",
        `Brand: ${text(data.brand_name)}`,
        ...projectPackagingTextLines(summary).map((line, index) => (
            index === 0
                ? line.replace(/^System:/, "Packaging system:")
                : line
        )),
        `Finished dimensions: ${summary.dimensions || "Not supplied"}`,
        "",
        nextStep,
        "",
        "Luxsome Packaging",
        "hello@luxsomepackaging.com"
    ].join("\n");
}

function safeProjectReference(value) {
    const candidate = text(value).toUpperCase();
    if (/^LX-\d{8}-\d{4}$/.test(candidate)) return candidate;

    const now = new Date();
    const date = [
        now.getUTCFullYear(),
        String(now.getUTCMonth() + 1).padStart(2, "0"),
        String(now.getUTCDate()).padStart(2, "0")
    ].join("");
    const random = crypto.getRandomValues(new Uint32Array(1))[0] % 9000 + 1000;
    return `LX-${date}-${random}`;
}


/* =========================================================
   ARTWORK UPLOAD — TURNSTILE + PRIVATE R2
========================================================= */

const ARTWORK_ALLOWED_EXTENSIONS = new Set([
    "pdf", "ai", "eps", "svg", "psd",
    "tif", "tiff", "png", "jpg", "jpeg", "zip"
]);

const ARTWORK_MAX_FILE_BYTES = 95 * 1024 * 1024;
const ARTWORK_SESSION_TTL_SECONDS = 20 * 60;

async function handleArtworkRequest(request, env, url) {
    if (!env.ARTWORK_BUCKET) {
        return jsonResponse(
            {
                success: false,
                message: "Artwork storage is not configured."
            },
            500,
            request,
            env
        );
    }

    if (!env.TURNSTILE_SECRET_KEY || !env.UPLOAD_SESSION_SECRET) {
        return jsonResponse(
            {
                success: false,
                message: "Secure artwork uploads are not configured."
            },
            500,
            request,
            env
        );
    }

    if (
        request.method === "POST" &&
        url.pathname === ARTWORK_SESSION_PATH
    ) {
        return handleArtworkSessionCreate(request, env);
    }

    if (
        request.method === "PUT" &&
        url.pathname.startsWith(ARTWORK_UPLOAD_PREFIX)
    ) {
        return handleArtworkFileUpload(request, env, url);
    }

    return jsonResponse(
        {
            success: false,
            message: "Artwork endpoint not found."
        },
        404,
        request,
        env
    );
}

async function handleArtworkSessionCreate(request, env) {
    const body = await request.json().catch(() => ({}));
    const uploadId = normaliseArtworkUploadId(body.uploadId);

    if (!uploadId) {
        return jsonResponse(
            {
                success: false,
                message: "The artwork upload reference is invalid."
            },
            422,
            request,
            env
        );
    }

    const validChallenge = await verifyArtworkTurnstile(
        text(body.turnstileToken),
        request,
        env
    );

    if (!validChallenge) {
        return jsonResponse(
            {
                success: false,
                message: "Security verification failed. Please try again."
            },
            403,
            request,
            env
        );
    }

    const now = Math.floor(Date.now() / 1000);
    const sessionToken = await createArtworkSessionToken(
        {
            uploadId,
            product: text(body.product).slice(0, 50) || "tier-1",
            iat: now,
            exp: now + ARTWORK_SESSION_TTL_SECONDS
        },
        env.UPLOAD_SESSION_SECRET
    );

    return jsonResponse(
        {
            success: true,
            sessionToken,
            expiresIn: ARTWORK_SESSION_TTL_SECONDS
        },
        200,
        request,
        env
    );
}

async function handleArtworkFileUpload(request, env, url) {
    const authorization = request.headers.get("Authorization") || "";
    const token = authorization.startsWith("Bearer ")
        ? authorization.slice(7)
        : "";

    const session = await verifyArtworkSessionToken(
        token,
        env.UPLOAD_SESSION_SECRET
    );

    if (!session) {
        return jsonResponse(
            {
                success: false,
                message: "The upload session is invalid or has expired."
            },
            401,
            request,
            env
        );
    }

    const encodedSuffix = url.pathname.slice(ARTWORK_UPLOAD_PREFIX.length);
    let suffix = "";

    try {
        suffix = decodeURIComponent(encodedSuffix);
    } catch (_) {
        return jsonResponse(
            {
                success: false,
                message: "The artwork filename is invalid."
            },
            400,
            request,
            env
        );
    }

    const expectedUploadPrefix = `${session.uploadId}/`;

    if (
        !suffix.startsWith(expectedUploadPrefix) ||
        suffix.includes("..") ||
        suffix.includes("\\") ||
        suffix.startsWith("/")
    ) {
        return jsonResponse(
            {
                success: false,
                message: "The artwork storage path is invalid."
            },
            400,
            request,
            env
        );
    }

    const objectKey = `incoming/${suffix}`;
    const storedFilename = objectKey.split("/").pop() || "";
    const extension = getArtworkExtension(storedFilename);

    if (!ARTWORK_ALLOWED_EXTENSIONS.has(extension)) {
        return jsonResponse(
            {
                success: false,
                message: "This artwork file type is not supported."
            },
            415,
            request,
            env
        );
    }

    const contentLength = Number(
        request.headers.get("Content-Length") || "0"
    );

    if (!Number.isFinite(contentLength) || contentLength <= 0) {
        return jsonResponse(
            {
                success: false,
                message: "The uploaded artwork file is empty."
            },
            400,
            request,
            env
        );
    }

    if (contentLength > ARTWORK_MAX_FILE_BYTES) {
        return jsonResponse(
            {
                success: false,
                message: "The artwork file exceeds the 95 MB limit."
            },
            413,
            request,
            env
        );
    }

    const encodedOriginalName =
        request.headers.get("X-Luxsome-Original-Name") || "";
    let originalName = storedFilename;

    try {
        originalName = decodeURIComponent(encodedOriginalName) || storedFilename;
    } catch (_) {
        originalName = storedFilename;
    }

    await env.ARTWORK_BUCKET.put(objectKey, request.body, {
        httpMetadata: {
            contentType:
                request.headers.get("Content-Type") ||
                "application/octet-stream"
        },
        customMetadata: {
            originalName: originalName.slice(0, 255),
            uploadId: session.uploadId,
            product: text(session.product).slice(0, 50),
            uploadedAt: new Date().toISOString()
        }
    });

    return jsonResponse(
        {
            success: true,
            key: objectKey
        },
        201,
        request,
        env
    );
}

async function verifyArtworkTurnstile(token, request, env) {
    if (!token) return false;

    const form = new FormData();
    form.set("secret", env.TURNSTILE_SECRET_KEY);
    form.set("response", token);

    const remoteIp = request.headers.get("CF-Connecting-IP");
    if (remoteIp) form.set("remoteip", remoteIp);

    const response = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
            method: "POST",
            body: form
        }
    );

    if (!response.ok) return false;

    const result = await response.json().catch(() => ({}));

    return Boolean(
        result.success &&
        (!result.action || result.action === "artwork-upload")
    );
}

function normaliseArtworkUploadId(value) {
    const candidate = text(value);

    return /^[a-z0-9][a-z0-9-]{15,100}$/i.test(candidate)
        ? candidate
        : "";
}

function getArtworkExtension(filename) {
    const parts = String(filename || "").split(".");

    return parts.length > 1
        ? parts.pop().toLowerCase()
        : "";
}

function artworkBase64UrlEncode(bytes) {
    let binary = "";

    bytes.forEach(byte => {
        binary += String.fromCharCode(byte);
    });

    return btoa(binary)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/g, "");
}

function artworkBase64UrlDecode(value) {
    const padded = String(value || "")
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(String(value || "").length / 4) * 4, "=");

    const binary = atob(padded);

    return Uint8Array.from(
        binary,
        character => character.charCodeAt(0)
    );
}

async function importArtworkHmacKey(secret) {
    return crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        {
            name: "HMAC",
            hash: "SHA-256"
        },
        false,
        ["sign", "verify"]
    );
}

async function createArtworkSessionToken(payload, secret) {
    const encodedPayload = artworkBase64UrlEncode(
        new TextEncoder().encode(JSON.stringify(payload))
    );
    const key = await importArtworkHmacKey(secret);
    const signature = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(encodedPayload)
    );

    return `${encodedPayload}.${artworkBase64UrlEncode(
        new Uint8Array(signature)
    )}`;
}

async function verifyArtworkSessionToken(token, secret) {
    try {
        if (!token || !token.includes(".")) return null;

        const [encodedPayload, encodedSignature] = token.split(".", 2);
        const key = await importArtworkHmacKey(secret);
        const valid = await crypto.subtle.verify(
            "HMAC",
            key,
            artworkBase64UrlDecode(encodedSignature),
            new TextEncoder().encode(encodedPayload)
        );

        if (!valid) return null;

        const payload = JSON.parse(
            new TextDecoder().decode(
                artworkBase64UrlDecode(encodedPayload)
            )
        );

        if (!payload.exp || Date.now() >= Number(payload.exp) * 1000) {
            return null;
        }

        return payload;
    } catch (_) {
        return null;
    }
}

function handlePreflight(request, env) {
    const origin = normaliseOrigin(
        request.headers.get("Origin")
    );

    if (!isAllowedOrigin(origin, env)) {
        return new Response(null, {
            status: 403,
            headers: corsHeaders(origin)
        });
    }

    return new Response(null, {
        status: 204,
        headers: corsHeaders(origin)
    });
}

function normaliseOrigin(origin) {
    return String(origin || "")
        .trim()
        .replace(/\/$/, "");
}

function isAllowedOrigin(origin, env) {
    const normalisedOrigin = normaliseOrigin(origin);

    if (!normalisedOrigin) return true;

    const configuredOrigins = String(
        env.ALLOWED_ORIGIN || ""
    )
        .split(",")
        .map(normaliseOrigin)
        .filter(Boolean);

    const allowed = new Set([
        ...configuredOrigins,
        "https://luxsomepackaging.com",
        "https://www.luxsomepackaging.com"
    ]);

    return allowed.has(normalisedOrigin);
}

function corsHeaders(origin) {
    const normalisedOrigin =
        normaliseOrigin(origin) ||
        "https://www.luxsomepackaging.com";

    return {
        "Access-Control-Allow-Origin": normalisedOrigin,
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
        "Access-Control-Allow-Headers":
            "Content-Type, Accept, Authorization, X-Luxsome-Original-Name",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin"
    };
}

function jsonResponse(data, status, request, env) {
    const origin = request.headers.get("Origin");
    const headers = {
        "Content-Type": "application/json; charset=UTF-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
    };

    if (isAllowedOrigin(origin, env)) {
        Object.assign(headers, corsHeaders(origin));
    }

    return new Response(JSON.stringify(data), { status, headers });
}

async function safeJson(response) {
    try {
        return await response.json();
    } catch (_) {
        return null;
    }
}

function text(value) {
    if (Array.isArray(value)) return value.filter(Boolean).join(", ").trim();
    return String(value ?? "").trim().slice(0, 5000);
}

function list(value) {
    if (Array.isArray(value)) return value.map(text).filter(Boolean);
    return text(value) ? text(value).split(",").map((item) => item.trim()).filter(Boolean) : [];
}

function displayList(value, fallback) {
    const items = list(value);
    return items.length ? items.join(", ") : fallback;
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function formatDate(value) {
    const raw = text(value);
    if (!raw) return "Not supplied";
    const date = new Date(`${raw}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return raw;
    return new Intl.DateTimeFormat("en-NG", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC"
    }).format(date);
}

function whatsappLink(phone) {
    let digits = text(phone).replace(/\D/g, "");
    if (digits.startsWith("0")) digits = `234${digits.slice(1)}`;
    return digits ? `https://wa.me/${digits}` : "https://wa.me/2349068804133";
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function tagValue(value) {
    return String(value).toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 256);
}