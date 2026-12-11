// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
/** True when two API paths address the same resource, i.e. they differ only in query parameters. */
export function sameResource(previous: string, next: string) {
  return previous.split("?")[0] === next.split("?")[0];
}
