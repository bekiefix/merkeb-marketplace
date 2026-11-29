import { useFetcher } from "react-router";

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
  const addLabel = department === "service" ? "Request this service" : "Add to cart";
  const soldOut = department === "physical" && maxQuantity <= 0;

  if (isOwner) {
    return <p className="rounded-xl bg-cream p-4 text-sm text-slate-600">This is your listing. Buyers see the buy buttons here.</p>;
  }
  if (!signedIn) {
    return (
      <a href={loginHref} className="block rounded-full bg-brand-700 px-6 py-3 text-center font-semibold text-white hover:bg-brand-600">
        Sign in to buy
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
              aria-label="Quantity"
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
            disabled={soldOut || cart.state !== "idle"}
            className="flex-1 rounded-full bg-brand-700 px-6 py-3 font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:bg-brand-200 disabled:text-brand-800"
          >
            {soldOut ? "Out of stock" : cart.state !== "idle" ? "Adding…" : addLabel}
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
            {isSaved ? "♥ Saved" : "♡ Save"}
          </button>
        </wish.Form>
      </div>

      {cart.data && (
        <p role="status" className={`mt-3 text-sm ${cart.data.ok ? "text-brand-700" : "text-red-700"}`}>
          {cart.data.ok ? "✓ " : ""}
          {cart.data.message}{" "}
          {cart.data.ok && (
            <a href="/cart" className="font-semibold underline">
              View cart
            </a>
          )}
        </p>
      )}
      {!cart.data && inCart > 0 && (
        <p className="mt-3 text-sm text-slate-600">
          {inCart} already in your <a href="/cart" className="font-semibold text-brand-700 underline">cart</a>.
        </p>
      )}
      {wish.data && !wish.data.saved && wish.data.message !== "Removed from your wishlist." && (
        <p className="mt-2 text-sm text-red-700">{wish.data.message}</p>
      )}
    </div>
  );
}
