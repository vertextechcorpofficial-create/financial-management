import { NextResponse } from "next/server";

export interface PostPouchBody {
    arrivalDate?: string;
}

const getSpringBaseUrl = () => {
    const url = process.env.SPRING_API_BASE_URL;
    return (url || "http://localhost:8080").replace(/\/$/, "");
};

const extractSpringErrorMessage = (text: string): string => {
    if (!text.trim()) return "";
    try {
        const parsed = JSON.parse(text) as { message?: unknown; detail?: unknown; error?: unknown } | null;
        return [parsed?.message, parsed?.detail, parsed?.error].find(
            (value): value is string => typeof value === "string" && value.trim().length > 0
        ) ?? "";
    } catch {
        return /^\s*</.test(text) ? "" : text.trim().slice(0, 500);
    }
};

export async function runPostPouch(token: string, id: string, body: PostPouchBody = {}) {
    const pouchId = id;
    const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/${pouchId}/post`;
    const payload: PostPouchBody = body.arrivalDate ? {arrivalDate: body.arrivalDate} : {};

    try {
        const springRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            cache: "no-store",
        });

        const textResponse = await springRes.text().catch(() => "");

        if (!springRes.ok) {
            const springMessage = extractSpringErrorMessage(textResponse);
            const message = springMessage || `The collection posting service refused the request (HTTP ${springRes.status}).`;
            console.error(`[Spring POST Post-Pouch Error] Status: ${springRes.status}`, textResponse);
            return NextResponse.json(
                {message, detail: springMessage || textResponse || message},
                {status: springRes.status},
            );
        }

        let data;
        try {
            data = textResponse ? JSON.parse(textResponse) : { success: true };
        } catch {
            data = { success: true, message: textResponse };
        }

        return NextResponse.json(data);
    } catch (err: unknown) {
        console.error(`[BFF POST Post-Pouch Exception for ID ${pouchId}]:`, err);
        return NextResponse.json({
            message: "The collection posting service is temporarily unavailable. Please retry.",
            detail: (err instanceof Error ? err.message : String(err))
        }, { status: 502 });
    }
}
