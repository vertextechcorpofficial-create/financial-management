import { withConsignees } from "@/modules/financial-management/consignment/consignees/server/access";
import { ConsigneeFailure } from "@/modules/financial-management/consignment/consignees/server/directus";
import { z } from "zod";

export function GET(request: Request) {
  return withConsignees(async () => {
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    const code = params.get("provinceCode");
    if ((kind !== "cities" && kind !== "provinces") || (code !== null && !/^\d{9,10}$/.test(code)))
      throw new ConsigneeFailure(400, "Invalid address selection.");
    const path = kind === "provinces" ? "provinces" : (code ? "provinces/" + code + "/" : "") + "cities-municipalities";
    const response = await fetch("https://psgc.gitlab.io/api/" + path + ".json", {
      next: { revalidate: 86400 }, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new ConsigneeFailure(502, "Address options unavailable.");
    return z.array(z.object({ code: z.string(), name: z.string(), provinceCode: z.union([z.string(), z.literal(false)]).nullish().transform(code => code || undefined) }))
      .parse(await response.json()).sort((a,b) => a.name.localeCompare(b.name));
  });
}
