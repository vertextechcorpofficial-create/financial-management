import { directusFileResponse } from "@/lib/directus-file";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  return directusFileResponse(searchParams.get("id"));
}
