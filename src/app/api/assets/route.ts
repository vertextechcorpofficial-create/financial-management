import { directusFileResponse } from "@/lib/directus-file";

// GET /api/assets?id=<Directus file id>[&download&width=…] — serves a Directus file to a signed-in page.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  return directusFileResponse(searchParams.get("id"), searchParams);
}
