"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  SearchableSelect as SharedSearchableSelect,
  type SearchableSelectOption,
  type SearchableSelectProps,
} from "../../shared/components/SearchableSelect";

export type { SearchableSelectOption, SearchableSelectProps };

export const SearchableSelect = React.memo(function ImpairmentSearchableSelect(
  props: SearchableSelectProps
) {
  return (
    <SharedSearchableSelect
      placeholder="— Conclude —"
      {...props}
      popoverClassName={cn("min-w-[280px]", props.popoverClassName)}
    />
  );
});
