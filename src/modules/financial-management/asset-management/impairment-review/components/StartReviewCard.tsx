"use client";

import React, { useState } from "react";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DualDateInput } from "../../registration/components/DualDateInput";

interface StartReviewCardProps {
  onStart: (payload: { review_name: string; review_date: string }) => Promise<void>;
  isStarting: boolean;
}

export default function StartReviewCard({ onStart, isStarting }: StartReviewCardProps) {
  const currentYear = new Date().getFullYear();
  const [reviewName, setReviewName] = useState(`Year-end impairment review FY ${currentYear}`);
  // Default to December 31 of the current fiscal year so full-year impairment events are captured
  const [selectedDate, setSelectedDate] = useState<Date | null>(
    () => new Date(currentYear, 11, 31)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewName.trim() || !selectedDate) return;
    const formattedDate = format(selectedDate, "yyyy-MM-dd");
    await onStart({ review_name: reviewName, review_date: formattedDate });
  };

  return (
    <div className="bg-card border rounded-xl p-5 shadow-2xs space-y-4">
      <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase block">
        START A REVIEW
      </span>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <Input
            placeholder={`e.g. Year-end impairment review FY ${currentYear}`}
            value={reviewName}
            onChange={(e) => setReviewName(e.target.value)}
            className="flex-1 h-9 text-xs bg-background"
            disabled={isStarting}
            required
          />

          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground shrink-0 font-medium">Review date</span>
            <div className="w-40">
              <DualDateInput
                value={selectedDate}
                onChange={(d) => setSelectedDate(d ?? null)}
                placeholder="mm/dd/yyyy"
                disabled={isStarting}
              />
            </div>
          </div>

          <Button
            type="submit"
            disabled={isStarting || !reviewName.trim() || !selectedDate}
            className="h-9 px-4 text-xs bg-primary hover:bg-primary/90 text-primary-foreground font-medium shadow-2xs shrink-0"
          >
            {isStarting ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Starting...
              </>
            ) : (
              "Start review"
            )}
          </Button>
        </div>

        <p className="text-[11px] text-muted-foreground">
          Recommended: date year-end reviews on December 31 (or the official December period-close
          date) so full-year impairment events through year-end are captured. December cannot be
          closed until a review dated in that year is signed off.
        </p>
      </form>
    </div>
  );
}
