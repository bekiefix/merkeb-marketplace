// Review badge for digital listings (shared by server and pages).
type ReviewFields = {
  department: string;
  review_status: "approved" | "pending" | "rejected";
  submitted_at: string | null;
  pending_changes: unknown;
  review_note: string | null;
};

/** Review badge for a digital listing, or null. */
export function reviewBadge(l: ReviewFields) {
  if (l.department !== "digital") return null;
  if (l.review_status === "rejected") return { label: "Needs changes", className: "bg-red-50 text-red-800", note: l.review_note };
  if (l.review_status === "pending") return l.submitted_at ? { label: "⏳ In review", className: "bg-gold-100 text-gold-900", note: null } : null;
  if (l.submitted_at || l.pending_changes) return { label: "⏳ Changes in review", className: "bg-gold-100 text-gold-900", note: null };
  return null;
}
