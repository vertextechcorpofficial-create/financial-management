import { z } from "zod";
import { reviewMemberFile } from "@/modules/financial-management/cooperative/members/server/document-verification";
import { memberRouteId, missingMemberId, withMembers } from "../../../../_response";

const review = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("VERIFIED") }),
  z.strictObject({ decision: z.literal("REJECTED"), reason: z.string().trim().min(1).max(500) }),
]);

export async function POST(request: Request, { params }: { params: Promise<{ userId: string; documentId: string }> }) {
  return withMembers(async actor => {
    const { userId, documentId } = await params;
    const id = memberRouteId(userId);
    if (!id || !/^[a-f0-9]{64}$/.test(documentId)) return missingMemberId();
    const body = review.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ message: "Choose a valid decision and include a reason for rejection (1–500 characters)." }, { status: 400 });
    const input = body.data;
    return Response.json(await reviewMemberFile(id, documentId, actor, input.decision,
      input.decision === "REJECTED" ? input.reason : undefined));
  });
}
