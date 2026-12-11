export type ActivePostingPeriod = {
  id: number;
  periodEnd: string | null;
  entity: string | null;
  bankName: string | null;
  branch: string | null;
  accountNumber: string | null;
  pendingAdjustments: number | null;
};

export type ActivePostingPeriodPage = {
  items: ActivePostingPeriod[];
  hasNext: boolean;
};
