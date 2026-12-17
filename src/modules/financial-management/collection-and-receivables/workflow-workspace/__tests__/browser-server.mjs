import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Collections &amp; Receivables Isolated Browser Test</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
const assets = {
  "/app.js": ["browser-dist/app.js", "text/javascript"],
  "/app.css": ["browser-dist/app.css", "text/css"],
};
createServer(async (request, response) => {
  if (request.url === "/" || request.url.startsWith("/fm/collection-and-receivables/")) {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(html);
    return;
  }
  const asset = assets[request.url];
  if (!asset) {
    response.writeHead(404);
    response.end();
    return;
  }
  try {
    const content = await readFile(new URL(asset[0], import.meta.url));
    response.writeHead(200, { "Content-Type": asset[1] });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end();
  }
}).listen(4178, "127.0.0.1", () =>
  console.log("Collections & Receivables isolated browser harness ready on 4178"),
);
