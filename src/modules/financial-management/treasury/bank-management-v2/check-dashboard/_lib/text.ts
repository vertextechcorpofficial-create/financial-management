import { Buffer } from "node:buffer";

/**
 * Directus rows for `bank_checks` and `bank_names` were written through a cp1252 hop, so a
 * character such as an ellipsis arrives as "ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦". Undo the hop until the text stops
 * changing or stops being valid UTF-8. The real fix is a data repair at the source.
 */
const CP1252: Record<string, number> = {
  "\u20ac": 0x80,
  "\u201a": 0x82,
  "\u0192": 0x83,
  "\u201e": 0x84,
  "\u2026": 0x85,
  "\u2020": 0x86,
  "\u2021": 0x87,
  "\u02c6": 0x88,
  "\u2030": 0x89,
  "\u0160": 0x8a,
  "\u2039": 0x8b,
  "\u0152": 0x8c,
  "\u017d": 0x8e,
  "\u2018": 0x91,
  "\u2019": 0x92,
  "\u201c": 0x93,
  "\u201d": 0x94,
  "\u2022": 0x95,
  "\u2013": 0x96,
  "\u2014": 0x97,
  "\u02dc": 0x98,
  "\u2122": 0x99,
  "\u0161": 0x9a,
  "\u203a": 0x9b,
  "\u0153": 0x9c,
  "\u017e": 0x9e,
  "\u0178": 0x9f,
};

const MOJIBAKE = /[\u00c2\u00c3\u00e2][\u0080-\u00ff\u0152-\u0178\u2018-\u2122\u20ac]/;

function toBytes(value: string): Buffer | null {
  const bytes = Buffer.alloc(value.length);
  for (let index = 0; index < value.length; index += 1) {
    const mapped = CP1252[value[index]];
    const code = value.charCodeAt(index);
    if (mapped !== undefined) bytes[index] = mapped;
    else if (code < 0x100) bytes[index] = code;
    else return null;
  }
  return bytes;
}

/** Human text for display, or null when nothing readable is left. */
export function repairLegacyText(value: string | null | undefined): string | null {
  if (!value) return null;
  let current = value;
  for (let pass = 0; pass < 4 && MOJIBAKE.test(current); pass += 1) {
    const bytes = toBytes(current);
    if (!bytes) break;
    const decoded = bytes.toString("utf8");
    if (decoded.includes("\ufffd") || decoded === current) break;
    current = decoded;
  }
  const collapsed = current.replace(/\s+/g, " ").trim();
  return collapsed && /[\p{L}\p{N}]/u.test(collapsed) ? collapsed : null;
}
