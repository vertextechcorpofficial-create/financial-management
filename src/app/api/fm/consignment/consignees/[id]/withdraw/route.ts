import { write } from "../../_write";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return write(request, (await params).id, "withdraw");
}
