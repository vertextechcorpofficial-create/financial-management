export function formatPeso(value: number | null | undefined): string {
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return `₱${num.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPesoCompact(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "₱0";
  if (Math.abs(value) >= 1_000_000) {
    return `₱${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `₱${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `₱${Math.round(value).toLocaleString("en-PH")}`;
}

export function formatAmount(value: number | null | undefined): string {
  const num = Number.isFinite(Number(value)) ? Number(value) : 0;
  return num.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatDateMMDDYYYY(raw: string | null | undefined): string {
  if (!raw) return "—";
  const trimmed = raw.trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) return trimmed;
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[2]}/${isoMatch[3]}/${isoMatch[1]}`;
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${mm}/${dd}/${yyyy}`;
}

export function formatQuarterLabel(raw: string): string {
  if (!raw) return "—";
  const match = raw.match(/^(\d{4})-Q([1-4])$/i);
  if (match) {
    return `Q${match[2]} ${match[1]}`;
  }
  return raw;
}
