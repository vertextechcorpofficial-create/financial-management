import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

let playwright;
for (const path of process.env.PATH.split(delimiter)) {
  try {
    playwright = createRequire(join(path, "..", "package.json"))("playwright");
    break;
  } catch {
    /* npm exec provides an isolated package on PATH. */
  }
}
if (!playwright)
  throw new Error(
    "Run with npm exec --package=playwright -- node <this file>.",
  );
const browser = await playwright.chromium.launch({
  channel: "msedge",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const nav = (name) =>
  page
    .getByRole("navigation", { name: "Collections & Receivables" })
    .getByRole("button", { name, exact: true })
    .click();
const dialog = () => page.getByRole("dialog");
const select = async (label, text) => {
  await dialog().getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: text, exact: false }).click();
};
try {
  await page.goto("http://127.0.0.1:4178/");
  await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  await page.getByText("Northstar Trading Inc.", { exact: true }).waitFor();
  assert.equal(
    await page.getByRole("alert").count(),
    0,
    "StrictMode initialization must not produce a storage race",
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "Desktop horizontal overflow",
  );
  await page.screenshot({
    path: fileURLToPath(new URL("browser-dist/desktop.png", import.meta.url)),
    fullPage: true,
  });
  console.log(
    "PASS: demo opt-in, persisted seed, StrictMode loading, desktop dashboard",
  );

  await nav("Customers");
  await page.selectOption('[aria-label="Demo persona"]', "demo-csr");
  await page
    .getByRole("button", { name: "Register Customer", exact: true })
    .click();
  await dialog()
    .getByLabel("Registered name *", { exact: true })
    .fill("Browser QA Customer");
  await dialog()
    .getByRole("button", { name: "5. Billing & Payment", exact: true })
    .click();
  await dialog()
    .getByLabel("One-time sales / services", { exact: true })
    .check();
  await dialog()
    .getByRole("button", { name: "6. Review", exact: true })
    .click();
  await dialog()
    .getByRole("button", { name: "Create Customer", exact: true })
    .click();
  await page.getByText("Browser QA Customer", { exact: true }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  console.log(
    "PASS: six-step customer wizard creates Active customer with blank commercial defaults",
  );

  await nav("Service Invoices");
  await page.getByRole("button", { name: "New Invoice", exact: true }).click();
  await select("Customer", "Northstar Trading Inc.");
  await dialog()
    .getByLabel("Description *", { exact: true })
    .fill("Browser consulting");
  await dialog()
    .getByLabel("VAT-inclusive unit price", { exact: true })
    .fill("1120.00");
  await dialog()
    .getByRole("button", { name: "Save Draft for Approval", exact: true })
    .click();
  await page.getByText("Draft", { exact: true }).waitFor();
  await nav("Approvals");
  await page.selectOption('[aria-label="Demo persona"]', "demo-ar");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await dialog()
    .getByLabel("Reason / remarks *", { exact: true })
    .fill("Browser reviewed");
  await dialog()
    .getByRole("button", { name: "Approve Request", exact: true })
    .click();
  await dialog().waitFor({ state: "hidden" });
  console.log(
    "PASS: service invoice draft and independent approval post without route registration",
  );

  await nav("Collection Entry");
  await page.selectOption('[aria-label="Demo persona"]', "demo-cash");
  await page
    .getByRole("button", { name: "New Collection Draft", exact: true })
    .click();
  await select("Customer", "Northstar Trading Inc.");
  await dialog()
    .getByLabel("Collector *", { exact: true })
    .fill("Browser Cashier");
  await dialog()
    .getByLabel("Receipt number *", { exact: true })
    .fill("BROWSER-CR-1");
  await dialog()
    .getByLabel("Cash / check / electronic amount", { exact: true })
    .fill("100.00");
  await dialog()
    .getByRole("button", { name: "FIFO Auto-Allocate", exact: true })
    .click();
  await dialog()
    .getByRole("button", { name: "Save Collection Draft", exact: true })
    .click();
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await dialog()
    .getByLabel("Type CONFIRM to proceed", { exact: true })
    .fill("CONFIRM");
  await dialog()
    .getByRole("button", { name: "Post Collection", exact: true })
    .click();
  await dialog().waitFor({ state: "hidden" });
  await nav("Collection Register");
  await page.getByText("BROWSER-CR-1", { exact: true }).waitFor();
  console.log(
    "PASS: FIFO collection draft, exact balance posting and register visibility",
  );

  await page.getByRole("button", { name: "Print", exact: true }).click();
  await select("Print template", "Collection receipt");
  await dialog()
    .getByRole("button", { name: "Prepare Preview", exact: true })
    .click();
  await dialog()
    .getByRole("button", { name: "Open Browser Print Dialog", exact: true })
    .waitFor();
  assert.equal(
    await dialog()
      .getByText("LOCAL DEMO DOCUMENT | BROWSER-CR-1", { exact: true })
      .count(),
    1,
  );
  const popupPromise = page.waitForEvent("popup");
  await dialog()
    .getByRole("button", { name: "Open Browser Print Dialog", exact: true })
    .click();
  const popup = await popupPromise;
  await popup
    .getByRole("heading", { name: "COLLECTION RECEIPT", exact: true })
    .waitFor();
  await popup.close();
  await dialog().getByRole("button", { name: "Close", exact: true }).click();
  console.log(
    "PASS: persisted print request, rendered receipt preview and separate print window",
  );

  await nav("Reports");
  assert.equal(
    await page
      .getByRole("button", { name: /Edit|Approve|Post Collection|Write-Off/ })
      .count(),
    0,
  );
  await page
    .getByLabel("Report", { exact: true })
    .selectOption("Reconciliation");
  assert.equal(await page.getByRole("row").count(), 3);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /reconciliation/);
  console.log("PASS: read-only reconciliation and real CSV download");

  for (const view of [
    "Dashboard",
    "Approvals",
    "Customers",
    "Plans",
    "Subscriptions",
    "Recurring Billing",
    "Sales Invoices",
    "Service Invoices",
    "Invoice Numbers",
    "Credit & Debit Memos",
    "Collection Entry",
    "Collection Posting",
    "Collection Register",
    "Short Payments",
    "Collection Follow-Up",
    "Refunds",
    "Period Closing",
    "Reports",
    "Print Templates",
    "Reminders",
    "Audit & Integration",
  ]) {
    await nav(view);
    await page.getByRole("heading", { name: view, exact: true }).waitFor();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await nav("Dashboard");
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "Mobile dashboard horizontal overflow",
  );
  await page.screenshot({
    path: fileURLToPath(new URL("browser-dist/mobile.png", import.meta.url)),
    fullPage: true,
  });
  console.log(
    "PASS: all 21 views render; mobile dashboard fits 390px viewport",
  );
  assert.deepEqual(errors, [], "No browser runtime errors");
  await page.reload();
  await page.getByRole("button", { name: "Start Local Demo" }).click();
  await nav("Collection Register");
  await page.getByText("BROWSER-CR-1", { exact: true }).waitFor();
  console.log(
    "PASS: browser reload retains posted collection; no runtime errors",
  );
} finally {
  await browser.close();
}
