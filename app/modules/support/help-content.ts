// Help Center content (safe for the browser — no secrets here).

export const TICKET_CATEGORIES = [
  { value: "order", label: "An order I placed" },
  { value: "payment", label: "Payment or checkout" },
  { value: "delivery", label: "Delivery or shipping" },
  { value: "digital", label: "Digital download" },
  { value: "selling", label: "Selling on Merkeb / my store" },
  { value: "account", label: "My account" },
  { value: "safety", label: "Scam, fraud or safety" },
  { value: "other", label: "Something else" },
] as const;

export function categoryLabel(value: string) {
  return TICKET_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

export const TICKET_STATUS: Record<string, { label: string; className: string }> = {
  open: { label: "Waiting for Merkeb", className: "bg-gold-100 text-gold-900" },
  answered: { label: "Merkeb replied", className: "bg-brand-100 text-brand-800" },
  closed: { label: "Closed", className: "bg-slate-100 text-slate-600" },
};

export type FaqItem = { q: string; a: string };
export type FaqSection = { id: string; icon: string; title: string; items: FaqItem[] };

export const FAQ: FaqSection[] = [
  {
    id: "buying",
    icon: "🛍️",
    title: "Buying",
    items: [
      { q: "How do I buy something?", a: "Open a listing, choose the quantity and press “Add to cart”. When you're ready, open 🛒 Cart and press “Checkout”. You can buy from several stores in one checkout — each store gets its own part of the order." },
      { q: "Can I ask the seller a question before buying?", a: "Yes. On any listing press “💬 Ask the seller a question”. Your conversation appears under 💬 Messages." },
      { q: "Where can I see my orders?", a: "Open your account menu and choose “My orders”, or go to Orders from any order notification. Each order shows its status, the timeline and the seller's tracking note." },
      { q: "How do reviews work?", a: "After you confirm you received an order (or your digital order is delivered), you can rate each item from 1 to 5 stars and write a comment. Only real buyers can review, and each item can be reviewed once." },
    ],
  },
  {
    id: "payments",
    icon: "💳",
    title: "Payments",
    items: [
      { q: "How do I pay?", a: "Always pay through Merkeb checkout. The payment methods available are shown on the payment page. Note: this is a test version of Merkeb — payments are simulated and no real money is charged." },
      { q: "My order says “Awaiting payment”. What now?", a: "Open the order and press “Pay now” to try again. Unpaid orders are cancelled automatically after 30 minutes, and the items go back into stock." },
      { q: "A seller asked me to pay by phone or bank transfer. Is that OK?", a: "No. Never pay outside Merkeb and never share codes (OTP) with anyone. Payments outside Merkeb are not protected. Report the conversation with “⋯ Options → Report”, or contact support below." },
    ],
  },
  {
    id: "delivery",
    icon: "🚚",
    title: "Delivery",
    items: [
      { q: "How do I know when my order is shipped?", a: "You get a 🔔 notification when the seller marks it as shipped. The order page shows the seller's tracking note, for example the delivery company and reference." },
      { q: "I received my order. What should I do?", a: "Open the order and press “I received it”. This completes the order for that store and lets you leave a review." },
      { q: "My order hasn't arrived.", a: "First message the seller from the order page (“💬 Message seller”). If they don't answer or you can't agree, press “🆘 Get help” on the order to open a support ticket." },
    ],
  },
  {
    id: "digital",
    icon: "💾",
    title: "Digital products",
    items: [
      { q: "Where do I download my file?", a: "After payment, open the order — each digital item has a “Download” button. You also get a 🔔 notification when it is ready." },
      { q: "The download link stopped working.", a: "For safety, each download link works for 5 minutes. Just press “Download” again on the order page to get a fresh link." },
    ],
  },
  {
    id: "selling",
    icon: "🏪",
    title: "Selling",
    items: [
      { q: "How do I start selling?", a: "Press “Sell on Merkeb”, then create your store (name, city and description). After that you can add listings: physical products, digital products or services. Listing is free." },
      { q: "How many photos can a listing have?", a: "Up to 6 photos. They are resized automatically on your device to save data. Digital products can have files up to 25 MB." },
      { q: "What does “Sponsored” mean?", a: "Sellers can pay a small fixed fee to show a listing at the top of search and category pages for 3, 7 or 14 days. Sponsored listings are clearly labelled and follow the same rules as every other listing. Sellers: open Seller → Promote listings." },
      { q: "How do I handle a new order?", a: "You get a 🔔 notification. Open Seller → Orders, prepare the items, then update the status to Processing and Shipped (add a tracking note so the buyer can follow it)." },
    ],
  },
  {
    id: "safety",
    icon: "🛡️",
    title: "Account and safety",
    items: [
      { q: "How does “Invite friends” work?", a: "Open My account → 🎁 Invite friends and share your personal link. When a friend signs up with it and pays for their first order of 300 birr or more, you both get a 100-birr reward for an order of 500 birr or more (valid 90 days, up to 20 rewards). Choose the reward at checkout." },
      { q: "How do I stay safe on Merkeb?", a: "Keep conversations and payments inside Merkeb. Never share passwords or one-time codes. Be careful with offers that look too good to be true." },
      { q: "How do I report someone?", a: "In a conversation, use “⋯ Options → Report”. You can also block the conversation. For anything urgent or serious, open a support ticket and choose “Scam, fraud or safety”." },
      { q: "Which languages are available?", a: "English today. Amharic, Afaan Oromoo, Arabic and French are coming soon." },
    ],
  },
];

export function timeAgo(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (60 * 24))} d ago`;
}
