import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * One frame for every chart: title, the sentence that says what the chart answers, the
 * chart itself at a fixed height, and a footer that carries the legend or a note.
 *
 * The height is fixed rather than fluid so three charts line up, and the width is the
 * card's: at 375 px the chart shrinks with the card instead of overflowing it.
 */
export function ChartCard({
  title,
  description,
  legend,
  empty,
  isLoading,
  className,
  children,
}: {
  title: string;
  description: string;
  legend?: ReactNode;
  /** Set when there is nothing to draw; replaces the plot with the message. */
  empty?: string | null;
  isLoading?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn("gap-3 shadow-none", className)}>
      <CardHeader className="gap-1 px-4 pb-0 pt-4">
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
        <CardDescription className="text-xs">{description}</CardDescription>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="relative h-[240px] w-full sm:h-[280px]">
          {isLoading ? (
            <div className="h-full w-full animate-pulse rounded-lg bg-muted/50" aria-hidden="true" />
          ) : empty ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border px-4 text-center">
              <p className="text-xs text-muted-foreground">{empty}</p>
            </div>
          ) : (
            children
          )}
        </div>
        {legend ? <div className="pt-3">{legend}</div> : null}
      </CardContent>
    </Card>
  );
}
