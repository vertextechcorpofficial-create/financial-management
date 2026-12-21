import { PeriodCloseEclModule } from "@/modules/financial-management/collection-and-receivables/period-close-ecl";
import { WorkflowPageShell } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/components/WorkflowPageShell";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkflowPageShell title="Period Close & ECL"><PeriodCloseEclModule /></WorkflowPageShell>;
}
