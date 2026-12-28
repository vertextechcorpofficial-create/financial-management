import { enc, forget, get, num, patch, post, text } from "../../shared/api";

/**
 * Manages the barangay asset reference lists: barangays, offices, custodians, asset
 * classifications, and item types. User and module access belong in VOS User Management.
 */

type Row = Record<string, unknown>;

export interface AdminBarangay {
  id: number;
  code: string;
  name: string;
  status: string;
}

export interface AdminOffice {
  id: number;
  barangay_id: number;
  name: string;
  sort: number;
  status: string;
}

export interface AdminCustodian {
  id: number;
  barangay_id: number;
  full_name: string;
  position: string | null;
  status: string;
}

export interface AdminClassification {
  id: number;
  name: string;
  life_span_years: number | null;
  sort: number;
  status: string;
}

export interface AdminItemType {
  id: number;
  name: string;
  classification_id: number;
  status: string;
}

export interface AdminReferenceData {
  barangays: AdminBarangay[];
  offices: AdminOffice[];
  custodians: AdminCustodian[];
  classifications: AdminClassification[];
  itemTypes: AdminItemType[];
  /** how many records point at each row, keyed "kind:id". A non zero count blocks delete. */
  usage: Record<string, number>;
}

/* --------------------------------------------------------------- the reference lists */

function mapBarangay(row: Row): AdminBarangay {
  return { id: Number(row.id), code: text(row.code), name: text(row.name), status: text(row.status) };
}

function mapOffice(row: Row): AdminOffice {
  return { id: Number(row.id), barangay_id: Number(row.barangay_id), name: text(row.name), sort: Number(row.sort ?? 0), status: text(row.status) };
}

function mapCustodian(row: Row): AdminCustodian {
  return {
    id: Number(row.id),
    barangay_id: Number(row.barangay_id),
    full_name: text(row.full_name),
    position: (row.position as string) ?? null,
    status: text(row.status),
  };
}

function mapClassification(row: Row): AdminClassification {
  return {
    id: Number(row.id),
    name: text(row.name),
    life_span_years: num(row.life_span_years),
    sort: Number(row.sort ?? 0),
    status: text(row.status),
  };
}

function mapItemType(row: Row): AdminItemType {
  return { id: Number(row.id), name: text(row.name), classification_id: Number(row.classification_id), status: text(row.status) };
}

export async function listReferenceData(): Promise<AdminReferenceData> {
  const [barangays, offices, custodians, classifications, itemTypes] = await Promise.all([
    get<Row[]>("/items/brgy_barangay?sort=code&limit=-1&fields=id,code,name,status"),
    get<Row[]>("/items/brgy_office?sort=barangay_id,sort,name&limit=-1&fields=id,barangay_id,name,sort,status"),
    get<Row[]>("/items/brgy_custodian?sort=barangay_id,full_name&limit=-1&fields=id,barangay_id,full_name,position,status"),
    get<Row[]>("/items/brgy_classification?sort=sort,name&limit=-1&fields=id,name,life_span_years,sort,status"),
    get<Row[]>("/items/brgy_item_type?sort=name&limit=-1&fields=id,name,classification_id,status"),
  ]);
  return {
    barangays: (barangays ?? []).map(mapBarangay),
    offices: (offices ?? []).map(mapOffice),
    custodians: (custodians ?? []).map(mapCustodian),
    classifications: (classifications ?? []).map(mapClassification),
    itemTypes: (itemTypes ?? []).map(mapItemType),
    usage: await referenceUsageMap(),
  };
}

/* ------------------------------------------------- reference rows that point at each other

   Nothing in the database enforces these links, the columns are plain integers, so the guard
   has to live here: a row may only be deleted while no record points at it. Retire is the
   answer when something does, because the old record must keep reading the name it was
   registered with. */

const REFERENCE_TABLES: Record<ReferenceKind, string> = {
  barangay: "brgy_barangay",
  office: "brgy_office",
  custodian: "brgy_custodian",
  classification: "brgy_classification",
  item_type: "brgy_item_type",
};

const REFERENCE_LABELS: Record<ReferenceKind, string> = {
  barangay: "barangay",
  office: "office",
  custodian: "custodian",
  classification: "classification",
  item_type: "item type",
};

/** Every (table, column) pair that can point at a given kind. */
const DEPENDENTS: Record<ReferenceKind, { table: string; column: string; label: string }[]> = {
  barangay: [
    { table: "brgy_asset", column: "barangay_id", label: "asset" },
    { table: "brgy_office", column: "barangay_id", label: "office" },
    { table: "brgy_custodian", column: "barangay_id", label: "custodian" },
    { table: "brgy_count", column: "barangay_id", label: "physical count" },
  ],
  office: [{ table: "brgy_asset", column: "office_id", label: "asset" }],
  custodian: [{ table: "brgy_asset", column: "custodian_id", label: "asset" }],
  classification: [
    { table: "brgy_item_type", column: "classification_id", label: "item type" },
    { table: "brgy_asset", column: "classification_id", label: "asset" },
  ],
  item_type: [{ table: "brgy_asset", column: "item_type_id", label: "asset" }],
};

async function countRows(table: string, column: string, id: number): Promise<number> {
  const rows = await get<{ count?: { id?: number | string } }[]>(
    "/items/" + table + "?filter=" + enc({ [column]: { _eq: id } }) + "&aggregate[count]=id"
  ).catch(() => []);
  return Number(rows?.[0]?.count?.id ?? 0);
}

export interface ReferenceUsage {
  total: number;
  parts: { label: string; count: number }[];
}

export async function referenceUsage(kind: ReferenceKind, id: number): Promise<ReferenceUsage> {
  const parts = await Promise.all(
    DEPENDENTS[kind].map(async (d) => ({ label: d.label, count: await countRows(d.table, d.column, id) }))
  );
  return { total: parts.reduce((sum, p) => sum + p.count, 0), parts: parts.filter((p) => p.count > 0) };
}

/** One lookup per dependent pair, then the counts are handed out per row. */
async function referenceUsageMap(): Promise<Record<string, number>> {
  const map: Record<string, number> = {};
  const pairs: { kind: ReferenceKind; table: string; column: string; label: string }[] = [];
  for (const kind of REFERENCE_KINDS) for (const d of DEPENDENTS[kind]) pairs.push({ kind, ...d });
  await Promise.all(
    pairs.map(async (p) => {
      const rows = await get<{ [key: string]: unknown; count?: { id?: number | string } }[]>(
        "/items/" + p.table + "?groupBy[]=" + p.column + "&aggregate[count]=id&limit=-1"
      ).catch(() => []);
      for (const row of rows ?? []) {
        const id = Number(row[p.column]);
        if (!Number.isFinite(id) || id <= 0) continue;
        const key = p.kind + ":" + id;
        map[key] = (map[key] ?? 0) + Number(row.count?.id ?? 0);
      }
    })
  );
  return map;
}

/** Retire keeps the row, hides it from new records, and leaves old ones readable. */
export async function setReferenceStatus(kind: string, id: number, status: "active" | "inactive"): Promise<void> {
  const k = readKind(kind);
  if (!Number.isFinite(id) || id <= 0) throw new Error("A row id is required.");
  await patch("/items/" + REFERENCE_TABLES[k] + "/" + id, { status });
  forget("lookups:");
  forget("countAssets:");
}

export async function deleteReference(kind: string, id: number): Promise<void> {
  const k = readKind(kind);
  if (!Number.isFinite(id) || id <= 0) throw new Error("A row id is required.");
  const usage = await referenceUsage(k, id);
  if (usage.total > 0) {
    const parts = usage.parts.map((p) => p.count + " " + p.label + (p.count === 1 ? "" : "s")).join(", ");
    throw new Error(
      "This " + REFERENCE_LABELS[k] + " is still used by " + parts + ". Retire it instead, so those records keep their name."
    );
  }
  await fetchless(
    "/items/" + REFERENCE_TABLES[k] + "/" + id,
    "DELETE"
  );
  forget("lookups:");
  forget("countAssets:");
}

/** A delete that reports what went wrong, using the same client as the rest of the service. */
async function fetchless(path: string, method: "DELETE"): Promise<void> {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
  const token = process.env.DIRECTUS_STATIC_TOKEN ?? "";
  const res = await fetch(base.replace(/\/+$/, "") + path, {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { errors?: { message?: string }[] } | null;
    throw new Error(body?.errors?.[0]?.message ?? "The row could not be removed.");
  }
}

const REFERENCE_KINDS = ["barangay", "office", "custodian", "classification", "item_type"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export interface ReferenceInput {
  kind: string;
  id?: string | number | null;
  name?: string | null;
  code?: string | null;
  district?: string | null;
  contactPerson?: string | null;
  position?: string | null;
  barangayId?: string | number | null;
  classificationId?: string | number | null;
  lifeSpanYears?: string | number | null;
  sort?: string | number | null;
}

export interface SavedReference {
  kind: ReferenceKind;
  id: number;
  name: string;
  code: string | null;
}

function readKind(value: string): ReferenceKind {
  const kind = value as ReferenceKind;
  if (!REFERENCE_KINDS.includes(kind)) {
    throw new Error("Unknown list: " + (value || "(none)") + ". Use one of " + REFERENCE_KINDS.join(", ") + ".");
  }
  return kind;
}

/** Section 5: names are compared without case and without extra spaces. */
function normName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function cleanName(value: string | null | undefined, label: string): string {
  const name = text(value).trim().replace(/\s+/g, " ");
  if (!name) throw new Error("A " + label + " name is required.");
  return name;
}

function requireId(value: number | null, message: string): number {
  if (value === null || !Number.isFinite(value) || value <= 0) throw new Error(message);
  return value;
}

/** True when another row in the same scope already carries this name. */
async function nameTaken(
  collection: string,
  name: string,
  parent: { field: string; id: number } | null,
  excludeId: number | null,
  nameField = "name"
): Promise<boolean> {
  const query = parent
    ? "/items/" + collection + "?filter=" + enc({ [parent.field]: { _eq: parent.id } }) + "&fields=id," + nameField + "&limit=-1"
    : "/items/" + collection + "?fields=id," + nameField + "&limit=-1";
  const rows = await get<Row[]>(query);
  const wanted = normName(name);
  return (rows ?? []).some((row) => Number(row.id) !== Number(excludeId ?? 0) && normName(text(row[nameField])) === wanted);
}

/** Table 4: two barangays with the same code would produce the same asset IDs. */
async function barangayCodeTaken(code: string, excludeId: number | null): Promise<boolean> {
  const rows = await get<Row[]>("/items/brgy_barangay?fields=id,code&limit=-1");
  return (rows ?? []).some((row) => Number(row.id) !== Number(excludeId ?? 0) && text(row.code).trim().toUpperCase() === code);
}

function saved(kind: ReferenceKind, row: Row | null, fallbackId: number | null, name: string, code: string | null): SavedReference {
  return { kind, id: Number(row?.id ?? fallbackId ?? 0), name: text(row?.name) || name, code: code ?? (text(row?.code) || null) };
}

/**
 * Section 2: one editor for every list. A row is updated when an id arrives and inserted
 * otherwise. Nothing is ever deleted, because the guide keeps history for audit.
 */
export async function saveReference(input: ReferenceInput): Promise<SavedReference> {
  // the lists feed every screen, so they cannot outlive a change to them
  forget("lookups:");
  const kind = readKind(input.kind);
  const id = num(input.id);
  if (input.id !== undefined && input.id !== null && input.id !== "" && !id) {
    throw new Error("A valid row id is needed to update a row.");
  }

  if (kind === "barangay") {
    const name = cleanName(input.name, "barangay");
    const code = text(input.code).trim().toUpperCase();
    if (!code) throw new Error("A barangay code is required, for example BRG01.");
    if (await nameTaken("brgy_barangay", name, null, id)) throw new Error("Another barangay already uses the name " + name + ".");
    if (await barangayCodeTaken(code, id)) throw new Error("Another barangay already uses the code " + code + ".");
    const body: Row = { code, name };
    if (input.district !== undefined) body.district = text(input.district).trim() || null;
    if (input.contactPerson !== undefined) body.contact_person = text(input.contactPerson).trim() || null;
    const row = id ? await patch<Row>("/items/brgy_barangay/" + id, body) : await post<Row>("/items/brgy_barangay", body);
    return saved(kind, row ?? null, id, name, code);
  }

  if (kind === "office") {
    const name = cleanName(input.name, "office");
    const barangayId = requireId(num(input.barangayId), "An office must belong to a barangay.");
    if (await nameTaken("brgy_office", name, { field: "barangay_id", id: barangayId }, id)) {
      throw new Error("That barangay already has an office named " + name + ".");
    }
    const body: Row = { barangay_id: barangayId, name };
    if (input.sort !== undefined && input.sort !== null && input.sort !== "") body.sort = num(input.sort) ?? 0;
    const row = id ? await patch<Row>("/items/brgy_office/" + id, body) : await post<Row>("/items/brgy_office", body);
    return saved(kind, row ?? null, id, name, null);
  }

  if (kind === "custodian") {
    const name = cleanName(input.name, "custodian");
    const barangayId = requireId(num(input.barangayId), "A custodian must belong to a barangay.");
    if (await nameTaken("brgy_custodian", name, { field: "barangay_id", id: barangayId }, id, "full_name")) {
      throw new Error("That barangay already has a custodian named " + name + ".");
    }
    const body: Row = { barangay_id: barangayId, full_name: name, position: text(input.position).trim() || null };
    const row = id ? await patch<Row>("/items/brgy_custodian/" + id, body) : await post<Row>("/items/brgy_custodian", body);
    return saved(kind, row ?? null, id, name, null);
  }

  if (kind === "classification") {
    const name = cleanName(input.name, "classification");
    let lifeSpan: number | null = null;
    const raw = input.lifeSpanYears;
    if (raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "")) {
      const years = Number(raw);
      if (!Number.isFinite(years) || !Number.isInteger(years) || years < 1) {
        throw new Error("The life span must be a whole number of years, 1 or more.");
      }
      lifeSpan = years;
    }
    if (await nameTaken("brgy_classification", name, null, id)) {
      throw new Error("Another classification already uses the name " + name + ".");
    }
    const body: Row = { name };
    if (raw !== undefined) body.life_span_years = lifeSpan;
    if (input.sort !== undefined && input.sort !== null && input.sort !== "") body.sort = num(input.sort) ?? 0;
    const row = id ? await patch<Row>("/items/brgy_classification/" + id, body) : await post<Row>("/items/brgy_classification", body);
    return saved(kind, row ?? null, id, name, null);
  }

  const name = cleanName(input.name, "item type");
  const classificationId = requireId(num(input.classificationId), "Choose the classification this item type belongs to.");
  const classification = await get<Row[]>(
    "/items/brgy_classification?filter=" + enc({ id: { _eq: classificationId } }) + "&fields=id&limit=1"
  );
  if (!classification?.length) throw new Error("That classification does not exist. Add the classification first.");
  if (await nameTaken("brgy_item_type", name, { field: "classification_id", id: classificationId }, id)) {
    throw new Error("That classification already has an item type named " + name + ".");
  }
  const body: Row = { name, classification_id: classificationId };
  const row = id ? await patch<Row>("/items/brgy_item_type/" + id, body) : await post<Row>("/items/brgy_item_type", body);
  return saved(kind, row ?? null, id, name, null);
}
