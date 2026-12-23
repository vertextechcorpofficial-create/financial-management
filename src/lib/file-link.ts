// The address a page uses to show or download a Directus file.
//
// A browser sends no Directus token, so a direct <Directus address>/assets/<id> link works only while Directus lets
// anyone read files. fileLink() points at the website's own GET /api/assets?id=<id> instead, which checks the sign-in
// and fetches the file with the server's token. Safe to import in browser code (no server-only imports).
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORED_PATH = /^\/?assets\/([^/?#]+)(?:[?#].*)?$/;

/**
 * A Directus file id (or a stored "/assets/<id>" path) becomes "/api/assets?id=<id>", with "&download" when asked.
 * Anything else (empty, full addresses, other paths, blob: previews) is returned as it is.
 */
export function fileLink(value: string | null | undefined, options?: { download?: boolean }): string {
  if (!value) return "";
  const id = FILE_ID.test(value) ? value : value.match(STORED_PATH)?.[1];
  if (!id || !FILE_ID.test(id)) return value;
  return `/api/assets?id=${id}${options?.download ? "&download" : ""}`;
}
