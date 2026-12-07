export async function readSceMappings(request) {
  return request("cgl_sce_mappings", { query: { limit: "-1", sort: "cgl_account,movement" } });
}
