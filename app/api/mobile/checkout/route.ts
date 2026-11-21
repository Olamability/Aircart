
import { clerkClient } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";

import { createCheckoutForCustomer } from "@/app/checkout/checkoutService";
import { getCorsHeaders } from "@/lib/cors";
import { authenticateMobileRequest } from "@/lib/mobileAuth";

type CheckoutPlatform = "web" | "ios" | "android";

interface MobileCheckoutBody {
    items?: {
        productId?: unknown;
        quantity?: unknown;
    }[];
    addressId?: unknown;
    platform?: unknown;
}

export async function OPTIONS(request: NextRequest) {
    return new NextResponse(null, {
        status: 204,
        headers: getCorsHeaders(request),
    });
}

export async function POST(request: NextRequest) {
    const headers = getCorsHeaders(request);

    try {
        const authenticatedUser =
            await authenticateMobileRequest(request);

        if (!authenticatedUser) {
            return NextResponse.json(
                {
                    error: "Your session has expired. Please sign in again.",
                },
                { status: 401, headers },
            );
        }

        let body: MobileCheckoutBody;

        try {
            body = (await request.json()) as MobileCheckoutBody;
        } catch {
            return NextResponse.json(
                { error: "Invalid checkout request body." },
                { status: 400, headers },
            );
        }

        if (
            !Array.isArray(body.items) ||
            body.items.length === 0 ||
            typeof body.addressId !== "string" ||
            !body.addressId.trim()
        ) {
            return NextResponse.json(
                {
                    error:
                        "Checkout requires cart items and a saved delivery address.",
                },
                { status: 400, headers },
            );
        }

        if (
            body.platform !== "web" &&
            body.platform !== "ios" &&
            body.platform !== "android"
        ) {
            return NextResponse.json(
                { error: "A valid checkout platform is required." },
                { status: 400, headers },
            );
        }

        const platform = body.platform as CheckoutPlatform;

        const items: {
            productId: string;
            quantity: number;
        }[] = [];

        for (const item of body.items) {
            if (
                typeof item?.productId !== "string" ||
                !item.productId.trim() ||
                !Number.isSafeInteger(item.quantity) ||
                (item.quantity as number) < 1
            ) {
                return NextResponse.json(
                    { error: "One or more cart items are invalid." },
                    { status: 400, headers },
                );
            }

            items.push({
                productId: item.productId.trim(),
                quantity: item.quantity as number,
            });
        }

        /*
         * Determine whether checkout originated from an approved browser.
         *
         * This is important because Expo Web runs in a browser, while
         * native iOS and Android requests use the app's deep-link flow.
         */
        const requestOrigin = request.headers.get("origin");

        const approvedWebOrigin = headers.get(
            "Access-Control-Allow-Origin",
        );

        const isApprovedBrowserRequest =
            Boolean(requestOrigin) &&
            approvedWebOrigin === requestOrigin;

        const isWebCheckout =
            platform === "web" || isApprovedBrowserRequest;

        let successUrl: string;
        let cancelUrl: string;

        if (isWebCheckout) {
            if (!isApprovedBrowserRequest || !approvedWebOrigin) {
                return NextResponse.json(
                    {
                        error:
                            "This browser origin is not approved for checkout.",
                    },
                    { status: 403, headers },
                );
            }

            successUrl =
                `${approvedWebOrigin}/checkout` +
                "?payment_return=success" +
                "&session_id={CHECKOUT_SESSION_ID}";

            cancelUrl =
                `${approvedWebOrigin}/checkout` +
                "?payment_return=cancelled";
        } else {
            // Preserve the existing native iOS / Android return flow.
            const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;

            if (!baseUrl) {
                throw new Error(
                    "The checkout base URL is not configured.",
                );
            }

            const normalizedBaseUrl = baseUrl.replace(/\/+$/, "");

            successUrl =
                `${normalizedBaseUrl}/api/mobile/checkout/return` +
                "?session_id={CHECKOUT_SESSION_ID}";

            cancelUrl =
                `${normalizedBaseUrl}/api/mobile/checkout/cancel`;
        }

        console.info("[Spaazr Mobile Checkout]", {
            requestedPlatform: platform,
            requestOrigin,
            approvedWebOrigin,
            checkoutType: isWebCheckout ? "web" : "native",
            successUrl,
            cancelUrl,
        });

        const clerk = await clerkClient();

        const user = await clerk.users.getUser(
            authenticatedUser.userId,
        );

        const primaryEmail = user.emailAddresses.find(
            (email) => email.id === user.primaryEmailAddressId,
        );

        const customerEmail =
            primaryEmail?.emailAddress ??
            user.emailAddresses[0]?.emailAddress;

        if (!customerEmail) {
            return NextResponse.json(
                {
                    error:
                        "A verified email address is required to complete checkout.",
                },
                { status: 422, headers },
            );
        }

        const customerName =
            [user.firstName, user.lastName]
                .filter(Boolean)
                .join(" ") || "Customer";

        const session = await createCheckoutForCustomer({
            userId: authenticatedUser.userId,
            customerName,
            customerEmail,
            addressId: body.addressId,
            items,
            successUrl,
            cancelUrl,
        });

        return NextResponse.json(
            {
                checkoutUrl: session.url,
                sessionId: session.sessionId,
                orderNumber: session.orderNumber,
            },
            { status: 201, headers },
        );
    } catch (error) {
        console.error(
            "Mobile checkout session creation failed:",
            error,
        );

        const message =
            error instanceof Error
                ? error.message
                : "Unable to start checkout.";

        return NextResponse.json(
            { error: message },
            { status: 400, headers },
        );
    }
}
