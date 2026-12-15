"use client";

import * as React from "react";
import { Mail, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { StatementSentRecord } from "../types";
import { formatDateMMDDYYYY } from "../utils/formatters";

interface StatementsSentCardProps {
  records: StatementSentRecord[];
  onOpenSend: () => void;
}

export function StatementsSentCard({
  records,
  onOpenSend,
}: StatementsSentCardProps) {
  return (
    <Card className="border-border/70 shadow-xs">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <div className="flex items-center gap-2">
          <CardTitle className="text-sm font-semibold">Statements sent</CardTitle>
          <span className="text-xs font-medium text-muted-foreground">
            {records.length}
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 cursor-pointer gap-1.5 text-xs"
          onClick={onOpenSend}
        >
          <Send className="h-3.5 w-3.5" />
          Send statement
        </Button>
      </CardHeader>
      <CardContent>
        {records.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No statement sent to this customer yet.
          </p>
        ) : (
          <div className="divide-y divide-border/60">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <Mail className="h-3.5 w-3.5" />
                  </span>
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-foreground">
                        {rec.subject || "Statement of Account"}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {rec.channel}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      To: {rec.to || "—"}
                      {rec.cc ? ` · CC: ${rec.cc}` : ""}
                      {rec.sentBy ? ` · Sent by ${rec.sentBy}` : ""}
                    </p>
                  </div>
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatDateMMDDYYYY(rec.sentAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
