const CREDIT_CATEGORIES = [
  "Billing correction (overcharge)",
  "SLA credit",
  "Mid-cycle downgrade",
  "Pricing adjustment (decrease)",
  "Returned goods",
];

const DEBIT_CATEGORY_ACCOUNTS = {
  "Undercharge / billing correction": { account: "4110", vat: "invoice" },
  "Additional goods or services": { account: "4110", vat: "invoice" },
  "Price adjustment (increase)": { account: "4110", vat: "invoice" },
  "Reimbursable charges (freight, delivery)": { account: "4110", vat: "invoice" },
  "Late-payment interest / penalty": { account: "4200", vat: "none" },
  "Returned check charges": { account: "4210", vat: "none" },
  "Early termination fee": { account: "4220", vat: "invoice" },
};

const FINANCE_MANAGER_THRESHOLD_CENTAVOS = 5000000; // ₱50,000.00

function parseFlag(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val === 1;
  if (typeof val === "string") {
    const t = val.trim().toLowerCase();
    return t === "1" || t === "true";
  }
  if (typeof val === "object") {
    if (val.type === "Buffer" && Array.isArray(val.data)) {
      return val.data.some((b) => Number(b) !== 0);
    }
    if (Array.isArray(val)) {
      return val.some((b) => Number(b) !== 0);
    }
  }
  return false;
}

function isExcludedInvoiceStatus(txRaw, payRaw) {
  const tx = String(txRaw || "").trim().toUpperCase();
  const pay = String(payRaw || "").trim().toUpperCase();

  if (
    tx === "CANCELLED" ||
    tx.startsWith("CANCELLED -") ||
    tx.includes("OLD INVOICE") ||
    tx === "VOID" ||
    tx === "VOIDED" ||
    tx === "NOT FULFILLED" ||
    tx === "NOT_FULFILLED" ||
    tx === "DRAFT"
  ) {
    return true;
  }

  if (
    pay === "VOID" ||
    pay === "VOIDED" ||
    pay === "CANCELLED" ||
    pay.startsWith("CANCELLED -") ||
    pay.includes("OLD INVOICE")
  ) {
    return true;
  }

  return false;
}

function computeVatSplit(amountCentavos, isVatable) {
  if (!isVatable) {
    return { netCentavos: amountCentavos, vatCentavos: 0 };
  }
  const netCentavos = Math.round((amountCentavos * 100) / 112);
  const vatCentavos = amountCentavos - netCentavos;
  return { netCentavos, vatCentavos };
}

export async function execute(request, actor, path, method, query, body) {
  if (method === "GET" && path === "context") {
    const users = await request(
      `items/user?filter[user_id][_eq]=${actor}&fields=user_id,user_fname,user_lname&limit=1`,
    ).catch(() => []);
    const u = Array.isArray(users) ? users[0] : null;
    const collector = u ? [u.user_fname, u.user_lname].filter(Boolean).join(" ") : "";
    const today = new Date().toISOString().slice(0, 10);
    return { enabled: true, collector, date: today };
  }

  if (method === "GET" && path === "customers") {
    const search = String(query?.search || "").trim();
    const filter = { isActive: { _eq: 1 } };
    if (search) {
      filter._or = [
        { customer_name: { _icontains: search } },
        { customer_code: { _icontains: search } },
        { store_name: { _icontains: search } },
      ];
    }
    const params = new URLSearchParams({
      fields: "id,customer_code,customer_name,store_name,isVAT,payment_term",
      filter: JSON.stringify(filter),
      sort: "customer_name",
      limit: "100",
    });
    const rows = await request(`items/customer?${params}`);
    return Array.isArray(rows) ? rows : [];
  }

  if (method === "GET" && path === "invoices") {
    const customerCode = String(query?.customerCode || "").trim();
    if (!customerCode) return [];
    const params = new URLSearchParams({
      fields:
        "invoice_id,invoice_no,customer_code,invoice_date,total_amount,gross_amount,discount_amount,vat_amount,net_amount,transaction_status,payment_status,isPosted",
      filter: JSON.stringify({ customer_code: { _eq: customerCode } }),
      sort: "-invoice_date,-invoice_id",
      limit: "250",
    });
    const rows = await request(`items/sales_invoice?${params}`);
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((inv) => !isExcludedInvoiceStatus(inv.transaction_status, inv.payment_status))
      .map((inv) => {
        const gross = Number(inv.gross_amount || 0);
        const discount = Number(inv.discount_amount || 0);
        const fallback = Number(inv.total_amount || inv.net_amount || 0);
        const displayTotal = gross > 0 ? Math.max(0, gross - discount) : fallback;
        return {
          invoice_id: inv.invoice_id,
          invoice_no: inv.invoice_no,
          customer_code: inv.customer_code,
          total_amount: displayTotal,
          vat_amount: Number(inv.vat_amount || 0),
          net_amount: Number(inv.net_amount || 0),
          payment_status: inv.payment_status || "Unpaid",
        };
      });
  }

  if (method === "GET" && path === "memos") {
    const memosRaw = await request("items/ar_credit_debit_memos?sort=-id&limit=500");
    const memos = Array.isArray(memosRaw) ? memosRaw : [];
    const customerIds = [...new Set(memos.map((m) => m.customer_id).filter(Boolean))];
    const invoiceIds = [...new Set(memos.map((m) => m.invoice_id).filter(Boolean))];

    const [customers, invoices] = await Promise.all([
      customerIds.length
        ? request(
            `items/customer?${new URLSearchParams({
              fields: "id,customer_code,customer_name,isVAT",
              filter: JSON.stringify({ id: { _in: customerIds } }),
              limit: "-1",
            })}`,
          )
        : [],
      invoiceIds.length
        ? request(
            `items/sales_invoice?${new URLSearchParams({
              fields: "invoice_id,invoice_no",
              filter: JSON.stringify({ invoice_id: { _in: invoiceIds } }),
              limit: "-1",
            })}`,
          )
        : [],
    ]);

    const custMap = new Map((Array.isArray(customers) ? customers : []).map((c) => [c.id, c]));
    const invMap = new Map((Array.isArray(invoices) ? invoices : []).map((i) => [i.invoice_id, i]));
    return memos.map((m) => {
      const cust = custMap.get(m.customer_id);
      const inv = m.invoice_id ? invMap.get(m.invoice_id) : null;
      return {
        ...m,
        customer_name: cust?.customer_name || `Customer #${m.customer_id}`,
        customer_code: cust?.customer_code || "",
        invoice_no: inv?.invoice_no || null,
      };
    });
  }

  if (method === "GET" && path === "history") {
    const memoId = Number(query?.memoId);
    const rows = await request(
      `items/ar_credit_debit_memo_history?filter[memo_id][_eq]=${memoId}&sort=-acted_at&limit=100`,
    );
    return Array.isArray(rows) ? rows : [];
  }

  if (method === "POST" && path === "create-memo") {
    const { memoType, customerId, invoiceId, category, reason, amountCentavos, dueDate } = body;

    if (memoType === "credit" && !CREDIT_CATEGORIES.includes(category)) {
      throw Object.assign(new Error("Invalid credit memo category."), { status: 400 });
    }
    if (memoType === "debit" && !DEBIT_CATEGORY_ACCOUNTS[category]) {
      throw Object.assign(new Error("Invalid debit memo category."), { status: 400 });
    }

    const customers = await request(
      `items/customer?filter[id][_eq]=${customerId}&fields=id,isVAT&limit=1`,
    );
    const customer = Array.isArray(customers) ? customers[0] : null;
    if (!customer) {
      throw Object.assign(new Error("Customer not found."), { status: 404 });
    }

    const debitCfg = memoType === "debit" ? DEBIT_CATEGORY_ACCOUNTS[category] : null;
    const custIsVat = parseFlag(customer.isVAT);
    const isVatable =
      memoType === "credit"
        ? custIsVat
        : debitCfg.vat !== "none" && custIsVat;

    const { netCentavos, vatCentavos } = computeVatSplit(amountCentavos, isVatable);
    const revenueAccountCode = memoType === "credit" ? "4190" : debitCfg.account;
    const requiresFinanceManager =
      memoType === "credit" && amountCentavos > FINANCE_MANAGER_THRESHOLD_CENTAVOS ? 1 : 0;

    const existing = await request(
      `items/ar_credit_debit_memos?filter[memo_type][_eq]=${memoType}&fields=id&limit=1&meta=filter_count`,
    ).catch(() => []);
    const seq = (Array.isArray(existing) ? existing.length : 0) + 1;
    const prefix = memoType === "credit" ? "CM-DRAFT" : "DM-DRAFT";
    const memoNo = `${prefix}-${Date.now().toString().slice(-5)}-${seq}`;

    const created = await request(
      "items/ar_credit_debit_memos",
      {
        memo_no: memoNo,
        memo_type: memoType,
        customer_id: customerId,
        invoice_id: invoiceId ?? null,
        category,
        reason,
        amount_centavos: amountCentavos,
        net_amount_centavos: netCentavos,
        vat_amount_centavos: vatCentavos,
        revenue_account_code: revenueAccountCode,
        due_date: memoType === "debit" ? dueDate || null : null,
        status: "Pending Approval",
        requires_finance_manager: requiresFinanceManager,
        created_by: actor,
      },
      "POST",
    );

    if (created?.id) {
      await request(
        "items/ar_credit_debit_memo_history",
        {
          memo_id: created.id,
          action: "submitted",
          remarks: `Submitted ${memoType} memo (${category}) for approval.`,
          acted_by: actor,
        },
        "POST",
      );
    }

    return created;
  }

  if (method === "POST" && path === "log-print") {
    const { memoId, templateCode } = body;
    const entry = await request(
      "items/ar_credit_debit_memo_history",
      {
        memo_id: memoId,
        action: "printed",
        remarks: `Printed using template ${templateCode}.`,
        template_code: templateCode,
        acted_by: actor,
      },
      "POST",
    );
    return entry;
  }

  throw Object.assign(new Error("Unknown operation."), { status: 404 });
}
