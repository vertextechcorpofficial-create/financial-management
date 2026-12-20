// Run: npm test  (or: node --import ./scripts/node-test-hooks.mjs --test src/lib/__tests__/no-written-in-directus-keys.test.ts)
// Directus keys belong in the server's settings only. A key written into the code travels with every copy of the code,
// and in browser files it ends up in the pages every visitor downloads. Browser code opens Directus files with
// fileLink() (src/lib/file-link.ts), which goes through the website's own /api/assets route and the server's key.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// SHA-256 fingerprints of Directus keys that were once written into the code; the keys themselves are not repeated here.
const KNOWN_KEY_FINGERPRINTS = new Set(["217dfd0087a5bde1aa9369fc1e0416404466cccd6ed57281a382f8f81da61f80"]);

type Source = { file: string; text: string; browser: boolean };

function sources(dir: string): Source[] {
  const found: Source[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__" && entry.name !== "node_modules") found.push(...sources(full));
    } else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      const text = readFileSync(full, "utf8");
      // A browser file starts with "use client"; the directive may follow a byte-order mark or a leading comment line.
      const browser = /^\s*["']use client["'];?\s*$/m.test(text.split("\n").slice(0, 5).join("\n"));
      found.push({ file: path.relative(SRC, full).split(path.sep).join("/"), text, browser });
    }
  }
  return found;
}

const ALL = sources(SRC);
const fingerprint = (value: string) => createHash("sha256").update(value).digest("hex");

test("no file contains a Directus key that was once written into the code", () => {
  const offenders = ALL.filter(({ text }) =>
    [...text.matchAll(/["'`]([A-Za-z0-9_-]{20,64})["'`]/g)].some((m) => KNOWN_KEY_FINGERPRINTS.has(fingerprint(m[1]))),
  ).map((s) => s.file);
  assert.deepEqual(offenders, [], `remove the written-in key from:\n  ${offenders.join("\n  ")}`);
});

test("no file falls back to a written-in value when the Directus key setting is missing", () => {
  const offenders = ALL.filter(({ text }) => /DIRECTUS_STATIC_TOKEN\s*(\|\||\?\?)\s*["'`][^"'`\n]+["'`]/.test(text)).map((s) => s.file);
  assert.deepEqual(offenders, [], `use the setting only (no written-in fallback) in:\n  ${offenders.join("\n  ")}`);
});

test("no browser file reads the Directus key setting", () => {
  const offenders = ALL.filter(({ browser, text }) => browser && /NEXT_PUBLIC_DIRECTUS_STATIC_TOKEN/.test(text)).map((s) => s.file);
  assert.deepEqual(offenders, [], `open files with fileLink() from "@/lib/file-link" instead in:\n  ${offenders.join("\n  ")}`);
});

test("the Treasury disbursement attachment previews and links go through fileLink()", () => {
  const files = [
    "modules/financial-management/treasury/disbursement/approval/ApprovalSubmodule.tsx",
    "modules/financial-management/treasury/disbursement/posting/PostingSubmodule.tsx",
    "modules/financial-management/treasury/disbursement/components/DisbursementDashboardTab.tsx",
    "modules/financial-management/treasury/disbursement/components/DisbursementViewSheet.tsx",
    "modules/financial-management/treasury/disbursement/components/VoucherDetailsSection.tsx",
  ];
  for (const file of files) {
    const text = ALL.find((s) => s.file === file)?.text ?? "";
    assert.ok(text, `${file} not found`);
    assert.match(text, /from ["']@\/lib\/file-link["']/, `${file} does not import fileLink`);
    assert.doesNotMatch(text, /\/assets\/\$\{/, `${file} still builds a direct <Directus>/assets/<id> link`);
  }
});
