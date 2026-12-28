import { CollectionFollowUpsModule } from "@/modules/financial-management/collection-and-receivables/collection-follow-ups";
import { WorkflowPageShell } from "@/modules/financial-management/collection-and-receivables/workflow-workspace/components/WorkflowPageShell";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default function Page() {
  return <WorkflowPageShell title="Collection Follow-Ups"><CollectionFollowUpsModule /></WorkflowPageShell>;
}
