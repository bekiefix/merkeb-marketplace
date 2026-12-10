import { useMarket } from "./Market";
import { useFetcher } from "react-router";
import { useT, useTx } from "../i18n/useT";

type BuyBoxProps = {
  listingId: string;
  department: "physical" | "digital" | "service";
  maxQuantity: number; // physical: stock (max 10 shown); others: 1
  signedIn: boolean;
  isOwner: boolean;
  saved: boolean;
  inCart: number;
  loginHref: string;
};

// "Add to cart" + "♡ Save" buttons on the listing page. They update without reloading the page.
export function BuyBox({ listingId, department, maxQuantity, signedIn, isOwner, saved, inCart, loginHref }: BuyBoxProps) {
  const cart = useFetcher<{ ok: boolean; message: string }>();
  const wish = useFetcher<{ saved: boolean; message: string }>();
  const isSaved = wish.data ? wish.data.saved : saved;
  const t = useT();
  const tx = useTx();
  const addLabel = department === "service" ? t("buy.request_service") : t("buy.add_to_cart");
  const soldOut = department === "physical" && maxQuantity <= 0;
  const market = useMarket();

  if (isOwner) {
    return <p className="rounded-xl bg-cream p-4 text-sm text-slate-600">{t("buy.your_listing")}</p>;
  }
  if (!signedIn) {
    return (
      <a href={loginHref} className="block rounded-full bg-brand-700 px-6 py-3 text-center font-semibold text-white hover:bg-brand-600">
        {t("buy.sign_in")}
      </a>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-3">
        <cart.Form method="post" action="/cart" className="flex flex-1 gap-2">
          <input type="hidden" name="intent" value="add" />
          <input type="hidden" name="listingId" value={listingId} />
          {department === "physical" && !soldOut && (
            <select
              name="quantity"
              aria-label={t("buy.quantity")}
              defaultValue={1}
              className="rounded-full border border-brand-200 bg-white px-3 py-3 text-sm"
            >
              {Array.from({ length: Math.min(10, maxQuantity) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}
          <button
            type="submit"
            disabled={soldOut || !market.canBuy || cart.state !== "idle"}
            className="flex-1 rounded-full bg-brand-700 px-6 py-3 font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:bg-brand-200 disabled:text-brand-800"
          >
            {soldOut ? t("listing.out_of_stock") : cart.state !== "idle" ? t("buy.adding") : addLabel}
          </button>
        </cart.Form>
        <wish.Form method="post" action="/wishlist">
          <input type="hidden" name="listingId" value={listingId} />
          <button
            type="submit"
            aria-pressed={isSaved}
            className={`rounded-full border px-5 py-3 font-semibold ${
              isSaved ? "border-gold-400 bg-gold-50 text-gold-900" : "border-brand-700 text-brand-700 hover:bg-brand-50"
            }`}
          >
            {isSaved ? t("buy.saved") : t("buy.save")}
          </button>
        </wish.Form>
      </div>

      {!market.canBuy && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("market.cant_buy")}</p>}
      {cart.data && (
        <p role="status" className={`mt-3 text-sm ${cart.data.ok ? "text-brand-700" : "text-red-700"}`}>
          {cart.data.ok ? "✓ " : ""}
          {tx(cart.data.message)}{" "}
          {cart.data.ok && (
            <a href="/cart" className="font-semibold underline">
              {t("buy.view_cart")}
            </a>
          )}
        </p>
      )}
      {!cart.data && inCart > 0 && (
        <p className="mt-3 text-sm text-slate-600">
          <a href="/cart" className="font-semibold text-brand-700 underline">{t("buy.in_cart", { count: inCart })}</a>
        </p>
      )}
      {wish.data && !wish.data.saved && wish.data.message !== "wish.removed" && (
        <p className="mt-2 text-sm text-red-700">{tx(wish.data.message)}</p>
      )}
    </div>
  );
}
