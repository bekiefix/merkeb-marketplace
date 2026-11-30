import { Logo } from "./Logo";

// Bottom of every Merkeb page.
export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-20 bg-brand-900 text-brand-100">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 text-sm sm:grid-cols-4">
        <div className="sm:col-span-2">
          <Logo variant="white" size={32} />
          <p className="mt-3 max-w-sm text-brand-200">
            Ethiopia's marketplace for products, digital goods and services. Free to list, safe to buy.
          </p>
        </div>
        <div>
          <p className="font-semibold text-gold-300">Marketplace</p>
          <ul className="mt-3 space-y-2">
            <li><a href="#" className="hover:text-white">Physical products</a></li>
            <li><a href="#" className="hover:text-white">Digital products</a></li>
            <li><a href="#" className="hover:text-white">Services</a></li>
            <li><a href="#" className="hover:text-white">Sell on Merkeb</a></li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-gold-300">Help and policies</p>
          <ul className="mt-3 space-y-2">
            <li><a href="/help" className="hover:text-white">Help center</a></li>
            <li><a href="/help#safety" className="hover:text-white">Trust and safety</a></li>
            <li><a href="/help/contact" className="hover:text-white">Contact support</a></li>
            <li><a href="#" className="hover:text-white">Terms of service</a></li>
            <li><a href="#" className="hover:text-white">Privacy policy</a></li>
          </ul>
        </div>
      </div>
      <p className="border-t border-brand-800 py-5 text-center text-xs text-brand-300">
        © {year} Merkeb. Prototype — all transactions are simulated.
      </p>
    </footer>
  );
}
