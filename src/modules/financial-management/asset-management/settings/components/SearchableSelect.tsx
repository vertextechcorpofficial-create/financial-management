"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  SearchableSelect as SharedSearchableSelect,
  type SearchableSelectOption,
  type SearchableSelectProps,
} from "../../shared/components/SearchableSelect";

export type { SearchableSelectOption, SearchableSelectProps };

export const SearchableSelect = React.memo(function SettingsSearchableSelect(
  props: SearchableSelectProps
) {
  return (
    <SharedSearchableSelect
      {...props}
      className={cn("h-9 px-3", props.className)}
    />
  );
});
