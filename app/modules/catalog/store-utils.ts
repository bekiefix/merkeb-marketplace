// Small store helpers that are safe to use in the browser.

/** "Bole Tech Hub" → "BT". Works with Amharic letters too. */
export function storeInitials(name: string) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? "")
    .join("");
  return letters || "M";
}
