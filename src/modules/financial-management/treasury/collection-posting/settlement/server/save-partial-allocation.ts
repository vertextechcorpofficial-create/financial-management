import { NextResponse } from "next/server";

const getSpringBaseUrl = () => {
    const url = process.env.SPRING_API_BASE_URL;
    return (url || "http://localhost:8080").replace(/\/$/, "");
};

export async function runSavePartialAllocation(token: string, id: string, body: unknown) {
    const collectionId = id;
    const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/${collectionId}/allocate/partial`;

    try {
        const springRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body),
        });

        if (!springRes.ok) {
            const errorText = await springRes.text();
            console.error(`[Spring Boot POST Partial Allocate Error] Status: ${springRes.status}`, errorText);

            let errorMessage = errorText || `Spring Boot rejected with status: ${springRes.status}`;
            try {
                const parsed = JSON.parse(errorText) as { detail?: string; message?: string; error?: string };
                errorMessage = parsed.detail || parsed.message || parsed.error || errorMessage;
            } catch {
                // Preserve plain-text Spring errors.
            }

            return NextResponse.json({ message: errorMessage }, { status: springRes.status });
        }

        const result = await springRes.text();
        return new NextResponse(result, {
            status: 200,
            headers: { "Content-Type": "text/plain" }
        });
    } catch (err: unknown) {
        console.error("[BFF POST Partial Allocate Exception]:", err);
        return NextResponse.json({
            message: "BFF Error",
            detail: (err instanceof Error ? err.message : String(err))
        }, { status: 502 });
    }
}
