// Trusted shared kernel (Rule 2 exception, documented decision): stays in the Petty Cash
// feature folder — do not promote app-wide; sibling workspaces may import this file.
import { z } from "zod";

export const PETTY_CASH_ROOT = "/fm/petty-cash";
export const PETTY_CASH_WORKSPACES = {
  onboarding: { title: "Onboarding", description: "Fund requests and registered payees." },
  "onboarding-approval": { title: "Onboarding Approval", description: "Review, approve and fund, or reject new fund requests." },
  disbursement: { title: "Disbursement", description: "Prepare vouchers, maintain receipts and record eligible payments." },
  "disbursement-approval": { title: "Disbursement Approval", description: "Review submitted vouchers and corrections, and view approval history." },
  replenishment: { title: "Replenishment", description: "Cash reconciliation and replenishment requests." },
  "replenishment-approval": { title: "Replenishment Approval", description: "Named-approver review and replenishment posting." },
  "master-list": { title: "Master List", description: "Fund positions, custody and approved fund changes." },
  "cash-count": { title: "Cash Count", description: "Independent physical counts, witnesses and reconciliation." },
  reports: { title: "Reports & Audit Trail", description: "Spending analysis, accounting reports and source audit history." },
} as const;
export type PettyCashWorkspaceKey = keyof typeof PETTY_CASH_WORKSPACES;
export const isPettyCashWorkspace = (key: string): key is PettyCashWorkspaceKey => Object.hasOwn(PETTY_CASH_WORKSPACES, key);

const navigationSchema = z.object({
  id: z.number().int().positive(), slug: z.string(), title: z.string(),
  basePath: z.literal(PETTY_CASH_ROOT), iconName: z.string().nullable(), sort: z.number().int().nullable(),
});
const workspaceStageKeys: Record<string, PettyCashWorkspaceKey> = {
  REPORTS: "reports",
  CASH_COUNT: "cash-count",
  VOUCHER_APPROVAL: "disbursement-approval",
  REPLENISHMENT_APPROVAL: "replenishment-approval",
  REPLENISHMENT: "replenishment",
  ONBOARDING: "onboarding",
  VOUCHER_DRAFTS: "disbursement",
  VOUCHER_OPERATIONS: "disbursement",
  FUND_APPROVAL: "onboarding-approval",
  FUND_MASTER: "master-list",
};
const workspaceSchema = z.object({
  key: z.string().refine(isPettyCashWorkspace), title: z.string(), path: z.string(),
  stage: z.enum(["FOUNDATION", "ONBOARDING", "VOUCHER_DRAFTS", "FUND_APPROVAL", "FUND_MASTER", "VOUCHER_OPERATIONS", "VOUCHER_APPROVAL", "REPLENISHMENT", "REPLENISHMENT_APPROVAL", "CASH_COUNT", "REPORTS"]),
}).refine(item => item.path === `${PETTY_CASH_ROOT}/${item.key}`)
  .refine(item => item.stage === "FOUNDATION" ? false : workspaceStageKeys[item.stage] === item.key);
const contextSchema = z.object({
  actorId: z.number().int().positive(), actorName: z.string(), parent: navigationSchema,
  workspaces: z.array(workspaceSchema).max(9), stage: z.enum(["FOUNDATION", "ONBOARDING", "VOUCHER_DRAFTS"]),
});
export type PettyCashContext = z.infer<typeof contextSchema>;
export function parsePettyCashContext(value: unknown): PettyCashContext {
  const parsed = contextSchema.parse(value);
  if (new Set(parsed.workspaces.map(item => item.key)).size !== parsed.workspaces.length) throw new Error("Duplicate workspace metadata.");
  return parsed;
}
