"use client";

import * as React from "react";

/**
 * User and module access are managed centrally in VOS User Management.
 * Reference lists (barangays, offices, custodians, classifications, and item types)
 * are managed in the LGU Admin screen.
 */
export function SystemAdminTab() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="rounded-xl border border-border/70 bg-card/40 p-6 text-sm">
        <div className="font-medium">Access is managed in VOS User Management</div>
        <p className="mt-1 text-muted-foreground">
          Module permissions for Barangay Asset Inventory are configured through VOS User Management, and Admin accounts
          have access by default. To maintain barangays, offices, custodians, asset classifications, and item types, open
          the LGU Admin screen.
        </p>
      </div>
    </div>
  );
}
