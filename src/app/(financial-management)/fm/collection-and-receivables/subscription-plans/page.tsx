import { SubscriptionPlansModule } from "@/modules/financial-management/collection-and-receivables/subscription-plans";
import { WorkflowPageShell } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/components/WorkflowPageShell";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkflowPageShell title="Subscription Plans"><SubscriptionPlansModule /></WorkflowPageShell>;
}
