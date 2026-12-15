import { NextRequest, NextResponse } from "next/server";
import { onboardingCompanies } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-companies";
import { AlertValidationError, saveOnboardingAlerts } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-alerts";
import { OnboardingReferenceValidation, saveOnboardingReference } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-reference-commands";
import { PostingSettingsValidation, saveOnboardingPostingSettings } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-posting-settings";
import { FundRequestValidation, writeOnboardingFund } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-fund-request";
import { OnboardingLookup, onboardingLookup } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-lookups";
import {
  onboardingFund, onboardingFunds, onboardingMasterLinks, onboardingPayee, onboardingPayeeAccountOptions, onboardingPayees,
  onboardingReadiness, onboardingSettings, onboardingTaxRule, onboardingTaxRules,
} from "../../../../../../modules/financial-management/petty-cash/onboarding/server/onboarding-reference-reads";
import { FundCommandError } from "../../../../../../modules/financial-management/petty-cash/onboarding/server/fund-commands";
import { withDirectusPettyCashAccess } from "../../_directus-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ resource: string[] }> };
const lists = new Set(["settings", "companies", "alerts", "master-links", "funds", "payees", "payee-account-options", "tax-rules", "readiness"]);
async function forward(request: NextRequest, context: Context) {
  const { resource } = await context.params;
  const lookup = OnboardingLookup.safeParse(resource[0] === "lookups" ? resource[1] : undefined);
  const valid = resource.length === 1 && lists.has(resource[0])
    || resource.length === 2 && (lookup.success
      || ["funds", "payees", "tax-rules"].includes(resource[0]) && /^[1-9]\d{0,17}$/.test(resource[1])
      || resource[0] === "funds" && resource[1] === "submit")
    || resource.length === 3 && resource[0] === "funds" && /^[1-9]\d{0,17}$/.test(resource[1]) && resource[2] === "delete";
  if (!valid) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Onboarding resource.", requestId: crypto.randomUUID() }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const method = request.method;
  const writable = method === "GET" && resource.length < 3 && resource[0] !== "alerts" || method === "PUT" && (["settings", "alerts"].includes(resource[0]) && resource.length === 1 || ["funds", "payees", "tax-rules"].includes(resource[0]) && resource.length === 2 && /^[1-9]\d{0,17}$/.test(resource[1]))
    || method === "POST" && (resource.length === 1 && ["payees", "tax-rules"].includes(resource[0]) || resource.length === 2 && resource[0] === "funds" && resource[1] === "submit" || resource.length === 3 && resource[0] === "funds" && resource[2] === "delete");
  if (method === "GET" && resource[0] === "funds" && resource[1] === "submit") return NextResponse.json({ message: "This action is unavailable." }, { status: 405, headers: { "Cache-Control": "no-store" } });
  if (!writable) return NextResponse.json({ message: "This action is unavailable." }, { status: 405, headers: { "Cache-Control": "no-store" } });
  const [name, recordId] = resource, query = request.nextUrl.searchParams;
  if (method === "GET") {
    return withDirectusPettyCashAccess(request, "onboarding", async ({ context: access, isAdmin }) => {
      try {
        switch (name) {
          case "lookups": if (lookup.success) return await onboardingLookup(lookup.data, query, request.signal); break;
          case "companies": return await onboardingCompanies(request.signal);
          case "settings": return await onboardingSettings(request.signal);
          case "master-links": return await onboardingMasterLinks(access.actorId, isAdmin, request.signal);
          case "payees": return recordId ? await onboardingPayee(recordId, request.signal) : await onboardingPayees(query, request.signal);
          case "payee-account-options": return await onboardingPayeeAccountOptions(request.signal);
          case "tax-rules": return recordId ? await onboardingTaxRule(recordId, request.signal) : await onboardingTaxRules(query, request.signal);
          case "funds": return recordId ? await onboardingFund(recordId, request.signal) : await onboardingFunds(query, request.signal);
          case "readiness": return await onboardingReadiness(query, request.signal);
        }
        return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Onboarding resource." }, { status: 404 });
      } catch (failure) {
        if (!(failure instanceof FundCommandError)) throw failure;
        return NextResponse.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID() }, {
          status: failure.status, headers: { "Cache-Control": "no-store" },
        });
      }
    });
  }
  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ code: "INVALID_REQUEST", message: "Send a valid JSON document.", requestId: crypto.randomUUID() }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
  if (name === "alerts" || name === "settings") return withDirectusPettyCashAccess(request, "onboarding", async ({ context: access }) => {
    try {
      const save = name === "alerts" ? saveOnboardingAlerts : saveOnboardingPostingSettings;
      return await save(body, access.actorId, request.signal);
    }
    catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID(),
        ...(failure instanceof AlertValidationError || failure instanceof PostingSettingsValidation ? { fieldErrors: failure.fieldErrors } : {}),
      }, { status: failure.status, headers: { "Cache-Control": "no-store" } });
    }
  });
  if (name === "payees" || name === "tax-rules") return withDirectusPettyCashAccess(request, "onboarding", async ({ context: access }) => {
    const headers = { "Cache-Control": "no-store" };
    const id = recordId ? Number(recordId) : null;
    if (id !== null && !Number.isSafeInteger(id)) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Onboarding resource." }, { status: 404, headers });
    try {
      return await saveOnboardingReference(name, id, body, access.actorId, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID(),
        ...(failure instanceof OnboardingReferenceValidation ? { fieldErrors: failure.fieldErrors } : {}),
      }, { status: failure.status, headers });
    }
  });
  return withDirectusPettyCashAccess(request, "onboarding", async ({ context: access }) => {
    const headers = { "Cache-Control": "no-store" };
    const id = recordId === "submit" ? null : Number(recordId);
    if (id !== null && !Number.isSafeInteger(id)) return NextResponse.json({ code: "NOT_FOUND", message: "Unknown Onboarding resource." }, { status: 404, headers });
    try {
      const action = id === null ? "submit" : resource[2] === "delete" ? "delete" : "edit";
      return await writeOnboardingFund(action, id, body, access.actorId, request.signal);
    } catch (failure) {
      if (!(failure instanceof FundCommandError)) throw failure;
      return NextResponse.json({ code: failure.code, message: failure.message, requestId: crypto.randomUUID(),
        ...(failure instanceof FundRequestValidation ? { fieldErrors: failure.fieldErrors } : {}),
      }, { status: failure.status, headers });
    }
  });
}
export const GET = forward;
export const POST = forward;
export const PUT = forward;
