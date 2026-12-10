"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  SearchableSelect as SharedSearchableSelect,
  type SearchableSelectOption,
  type SearchableSelectProps,
} from "../../shared/components/SearchableSelect";

export type { SearchableSelectOption, SearchableSelectProps };

export const SearchableSelect = React.memo(function RegistrationSearchableSelect(
  props: SearchableSelectProps
) {
  return (
    <SharedSearchableSelect
      {...props}
      className={cn("h-10 px-3 text-sm", props.className)}
    />
  );
});
