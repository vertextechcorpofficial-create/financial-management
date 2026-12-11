import type { Metadata } from "next";

import { PageShell } from "@/modules/financial-management/treasury/bank-management-v2/check-clearing-management/components/PageShell";
import { CheckDashboard } from "@/modules/financial-management/treasury/bank-management-v2/check-dashboard/CheckDashboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Check Dashboard | Financial Management",
};

export default function CheckDashboardPage() {
  return (
    <PageShell title="Check Dashboard">
      <CheckDashboard />
    </PageShell>
  );
}
