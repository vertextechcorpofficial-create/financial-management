export class ActivePeriodClosedError extends Error {
  constructor() {
    super("This reconciliation is no longer open. Select another active period or check Saved periods.");
  }
}
