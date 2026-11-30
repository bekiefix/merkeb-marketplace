import type { ListingCard } from "../modules/catalog/listings.server";
import { useT } from "../i18n/useT";
import { ListingGrid } from "./ListingGrid";

// A small "Sponsored" row shown above normal results.
export function SponsoredStrip({ cards }: { cards: ListingCard[] }) {
  const t = useT();
  if (cards.length === 0) return null;
  return (
    <section aria-label={t("sponsored.title")} className="mb-8 rounded-2xl bg-gold-50/60 p-4 ring-1 ring-gold-200">
      <p className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-gold-800">
        <span>{t("card.sponsored")}</span>
        <a href="/help#selling" className="font-normal normal-case tracking-normal text-slate-500 hover:underline">
          {t("sponsored.what")}
        </a>
      </p>
      <ListingGrid cards={cards} />
    </section>
  );
}
