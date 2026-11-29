// Which next steps a seller may take (mirrors the database rules, which
// are the real guard). Safe to use in the browser.

export type NextStep = { status: "processing" | "shipped" | "delivered"; label: string; askNote: boolean; primary: boolean };

export function nextSteps(status: string, hasPhysical: boolean): NextStep[] {
  if (status === "paid") {
    return hasPhysical
      ? [
          { status: "processing", label: "Start preparing", askNote: false, primary: true },
          { status: "shipped", label: "Mark as shipped", askNote: true, primary: false },
        ]
      : [
          { status: "processing", label: "Start the work", askNote: true, primary: true },
          { status: "delivered", label: "Mark as delivered", askNote: true, primary: false },
        ];
  }
  if (status === "processing") {
    return hasPhysical
      ? [{ status: "shipped", label: "Mark as shipped", askNote: true, primary: true }]
      : [{ status: "delivered", label: "Mark as delivered", askNote: true, primary: true }];
  }
  if (status === "shipped") return [{ status: "delivered", label: "Mark as delivered", askNote: true, primary: true }];
  return [];
}
