import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { cookies } from "next/headers";
import { COOKIE_NAME } from "@/lib/auth-utils";
import { ConsigneeFailure } from "@/modules/financial-management/consignment/consignees/server/directus";

export function validId(id: string) {
  if (!/^[1-9]\d*$/.test(id)) throw new ConsigneeFailure(400, "Invalid consignee ID.");
  return id;
}

// Spring still handles edits, submission and withdrawal.
export function write(request: Request, id: string, action?: "submit" | "withdraw") {
  return withConsignees(async () => {
    const path = "/" + validId(id) + (action ? "/" + action : "");
    const token = (await cookies()).get(COOKIE_NAME)?.value;
    const base = process.env.SPRING_API_BASE_URL?.replace(/\/+$/, "");
    const response = await fetch(base + "/api/consignment/consignees" + path, {
      method: request.method, cache: "no-store", body: await request.text(),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    });
    return new Response(response.body, { status: response.status, headers: {
      "Cache-Control": "no-store", "Content-Type": response.headers.get("content-type") || "application/json",
    } });
  });
}
