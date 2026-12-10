import {NextRequest, NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {
    dependencyErrorResponse,
    fetchSpringGetWithRetry,
    getSpringBaseUrl,
    isAbortError,
    readResponseBody,
    springErrorResponse,
} from "@/modules/financial-management/treasury/server/spring";

const SPRING_TIMEOUT_MS = 15_000;

export async function readUnpaidInvoices(token: string, request: NextRequest) {
    const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/unpaid-invoices${request.nextUrl.search}`;
    const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();

    try {
        const {response, requestId: upstreamRequestId} = await fetchSpringGetWithRetry(
            targetUrl,
            token,
            requestId,
            SPRING_TIMEOUT_MS,
        );
        const payload = await readResponseBody(response);

        if (!response.ok) {
            return springErrorResponse(
                response.status,
                payload,
                `Spring GET Error: ${response.status}`,
                upstreamRequestId,
            );
        }

        return NextResponse.json(payload, {headers: {"X-Request-Id": upstreamRequestId}});
    } catch (error: unknown) {
        console.error("[BFF GET Ledger Exception]", {requestId, error});

        if (isAbortError(error)) {
            return dependencyErrorResponse(
                504,
                "SPRING_TIMEOUT",
                "The unpaid invoice service took too long to respond. Please retry.",
                requestId,
            );
        }

        return dependencyErrorResponse(
            503,
            "SPRING_UNAVAILABLE",
            "The unpaid invoice service is temporarily unavailable. Please retry.",
            requestId,
        );
    }
}
