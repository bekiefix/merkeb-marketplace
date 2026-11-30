// Small display helpers that are safe in the browser and on the server.

/** 2100000 → "2.0 MB" */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Dates are always shown in Ethiopian time, so the server and the browser
// print exactly the same text (no "hydration" mismatch).
export const MARKET_TIME_ZONE = "Africa/Addis_Ababa";

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: MARKET_TIME_ZONE,
  });
}
