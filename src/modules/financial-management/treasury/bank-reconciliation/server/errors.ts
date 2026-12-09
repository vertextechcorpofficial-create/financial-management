export class BankReconciliationRequestError extends Error {
  constructor(
    public status: number,
    message: string,
    public fieldErrors: Record<string, string> = {}
  ) {
    super(message);
    this.name = "BankReconciliationRequestError";
  }
}
