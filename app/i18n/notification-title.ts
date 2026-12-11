// Notification titles are saved in English by the database.
// Here we pick the translated title from the notification's KIND (and a few
// details read from the English title, like the order number).
// The longer body text stays as it was written.
import type { MessageKey } from "./messages/en";
import type { Vars } from "./translate";

export const NOTIFICATION_ICONS: Record<string, string> = {
  order_new: "🛍️",
  order_shipped: "🚚",
  order_delivered: "📦",
  order_download: "⬇️",
  order_completed: "✅",
  review_new: "⭐",
  review_reply: "💬",
  review_hidden: "🙈",
  support_reply: "🛟",
  support_closed: "✔️",
  reward_new: "🎁",
  reward_cancelled: "🎁",
  account_suspended: "⛔",
  account_restored: "✅",
  account_deletion: "🗑️",
  store_suspended: "⛔",
  store_restored: "✅",
  listing_removed: "⛔",
  listing_restored: "✅",
  moderation_warning: "⚠️",
  report_reviewed: "🛡️",
  verification_approved: "✓",
  verification_rejected: "📋",
  verification_revoked: "📋",
  refund_issued: "💸",
  dispute_opened: "⚖️",
  dispute_message: "⚖️",
  dispute_declined: "⚖️",
  dispute_closed: "⚖️",
  dispute_escalated: "⚖️",
  dispute_resolved: "⚖️",
  payment_reported: "💰",
  payment_confirmed: "✅",
  payment_late: "⚠️",
  payment_rejected: "⚠️",
  delivery_accepted: "🛵",
  delivery_arrived: "📍",
  delivery_confirmed: "✅",
  delivery_new_job: "🛵",
  delivery_paid_online: "💳",
  courier_paid: "💸",
  photo_removed: "🖼️",
  delivery_reopened: "↩️",
  courier_approved: "🛵",
  courier_rejected: "📋",
  courier_suspended: "⛔",
  courier_restored: "✅",
  courier_rated: "⭐",
  promotion_active: "📣",
  promotion_payment_rejected: "⚠️",
  listing_approved: "✅",
  listing_rejected: "📋",
  download_approved: "⬇️",
  referral_points: "🎉",
  referral_milestone: "🏆",
  referral_withdrawal: "💸",
  banner_live: "📣",
  banner_paid: "💰",
  banner_approved: "✅",
  banner_rejected: "📋",
  video_removed: "🎬",
  social_links_removed: "🔗",
  video_comment: "💬",
  comment_reply: "↩️",
  post_comment: "💬",
  post_comment_reply: "↩️",
  new_follower: "👤",
  post_removed: "📝",
  post_comment_removed: "📝",
  store_new_video: "🎬",
  store_new_listing: "🆕",
  affiliate_approved: "🎉",
  affiliate_rejected: "📝",
  affiliate_suspended: "⏸️",
  affiliate_video_submitted: "🎬",
  affiliate_video_approved: "✅",
  affiliate_video_rejected: "📝",
  affiliate_sale: "🛍️",
  affiliate_paid: "💸",
};

export function notificationTitle(kind: string, englishTitle: string): { key: MessageKey; vars?: Vars } | null {
  switch (kind) {
    case "order_new": {
      const number = englishTitle.match(/New order\s+(\S+)/)?.[1];
      return number ? { key: "notif.order_new", vars: { number } } : null;
    }
    case "review_new": {
      const stars = englishTitle.match(/New (\d)-star/)?.[1];
      return stars ? { key: "notif.review_new", vars: { stars } } : null;
    }
    case "reward_new":
      return { key: englishTitle.includes("friend") ? "notif.reward_friend" : "notif.reward_welcome" };
    case "dispute_message":
      return { key: englishTitle.includes("your dispute") ? "notif.dispute_message_buyer" : "notif.dispute_message_seller" };
    case "dispute_resolved":
      return { key: englishTitle.includes("your dispute") ? "notif.dispute_resolved_buyer" : "notif.dispute_resolved_seller" };
    case "order_shipped":
    case "order_delivered":
    case "order_download":
    case "order_completed":
    case "review_reply":
    case "review_hidden":
    case "support_reply":
    case "support_closed":
    case "reward_cancelled":
    case "account_suspended":
    case "account_restored":
    case "account_deletion":
    case "store_suspended":
    case "store_restored":
    case "listing_removed":
    case "listing_restored":
    case "moderation_warning":
    case "report_reviewed":
    case "verification_approved":
    case "verification_rejected":
    case "verification_revoked":
    case "refund_issued":
    case "dispute_opened":
    case "dispute_declined":
    case "dispute_closed":
    case "dispute_escalated":
    case "payment_reported":
    case "payment_confirmed":
    case "payment_late":
    case "payment_rejected":
    case "delivery_accepted":
    case "delivery_arrived":
    case "delivery_confirmed":
    case "delivery_new_job":
    case "delivery_paid_online":
    case "courier_paid":
    case "photo_removed":
    case "delivery_reopened":
    case "courier_approved":
    case "courier_rejected":
    case "courier_suspended":
    case "courier_restored":
    case "courier_rated":
    case "promotion_active":
    case "promotion_payment_rejected":
    case "listing_approved":
    case "listing_rejected":
    case "download_approved":
    case "referral_points":
    case "referral_milestone":
    case "referral_withdrawal":
    case "banner_live":
    case "banner_paid":
    case "banner_approved":
    case "banner_rejected":
    case "video_removed":
    case "social_links_removed":
    case "video_comment":
    case "comment_reply":
    case "post_comment":
    case "post_comment_reply":
    case "new_follower":
    case "post_removed":
    case "post_comment_removed":
    case "store_new_video":
    case "store_new_listing":
    case "affiliate_approved":
    case "affiliate_rejected":
    case "affiliate_suspended":
    case "affiliate_video_submitted":
    case "affiliate_video_approved":
    case "affiliate_video_rejected":
    case "affiliate_sale":
    case "affiliate_paid":
      return { key: `notif.${kind}` };
    default:
      return null; // unknown kind: show the saved title
  }
}
