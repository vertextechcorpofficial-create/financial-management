import { randomUUID } from "node:crypto";
import { deriveAdjustment, draftProblems, SHORT_REASONS, EXCESS_DISPOSITIONS, SHORTAGE_TREATMENTS, draftCheckType } from "./draft-rules.js";

export function check(ok, message, status = 409) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const flag = (v) => Number(v?.data?.[0] ?? v) === 1;
const cents = (v) => {
  const n = Number(v) * 100;
  return v != null &&
    Number.isSafeInteger(Math.round(n)) &&
    Math.abs(Math.round(n) - n) < 0.00001
    ? Math.round(n)
    : null;
};
const parse = (x) => (typeof x === "string" ? JSON.parse(x) : x);
const prefix = "ar_collection_";
const ids = (field, values) => ({ [field]: { _in: values } });
export async function execute(request, actor, path, method, query, body) {
  const read = async (table, fields, filter = {}, options = {}) => {
    const params = new URLSearchParams({
      fields,
      filter: JSON.stringify(filter),
      limit: "-1",
      ...options,
    });
    const rows = await request("items/" + table + "?" + params);
    check(Array.isArray(rows), "Directus lookup unavailable.", 503);
    return rows;
  };
  const single = async (...args) => {
    const rows = await read(...args);
    return rows.length === 1 ? rows[0] : null;
  };
  const user = await single(
    "user",
    "user_id,role,isAdmin,is_deleted,is_blocked,separation_date,company_id,user_fname,user_lname",
    { user_id: actor },
  );
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
  }).format(new Date());
  check(
    user &&
      !flag(user.is_deleted) &&
      !flag(user.is_blocked) &&
      (!user.separation_date ||
        String(user.separation_date).slice(0, 10) > date),
    "Inactive session.",
    401,
  );
  const admin = user.role === "ADMIN" || flag(user.isAdmin);
  const base = "/fm/collection-and-receivables";
  const system = await single("subsystems", "id", {
    slug: "fm",
    status: "active",
  });
  check(system, "Subsystem unavailable.", 403);
  const modules = await read("modules", "id,parent_module_id,base_path", {
    subsystem_id: system.id,
    status: "active",
    ...ids("base_path", [base, base + "/collection-entries"]),
  });
  const parent = modules.find((m) => m.base_path === base);
  const leaf = modules.find(
    (m) =>
      m.base_path === base + "/collection-entries" &&
      m.parent_module_id === parent?.id,
  );
  check(
    parent &&
      leaf &&
      (admin ||
        (await single("user_access_modules", "module_id", {
          module_id: leaf.id,
          user_id: actor,
        }))),
    "Collection Entries access required.",
    403,
  );
  const settings = await single(prefix + "settings", "pilot_company,enabled", {
    id: "pilot",
  });
  const company = settings?.pilot_company;
  check(
    company &&
      (Number(user.company_id) === company || (admin && !user.company_id)),
    "Company unavailable.",
    403,
  );
  const context = {
    actor,
    company,
    date,
    collector: [user.user_fname, user.user_lname].filter(Boolean).join(" "),
    enabled: flag(settings.enabled),
  };
  if (path === "context") return context;
  check(context.enabled, "Pilot disabled.", 503);

  async function customers(customerId) {
    const policies = await read(
      prefix + "customer_policies",
      "customer_id,full_payment,credit_hold,atc,excess_policy,pilot_sources",
      {
        company_id: company,
        active: true,
        ...(customerId ? { customer_id: customerId } : {}),
      },
    );
    if (!policies.length) return [];
    const rows = await read(
      "customer",
      "id,customer_name,customer_code,customer_tin",
      ids(
        "id",
        policies.map((p) => p.customer_id),
      ),
    );
    return rows.map((c) => {
      const matches = policies.filter((p) => p.customer_id === c.id);
      check(matches.length === 1, "Ambiguous customer policy.");
      const p = matches[0];
      return {
        id: c.id,
        name: c.customer_name,
        code: c.customer_code,
        tin: c.customer_tin,
        fullPayment: flag(p.full_payment),
        creditHold: flag(p.credit_hold),
        atc: p.atc,
        excessPolicy: p.excess_policy,
        sources: parse(p.pilot_sources),
      };
    });
  }
  async function customer(id) {
    const [row] = await customers(id);
    check(row, "Select an eligible customer.", 422);
    return row;
  }
  async function memos(c, type) {
    if (!c.sources.memos?.length) return [];
    const rows = await read(
      "customers_memo",
      "id,memo_number,amount,applied_amount,created_at",
      {
        customer_id: c.id,
        type,
        status: "APPROVED",
        deleted_at: { _null: true },
        ...ids("id", c.sources.memos),
      },
    );
    return rows.flatMap((row) => {
      const total = cents(row.amount),
        used = cents(row.applied_amount || 0);
      return total !== null && used !== null && total > used
        ? [
            {
              id: row.id,
              label: row.memo_number,
              kind: type === 1 ? "memo" : "debit",
              available: total - used,
              date: row.created_at ? String(row.created_at).slice(0, 10) : null,
            },
          ]
        : [];
    });
  }
  async function credits(c) {
    const result = await memos(c, 1);
    if (c.sources.returns?.length) {
      const rows = await read(
        "sales_return",
        "return_id,return_number,total_amount,isPosted,isReceived",
        {
          customer_code: c.code,
          status: "Approved",
          deleted_at: { _null: true },
          ...ids("return_id", c.sources.returns),
        },
      );
      const used = await read(
        "sales_invoice_sales_return",
        "return_no,amount",
        ids("return_no", c.sources.returns),
      );
      for (const row of rows) {
        const amounts = used
          .filter((x) => x.return_no === row.return_id)
          .map((x) => cents(x.amount));
        const total = cents(row.total_amount);
        if (
          !flag(row.isPosted) ||
          !flag(row.isReceived) ||
          total === null ||
          amounts.includes(null)
        )
          continue;
        const available = total - amounts.reduce((a, b) => a + b, 0);
        if (available > 0)
          result.push({
            id: row.return_id,
            label: row.return_number,
            kind: "return",
            available,
            date: row.return_date ? String(row.return_date).slice(0, 10) : null,
          });
      }
    }
    return result.map((item) => ({ ...item, customerId: c.id, customerCode: c.code }));
  }
  async function open(c, draftId) {
    const result = await memos(c, 2);
    const invoices = c.sources.invoices;
    if (!invoices?.length) return result;
    const filter = ids("invoice_id", invoices);
    const [rows, reserved, links, details, penalties, ...deductions] = await Promise.all([
      read(
        "sales_invoice",
        "invoice_id,invoice_no,gross_amount,discount_amount,vat_amount,net_amount,payment_status,transaction_status,isPosted,invoice_date,due_date",
        { ...filter, customer_code: c.code },
        { sort: "invoice_date" },
      ),
      read(prefix + "invoice_reservations", "draft_id,invoice_id", filter),
      read("collection_invoices", "invoice_id,collection_id,amount", filter),
      read("collection_details", "invoice_id,collection_id,amount", filter),
      read(prefix + "invoice_penalties", "invoice_id,assessed_cents,paid_cents", filter),
      read("sales_invoice_payments", "invoice_id,paid_amount", filter),
      read(
        "sales_invoice_sales_return",
        "invoice_no,amount",
        ids("invoice_no", invoices),
      ),
      read("customer_memo_invoices", "invoice_id,amount", filter),
    ]);
    const blocked = new Set(
      reserved.filter((r) => r.draft_id !== draftId).map((r) => r.invoice_id),
    );
    const claims = [...links, ...details];
    if (claims.length) {
      const pouches = await read(
        "collection",
        "id,docNo,isPosted,isCancelled",
        ids("id", [...new Set(claims.map((x) => x.collection_id))]),
      );
      for (const line of claims) {
        const p = pouches.find((x) => x.id === line.collection_id);
        if (
          !p ||
          (!flag(p.isPosted) &&
            (/^(CP|PP)-/i.test(p.docNo) ||
              (!flag(p.isCancelled) && Number(line.amount) > 0)))
        )
          blocked.add(line.invoice_id);
      }
    }
    const penaltyOpenByInvoice = new Map();
    for (const row of penalties) {
      const open = Math.max(0, (Number(row.assessed_cents) || 0) - (Number(row.paid_cents) || 0));
      penaltyOpenByInvoice.set(row.invoice_id, (penaltyOpenByInvoice.get(row.invoice_id) || 0) + open);
    }
    const lastByInvoice = new Map();
    {
      const allocs = await read(prefix + "receipt_allocations", "receipt_id,source_id", {
        kind: { _eq: "invoice" },
        ...ids("source_id", invoices),
      });
      const recIds = [...new Set(allocs.map((a) => a.receipt_id))];
      const recs = recIds.length
        ? await read(prefix + "receipts", "id,cr_no,business_date,shortage_reason", {
            ...ids("id", recIds),
            status: { _eq: "Posted" },
          })
        : [];
      const recMap = new Map(recs.map((r) => [r.id, r]));
      for (const a of allocs) {
        const rec = recMap.get(a.receipt_id);
        if (!rec) continue;
        const cur = lastByInvoice.get(a.source_id);
        if (
          !cur ||
          String(rec.business_date) > String(cur.date) ||
          (String(rec.business_date) === String(cur.date) && String(rec.cr_no) > String(cur.crNo))
        )
          lastByInvoice.set(a.source_id, {
            crNo: rec.cr_no,
            date: rec.business_date,
            shortageReason: rec.shortage_reason || null,
          });
      }
    }
    for (const row of rows) {
      const id = row.invoice_id,
        gross = cents(row.gross_amount),
        discount = cents(row.discount_amount || 0);
      const used = deductions
        .flat()
        .filter((x) => (x.invoice_id ?? x.invoice_no) === id)
        .map((x) => cents(x.paid_amount ?? x.amount));
      const heldByOther = reserved.some((r) => r.invoice_id === id && r.draft_id !== draftId);
      const legacyClaimed = claims.some((x) => x.invoice_id === id) && blocked.has(id);
      if (
        legacyClaimed ||
        !flag(row.isPosted) ||
        row.transaction_status !== "Posted" ||
        !["unpaid", "partial", "partially paid"].includes(
          String(row.payment_status).toLowerCase(),
        ) ||
        gross === null ||
        discount === null ||
        used.includes(null)
      )
        continue;
      const available = gross - discount - used.reduce((a, b) => a + b, 0);
      const penaltyOpen = penaltyOpenByInvoice.get(id) || 0;
      if ((available > 0 || penaltyOpen > 0) && !legacyClaimed)
        result.push({
          id,
          kind: "invoice",
          label: row.invoice_no,
          available: Math.max(0, available),
          penaltyOpen,
          gross,
          discount,
          vatIncluded: cents(row.vat_amount || 0) || 0,
          date: row.invoice_date,
          dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
          held: heldByOther,
          heldDraftId:
            reserved.find((r) => r.invoice_id === id && r.draft_id !== draftId)?.draft_id || null,
          lastCollection: lastByInvoice.get(id) || null,
        });
    }
    return result;
  }

  async function owned(id) {
    const rows = await read(
      prefix + "drafts",
      "id,revision,pouch_id,customer_id,remarks,invoice_reservations.id,invoice_reservations.invoice_id,draft_items,draft_payments,draft_credits,draft_withholdings",
      {
        status: "Draft",
        pouch_id: { company_id: company, collector_id: actor },
        ...(id ? { id } : {}),
      },
      { sort: "-updated_at" },
    );
    if (id) check(rows.length === 1, "Draft unavailable.", 404);
    return rows;
  }
  const methods = () =>
    read("payment_methods", "method_id,method_name,coa_id", { isActive: 1 });
  const [resource, id] = path.split("/");
  const search = query.q?.toLowerCase() || "";
  if (resource === "draft-check") {
    const draft = body || {};
    const c = draft.customerId ? await customer(draft.customerId) : null;
    const allMethods = await methods();
    const paymentMethod = draft.payment?.methodId ? allMethods.find((x) => x.method_id === draft.payment.methodId) || null : null;
    let problems = ["No customer selected."];
    let openOptions = [];
    let creditOptions = [];
    let suggested = 0;
    let ratePercent = null;
    if (c) {
      openOptions = await open(c, draft.id || undefined);
      creditOptions = await credits(c);
      const derived = deriveAdjustment(draft);
      const draftForCheck = { ...draft, excess: derived.excess, shortage: derived.shortage };
      problems = draftProblems(draftForCheck, {
        customer: c,
        openItems: openOptions,
        heldItems: new Set(openOptions.filter((x) => x.held).map((x) => `${x.kind}:${x.id}`)),
        credits: creditOptions,
        paymentMethod,
      });
      if (c.atc) {
        const rates = await read("tax_withholding_rates", "rate_id,atc_code,rate,effective_from", {
          company_id: company, atc_code: c.atc, effective_from: { _lte: date },
        }, { sort: "-effective_from" });
        const row = rates[0];
        if (row) {
          const rawRate = Number(row.rate);
          if (Number.isFinite(rawRate)) {
            ratePercent = rawRate <= 1 ? rawRate * 100 : rawRate;
            const openByKey = new Map(openOptions.map((x) => [`${x.kind}:${x.id}`, x]));
            let total = 0;
            for (const line of draft.items || []) {
              const item = openByKey.get(`${line.kind}:${line.id}`);
              if (!item) continue;
              const gross = Number(item.gross || item.available || 0);
              const discount = Number(item.discount || 0);
              const principalPortion = Math.max(0, (line.amount || 0) - Math.min(item.penaltyOpen || 0, line.amount || 0));
              const base = Math.max(0, Math.round((gross - discount) * principalPortion / Math.max(1, item.available || 1)));
              total += Math.round(base * ratePercent / 100);
            }
            suggested = total;
          }
        }
      }
    }
    return {
      problems,
      checkType: draftCheckType(draft, date),
      suggestedCwt: suggested,
      suggestedRate: ratePercent,
    };
  }
  switch (resource) {
    case "customers":
      return (await customers(Number(id)))
        .filter((c) => (c.name + " " + c.code).toLowerCase().includes(search))
        .map((c) => ({ ...c, sources: undefined }));
    case "open-items":
      if (query.draftId) await owned(query.draftId);
      return open(await customer(query.customerId), query.draftId);
    case "pending-memos": {
      const c = await customer(query.customerId);
      if (!c.sources.memos?.length) return [];
      const rows = await read("customers_memo", "id,memo_number,status", {
        customer_id: c.id,
        type: 1,
        status: { _neq: "APPROVED" },
        deleted_at: { _null: true },
        ...ids("id", c.sources.memos),
      });
      return rows.map((r) => ({ id: r.id, label: r.memo_number, status: r.status }));
    }
    case "credits": {
      if (!id) return credits(await customer(query.customerId));
      const rows = await Promise.all((await customers()).map(credits));
      return rows.flat().filter((x) => x.label.toLowerCase().includes(search));
    }
    case "payment-methods": {
      const rows = await methods();
      const keys = rows.map((x) => x.coa_id).filter(Boolean);
      const accounts = keys.length
        ? await read(
            "chart_of_accounts",
            "coa_id,gl_code,account_title",
            ids("coa_id", keys),
          )
        : [];
      return rows.map((x) => ({
        ...x,
        ...accounts.find((a) => a.coa_id === x.coa_id),
      }));
    }
    case "withholding-rates":
      return read(
        "tax_withholding_rates",
        "rate_id,atc_code,rate,effective_from",
        {
          company_id: company,
          effective_from: { _lte: date },
          atc_code: { _nnull: true },
        },
        { sort: "-effective_from" },
      );
    case "drafts":
      break;
    default:
      check(false, "Unknown request.", 404);
  }
  if (!id && method === "GET") {
    const rows = await owned();
    const names = rows.length
      ? await read(
          "customer",
          "id,customer_name",
          ids(
            "id",
            rows.map((x) => x.customer_id),
          ),
        )
      : [];
    return rows.map((x) => ({
      id: x.id,
      revision: x.revision,
      customer_name: names.find((c) => c.id === x.customer_id)?.customer_name,
      remarks: x.remarks,
      pouch_id: x.pouch_id,
    }));
  }
  const current = id ? (await owned(id))[0] : null;
  const snapshot = async () =>
    parse(
      (
        await single(prefix + "draft_history", "snapshot", {
          id: id + ":" + current.revision,
        })
      ).snapshot,
    );
  if (method === "GET")
    return { ...(await snapshot()), id, revision: current.revision };
  if (current)
    check(
      current.revision === body.revision,
      "Draft changed. Reload before editing.",
    );
  const revision = (current?.revision || 0) + 1;
  const deleting = method === "DELETE";
  let draftId = id;
  const now = new Date().toISOString();
  const changes = {
    revision,
    updated_at: now,
    status: deleting ? "Deleted" : "Draft",
  };
  if (!current) {
    const key = "CRD-" + date.slice(0, 4) + "-";
    const [latest] = await read(
      prefix + "drafts",
      "id",
      { id: { _starts_with: key } },
      { sort: "-id", limit: "1" },
    );
    const seq = latest ? Number(latest.id.slice(key.length)) + 1 : 1;
    check(seq <= 99999, "Draft number range exhausted.");
    draftId = key + String(seq).padStart(5, "0");
    changes.id = draftId;
    changes.excess_cents = changes.shortage_cents = 0;
    const pouch = [company, actor, date].join(":");
    const existing = await single(prefix + "pouches", "id", {
      id: pouch,
      company_id: company,
      collector_id: actor,
      business_date: date,
    });
    changes.pouch_id = existing
      ? pouch
      : {
          id: pouch,
          company_id: company,
          collector_id: actor,
          business_date: date,
        };
  }
  const old = current?.invoice_reservations || [];
  const selected = deleting
    ? []
    : body.items.filter((x) => x.kind === "invoice").map((x) => x.id);
  changes.invoice_reservations = {
    create: selected
      .filter((x) => !old.some((r) => r.invoice_id === x))
      .map((invoice_id) => ({ id: randomUUID(), invoice_id })),
    delete: old
      .filter((r) => !selected.includes(r.invoice_id))
      .map((x) => x.id),
  };
  if (!deleting) {
    const c = await customer(body.customerId);
    const { payment, withholding } = body;
    const allMethods = await methods();
    const paymentMethod = payment.methodId ? allMethods.find((x) => x.method_id === payment.methodId) || null : null;
    if (payment.methodId) check(paymentMethod, "Invalid payment method.", 422);
    const creditOptions = await credits(c);
    const openOptions = await open(c, id);
    const heldItems = new Set(openOptions.filter((x) => x.held).map((x) => `${x.kind}:${x.id}`));
    const rawDraft = { ...(body || {}), payment, withholding };
    if (rawDraft.excess?.disposition) check(EXCESS_DISPOSITIONS.includes(rawDraft.excess.disposition), "Invalid excess disposition.", 422);
    if (rawDraft.shortage?.reason) check(SHORT_REASONS.includes(rawDraft.shortage.reason), "Invalid shortage reason.", 422);
    if (rawDraft.shortage?.treatment) check(SHORTAGE_TREATMENTS.includes(rawDraft.shortage.treatment), "Invalid shortage treatment.", 422);
    const derived = deriveAdjustment(rawDraft);
    const draftForCheck = { ...(body || {}), payment, withholding, excess: derived.excess, shortage: derived.shortage };
    const problems = draftProblems(draftForCheck, {
      customer: c,
      openItems: openOptions,
      heldItems,
      credits: creditOptions,
      paymentMethod,
    });
    check(problems.length === 0, problems[0] || "Draft is not valid.", problems.length ? 409 : 200);
    changes.excess_cents = derived.excess?.amount || 0;
    changes.shortage_cents = derived.shortage?.amount || 0;
    changes.disposition = derived.excess?.disposition || null;
    changes.treatment = derived.shortage?.treatment || null;
    changes.reason = derived.shortage?.reason || null;
    changes.customer_id = c.id;
    changes.remarks = body.remarks;
    const replace = (name, rows) => {
      changes[name] = {
        create: rows.map((x) => ({ ...x, id: randomUUID() })),
        delete: current?.[name] || [],
      };
    };
    const line = (x) => ({
      kind: x.kind,
      source_id: x.id,
      amount_cents: x.amount,
    });
    replace(
      "draft_items",
      body.items.map((x, position) => ({ ...line(x), position })),
    );
    replace("draft_credits", body.credits.map(line));
    replace("draft_payments", [
      {
        method_id: payment.methodId,
        amount_cents: payment.amount,
        reference: payment.reference,
        bank: payment.bank,
        check_date: payment.checkDate,
      },
    ]);
    replace("draft_withholdings", [
      {
        amount_cents: withholding.amount,
        certificate: withholding.certificate,
        atc: c.atc,
      },
    ]);
  }
  // A unique revision event rejects concurrent edits within the same nested Items request.
  changes.draft_history = {
    create: [
      {
        id: draftId + ":" + revision,
        actor_id: actor,
        action: method,
        created_at: now,
        snapshot: deleting ? await snapshot() : body,
      },
    ],
  };
  await request(
    "items/" + prefix + "drafts" + (id ? "/" + id : "") + "?fields=id",
    changes,
    id ? "PATCH" : "POST",
  );
  return { id: draftId, revision };
}
