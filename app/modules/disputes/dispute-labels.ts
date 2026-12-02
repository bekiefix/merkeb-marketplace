// Dispute labels (safe for the browser).
export const DISPUTE_REASONS = [
  { value: "not_received", label: "I didn't receive it" },
  { value: "not_as_described", label: "It's not as described" },
  { value: "damaged", label: "It arrived damaged" },
  { value: "wrong_item", label: "I got the wrong item" },
  { value: "digital_not_working", label: "The download doesn't work" },
  { value: "other", label: "Something else" },
] as const;

export function reasonLabel(v: string) {
  return DISPUTE_REASONS.find((r) => r.value === v)?.label ?? v;
}

export const DISPUTE_STATUS: Record<string, { label: string; className: string }> = {
  open: { label: "Waiting for the seller", className: "bg-gold-100 text-gold-900" },
  seller_declined: { label: "Seller declined", className: "bg-red-100 text-red-800" },
  escalated: { label: "Marzeneb is reviewing", className: "bg-brand-100 text-brand-800" },
  resolved: { label: "Resolved", className: "bg-slate-100 text-slate-700" },
  closed: { label: "Closed", className: "bg-slate-100 text-slate-600" },
};

export const RESOLUTION: Record<string, string> = {
  refund_full: "Full refund",
  refund_partial: "Partial refund",
  no_refund: "No refund",
  withdrawn: "Withdrawn by the buyer",
};

export function isActive(status: string) {
  return status === "open" || status === "seller_declined" || status === "escalated";
}
