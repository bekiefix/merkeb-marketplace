// Help Center content (safe for the browser — no secrets here).

export const TICKET_CATEGORIES = [
  { value: "order", label: "An order I placed" },
  { value: "payment", label: "Payment or checkout" },
  { value: "delivery", label: "Delivery or shipping" },
  { value: "digital", label: "Digital download" },
  { value: "selling", label: "Selling on Marzeneb / my store" },
  { value: "account", label: "My account" },
  { value: "safety", label: "Scam, fraud or safety" },
  { value: "other", label: "Something else" },
] as const;

export function categoryLabel(value: string) {
  return TICKET_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

export const TICKET_STATUS: Record<string, { label: string; className: string }> = {
  open: { label: "Waiting for Marzeneb", className: "bg-gold-100 text-gold-900" },
  answered: { label: "Marzeneb replied", className: "bg-brand-100 text-brand-800" },
  closed: { label: "Closed", className: "bg-slate-100 text-slate-600" },
};

// The questions and answers live in the language files (i18n/messages/*.ts)
// under "faq.<section>.<number>.q" and ".a". Here we only list them.
export type FaqSection = { id: "buying" | "payments" | "delivery" | "digital" | "selling" | "safety"; icon: string; count: number };

export const FAQ: FaqSection[] = [
  { id: "buying", icon: "🛍️", count: 4 },
  { id: "payments", icon: "💳", count: 3 },
  { id: "delivery", icon: "🚚", count: 3 },
  { id: "digital", icon: "💾", count: 2 },
  { id: "selling", icon: "🏪", count: 4 },
  { id: "safety", icon: "🛡️", count: 5 },
];

export function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (60 * 24))} d ago`;
}
