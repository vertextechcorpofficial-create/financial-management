export interface DailyCollectionsSummary {
  cashAndBankCollected: number;
  receiptCount: number;
  cwtReceived: number;
  totalSettled: number;
  reversedToday: number;
  reversedCount: number;
}

export interface DailyCollectionsTrendPoint {
  date: string;
  dayLabel: string;
  totalSettled: number;
  isSelected: boolean;
}

export interface PaymentChannelItem {
  key: string;
  label: string;
  receiptCount: number;
  amount: number;
  color: string;
}

export interface TurnoverRow {
  key: string;
  title: string;
  subtitle: string;
  amount: number;
  dotColor: string;
}

export interface DailyCollectionReceipt {
  id: string;
  collectionNo: string;
  customerName: string;
  channel: string;
  cashAmount: number;
  cwtAmount: number;
  status: string;
}

export interface DailyCollectionsData {
  date: string;
  summary: DailyCollectionsSummary;
  last14Days: DailyCollectionsTrendPoint[];
  byPaymentChannel: PaymentChannelItem[];
  turnoverItems: TurnoverRow[];
  turnoverCwtAmount: number;
  receipts: DailyCollectionReceipt[];
}
