// Catalog types shared by cards, pages and (later) the database layer.
import type { Money } from "../../lib/money";

export type Department = "physical" | "digital" | "service";

export type Category = {
  slug: string;
  name: string;
  department: Department;
};

export type StoreSummary = {
  slug: string;
  name: string;
  city: string;
  verified: boolean;
  rating: number; // 0–5, one decimal
  reviewCount: number;
  followerCount: number;
  tagline: string;
  initials: string;
};

export type CategoryLink = { slug: string; name: string };

export type ProductSummary = {
  slug: string;
  href?: string; // link to the listing page
  title: string;
  department: "physical" | "digital";
  category: string;
  price: Money;
  originalPrice?: Money; // present when the product is discounted
  rating: number;
  reviewCount: number;
  store: Pick<StoreSummary, "name" | "verified">;
  deliveryNote: string; // e.g. "Delivery in Addis Ababa: 1–2 days" or "Instant download"
  sponsored?: boolean;
  imageUrl?: string; // small cover photo (thumbnail)
};

export type ServiceSummary = {
  slug: string;
  href?: string; // link to the listing page
  title: string;
  category: string;
  startingPrice: Money;
  deliveryDays: number;
  rating: number;
  reviewCount: number;
  seller: { name: string; initials: string; verified: boolean; city: string };
  sponsored?: boolean;
};
