import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CooperativePager({
  page,
  pageSize,
  total,
  hasMore,
  loading = false,
  onPage,
}: {
  page: number;
  pageSize: number;
  total?: number;
  hasMore: boolean;
  loading?: boolean;
  onPage: (page: number) => void;
}) {
  const from = total !== undefined && total > 0 ? (page - 1) * pageSize + 1 : 0;
  const to = total === undefined ? 0 : Math.min(page * pageSize, total);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-muted-foreground">
      <span>
        {total === undefined ? null : total > 0 ? (
          <>Showing <span className="font-medium text-foreground">{from}-{to}</span> of <span className="font-medium text-foreground">{total}</span></>
        ) : "No records"}
      </span>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={page <= 1 || loading}
          onClick={() => onPage(Math.max(1, page - 1))}
        >
          <ChevronLeft className="size-3.5" /> Previous
        </Button>
        <span className="min-w-14 text-center font-medium text-foreground">Page {page}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!hasMore || loading}
          onClick={() => onPage(page + 1)}
        >
          Next <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
