export const ledgerInvalidated = "investment-donations:committed";

export function invalidateLedger() {
  if (typeof window === "undefined") return;
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(ledgerInvalidated);
    channel.postMessage("committed");
    channel.close();
  } else window.dispatchEvent(new Event(ledgerInvalidated));
}

export function subscribeLedgerRefresh(refresh: () => void) {
  const visibleRefresh = () => { if (document.visibilityState === "visible") refresh(); };
  visibleRefresh();
  window.addEventListener("focus", visibleRefresh);
  document.addEventListener("visibilitychange", visibleRefresh);
  window.addEventListener(ledgerInvalidated, visibleRefresh);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(ledgerInvalidated);
  if (channel) channel.onmessage = visibleRefresh;
  return () => {
    window.removeEventListener("focus", visibleRefresh);
    document.removeEventListener("visibilitychange", visibleRefresh);
    window.removeEventListener(ledgerInvalidated, visibleRefresh);
    channel?.close();
  };
}
