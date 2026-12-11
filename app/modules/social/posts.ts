// Social feed: rules shared by the browser and the server.
import type { MessageKey } from "../../i18n/messages/en";

export const POST_MAX_CHARS = 2000;
export const POST_MAX_PHOTOS = 4;
export const COMMENT_MAX_CHARS = 500;
export const POST_PHOTO_MAX_SIDE = 1600;
export const POSTS_PER_PAGE = 20;
export const REPORT_REASONS = ["abuse", "spam", "scam", "prohibited_item", "other"] as const;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FeedPost = {
  id: string;
  body: string;
  photos: string[];
  hidden: boolean;
  hiddenReason: string | null;
  likes: number;
  comments: number;
  liked: boolean;
  createdAt: string;
  author: { id: string; name: string; avatarUrl: string | null; storeSlug: string | null; storeName: string | null; verified: boolean };
  listing: { id: string; title: string; priceMinor: number; currency: string; href: string; thumbUrl: string | null } | null;
};

export type PostComment = { id: string; body: string; createdAt: string; author: { id: string; name: string; avatarUrl: string | null } };

/** Database error → a phrase people can read in their language. */
export function postErrorKey(message: string): MessageKey {
  if (message.includes("NOT_SIGNED_IN")) return "feed.err_sign_in";
  if (message.includes("SUSPENDED")) return "feed.err_suspended";
  if (message.includes("TOO_MANY_PHOTOS")) return "feed.err_photos";
  if (message.includes("TOO_MANY")) return "feed.err_too_many";
  if (message.includes("EMPTY_POST")) return "feed.err_empty";
  if (message.includes("TOO_LONG")) return "feed.err_too_long";
  if (message.includes("OWN_POST")) return "feed.err_own";
  if (message.includes("POST_NOT_FOUND") || message.includes("LISTING_NOT_FOUND")) return "feed.err_gone";
  return "feed.err_generic";
}

