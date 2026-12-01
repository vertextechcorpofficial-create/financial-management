"use client";

import * as React from "react";
import { ArrowLeftRight, History, MoreHorizontal, Undo2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CustodyRow } from "../../types";

/**
 * One Actions button per row, the same pattern the reference lists use.
 * Four separate icon buttons crowded the last column and told the reader nothing.
 */
export function CustodyRowActions({
  row,
  onIssue,
  onTransfer,
  onReturn,
  onHistory,
}: {
  row: CustodyRow;
  onIssue: (row: CustodyRow) => void;
  onTransfer: (row: CustodyRow) => void;
  onReturn: (row: CustodyRow) => void;
  onHistory: (row: CustodyRow) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline" title={"Actions for " + row.asset.property_no}>
          <MoreHorizontal className="h-4 w-4" />
          <span className="ml-1">Actions</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Custody for {row.asset.property_no}
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onIssue(row)}>
          <UserPlus className="mr-2 h-4 w-4" />
          Issue on a PAR or ICS
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onTransfer(row)}>
          <ArrowLeftRight className="mr-2 h-4 w-4" />
          Transfer to another officer
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onReturn(row)}>
          <Undo2 className="mr-2 h-4 w-4" />
          Return to stock
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onHistory(row)}>
          <History className="mr-2 h-4 w-4" />
          Assignment history
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
