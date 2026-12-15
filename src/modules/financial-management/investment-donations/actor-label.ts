export function actorLabel(actor: unknown, currentActor = 0, currentName = "", eventName?: string, actorNames: Record<string, string> = {}) {
  const id = String(actor ?? "").trim();
  const validId = /^\d+$/.test(id) && Number(id) > 0;
  const name = eventName?.trim() || actorNames[id]?.trim() ||
    (validId && Number(id) === currentActor ? currentName.trim() : "") ||
    (!/^\d+$/.test(id) ? id : "");
  const label = name || (validId ? `User ${id}` : "Finance team member");
  return validId && Number(id) === currentActor ? `${label} (you)` : label;
}
