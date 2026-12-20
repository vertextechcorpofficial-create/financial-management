// Run: npm test  (or: node --import ./scripts/node-test-hooks.mjs --test src/lib/__tests__/file-link.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileLink } from "../file-link";

const FILE_ID = "21b60837-5e2e-4bc7-9b54-ad8ced33df4b";

test("a Directus file id becomes the website's own file route", () => {
  assert.equal(fileLink(FILE_ID), `/api/assets?id=${FILE_ID}`);
  assert.equal(fileLink(FILE_ID.toUpperCase()), `/api/assets?id=${FILE_ID.toUpperCase()}`);
});

test("stored Directus paths are read the same way", () => {
  assert.equal(fileLink(`/assets/${FILE_ID}`), `/api/assets?id=${FILE_ID}`);
  assert.equal(fileLink(`assets/${FILE_ID}`), `/api/assets?id=${FILE_ID}`);
  assert.equal(fileLink(`/assets/${FILE_ID}?download`), `/api/assets?id=${FILE_ID}`);
});

test("download asks the route for an attachment", () => {
  assert.equal(fileLink(FILE_ID, { download: true }), `/api/assets?id=${FILE_ID}&download`);
});

test("anything that is not a Directus file is left as it is", () => {
  assert.equal(fileLink(""), "");
  assert.equal(fileLink(null), "");
  assert.equal(fileLink(undefined), "");
  assert.equal(fileLink("/uploads/users/photo.jpg"), "/uploads/users/photo.jpg");
  assert.equal(fileLink("https://example.com/logo.png"), "https://example.com/logo.png");
  assert.equal(fileLink("blob:http://localhost/abc"), "blob:http://localhost/abc");
});
