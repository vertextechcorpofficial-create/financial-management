import { NextRequest, NextResponse } from "next/server";

const getSpringBaseUrl = () => {
    const url = process.env.SPRING_API_BASE_URL;
    return (url || "http://localhost:8080").replace(/\/$/, "");
};

export async function readDispatchPlans(token: string, request: NextRequest) {
    // 🚀 Automatically grabs the ?salesmanId=X&date=Y query parameters
    const queryString = request.nextUrl.search;

    // ⚠️ Ensure this matches the @GetMapping path in your Spring Boot CollectionController
    const targetUrl = `${getSpringBaseUrl()}/api/v1/collections/dispatch-plans${queryString}`;

    try {
        const springRes = await fetch(targetUrl, {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            cache: "no-store",
        });

        if (!springRes.ok) {
            const errorText = await springRes.text();
            throw new Error(errorText || `Spring GET Error: ${springRes.status}`);
        }

        const data = await springRes.json();
        return NextResponse.json(data);
    } catch (err: unknown) {
        console.error("[BFF GET Dispatch Plans Exception]:", err);
        return NextResponse.json({
            message: "BFF Error fetching Dispatch Plans",
            detail: (err instanceof Error ? err.message : String(err))
        }, { status: 502 });
    }
}