const parse = value => typeof value === "string" ? JSON.parse(value) : value;

// Corrections are append-only: select the latest assertion before applying its
// external date, never resurrect an older filing after a later correction.
export function filingDocumentsAtDate(documents, events, entries, asOf) {
  if (documents == null) return documents;
  const latest = new Map();
  for (const event of [...events].filter(row => ["gift_document", "cgt_filing"].includes(row.action))
    .sort((a, b) => Number(a.id) - Number(b.id))) {
    const doc = parse(event.after_state);
    if (!doc || typeof doc !== "object") continue;
    const key = String(event.entry_id ?? event.entryId ?? doc.entry_id ?? "");
    const entry = entries.find(row => row.id === key || `journal:${row.no}` === key || row.no === Number(doc.journalNo));
    if (entry) latest.set(entry.id, { doc, recorded: String(event.occurred_at ?? event.occurredAt ?? "").slice(0, 10) });
  }
  const output = {};
  for (const entry of entries) {
    if (entry.date > asOf) continue;
    const selected = latest.get(entry.id);
    const doc = selected?.doc ?? documents[entry.id] ?? documents[`journal:${entry.no}`];
    if (!doc) continue;
    const effective = doc.filedOn || selected?.recorded;
    if (effective && effective > asOf) continue;
    // Match the document reader's evidence requirement, including legacy rows.
    const value = doc.status === "filed-manually" && !doc.evidenceFileId ? { ...doc, status: "reference-only" } : doc;
    output[entry.id] = value;
    output[`journal:${entry.no}`] = value;
  }
  return output;
}
